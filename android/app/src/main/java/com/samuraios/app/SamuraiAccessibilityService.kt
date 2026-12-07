package com.samuraios.app

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.graphics.Rect
import android.os.SystemClock
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import java.util.UUID

data class SamuraiUiNode(
    val token: String,
    val role: String,
    val label: String,
    val bounds: Rect,
    val clickable: Boolean,
    val enabled: Boolean,
    val scrollable: Boolean,
    val selected: Boolean,
    val checked: Boolean
)

data class SamuraiDeviceObservation(
    val epoch: Long,
    val capturedAtElapsedMs: Long,
    val packageName: String,
    val windowTitle: String,
    val screenWidth: Int,
    val screenHeight: Int,
    val nodes: List<SamuraiUiNode>
) {
    fun summary(): String = buildString {
        append("SAMURAI DEVICE OBSERVATION\n")
        append("package=").append(packageName).append(" window=").append(windowTitle).append('\n')
        append("screen=").append(screenWidth).append('x').append(screenHeight)
        append(" nodes=").append(nodes.size).append(" epoch=").append(epoch).append('\n')
        nodes.forEach {
            append(it.token.take(8)).append(" | ").append(it.role)
                .append(" | ").append(it.label.take(100))
                .append(" | ").append(it.bounds.flattenToString())
                .append(" | click=").append(it.clickable)
                .append(" enabled=").append(it.enabled).append('\n')
        }
    }
}

/**
 * User-enabled Android accessibility bridge.
 * It observes only on explicit request; it does not stream screenshots or record input.
 * Actions require a recent observation, an explicit package allowlist and a non-stopped runtime.
 */
class SamuraiAccessibilityService : AccessibilityService() {
    private data class Target(
        val path: IntArray,
        val className: String,
        val labelHash: Int,
        val bounds: Rect
    )

    private val targets = LinkedHashMap<String, Target>()
    private var epoch = 0L
    private var snapshotAt = 0L
    private var snapshotPackage = ""
    private var snapshotWindowId = -1

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
        serviceConnected = true
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // Deliberately do not persist event text or content. The next explicit observe()
        // request reads a bounded snapshot from the currently active window.
    }

    override fun onInterrupt() {
        targets.clear()
        snapshotAt = 0L
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        serviceConnected = false
        targets.clear()
        super.onDestroy()
    }

    fun observe(): SamuraiDeviceObservation? {
        if (!isAutomationResumed()) return null
        // Invalidate prior capabilities before attempting a new read; a failed read must not leave stale actions live.
        targets.clear()
        snapshotAt = 0L
        snapshotPackage = ""
        snapshotWindowId = -1
        lastScreen = null
        epoch++
        val root = rootInActiveWindow ?: return null
        val stack = ArrayDeque<Pair<AccessibilityNodeInfo, IntArray>>()
        try {
            val packageName = root.packageName?.toString().orEmpty()
            if (packageName.isBlank() || !isPackageAllowed(packageName)) return null
            val display = resources.displayMetrics
            val screenWidth = display.widthPixels
            val screenHeight = display.heightPixels
            val title = root.className?.toString().orEmpty().take(120)
            val nextEpoch = ++epoch
            val capturedAt = SystemClock.elapsedRealtime()
            val result = ArrayList<SamuraiUiNode>(MAX_NODES)
            val nextTargets = LinkedHashMap<String, Target>()
            stack.add(root to intArrayOf())
            var visited = 0
            while (stack.isNotEmpty() && visited < MAX_NODES) {
                val (node, path) = stack.removeLast()
                try {
                visited++
                val rect = Rect()
                node.getBoundsInScreen(rect)
                val visible = node.isVisibleToUser && rect.width() > 0 && rect.height() > 0 &&
                    rect.right > 0 && rect.bottom > 0 && rect.left < screenWidth && rect.top < screenHeight
                if (visible) {
                    val token = UUID.randomUUID().toString()
                    val text = if (node.isPassword || node.isEditable) "[redacted]" else
                        node.text?.toString()?.replace(Regex("\\s+"), " ")?.take(120).orEmpty()
                    val description = if (node.isPassword || node.isEditable) "" else
                        node.contentDescription?.toString()?.replace(Regex("\\s+"), " ")?.take(120).orEmpty()
                    val label = listOf(text, description).filter { it.isNotBlank() && it != "[redacted]" }
                        .distinct().joinToString(" · ").take(160)
                    val bounds = Rect(
                        rect.left.coerceAtLeast(0), rect.top.coerceAtLeast(0),
                        rect.right.coerceAtMost(screenWidth), rect.bottom.coerceAtMost(screenHeight)
                    )
                    val className = node.className?.toString().orEmpty()
                    val role = roleFor(node, className)
                    result.add(SamuraiUiNode(token, role, label, bounds, node.isClickable,
                        node.isEnabled, node.isScrollable, node.isSelected, node.isChecked))
                    nextTargets[token] = Target(path, className, labelSignature(node), Rect(bounds))
                }
                for (index in node.childCount - 1 downTo 0) {
                    val child = node.getChild(index) ?: continue
                    stack.add(child to (path + index))
                }
                } finally {
                    if (node !== root) node.recycle()
                }
            }
            targets.clear()
            targets.putAll(nextTargets)
            snapshotAt = capturedAt
            snapshotPackage = packageName
            snapshotWindowId = root.windowId
            val observation = SamuraiDeviceObservation(nextEpoch, capturedAt, packageName, title,
                screenWidth, screenHeight, result)
            lastScreen = observation
            return observation
        } finally {
            while (stack.isNotEmpty()) {
                val pending = stack.removeLast().first
                if (pending !== root) pending.recycle()
            }
            root.recycle()
        }
    }

    fun click(token: String, expectedEpoch: Long): Boolean {
        if (!actionContextValid(expectedEpoch)) return false
        val target = targets[token] ?: return false
        val root = rootInActiveWindow ?: return false
        try {
            if (root.packageName?.toString() != snapshotPackage || root.windowId != snapshotWindowId) return false
            val node = resolve(root, target.path) ?: return false
            try {
                if (!matches(node, target) || !node.isVisibleToUser || !node.isEnabled) return false
                if (node.isClickable) return node.performAction(AccessibilityNodeInfo.ACTION_CLICK)
                var parent = node.parent
                var depth = 0
                while (parent != null && depth < 3) {
                    val candidate = parent
                    val next = candidate.parent
                    if (candidate.isClickable && candidate.isEnabled && candidate.isVisibleToUser) {
                        val clicked = candidate.performAction(AccessibilityNodeInfo.ACTION_CLICK)
                        candidate.recycle()
                        next?.recycle()
                        return clicked
                    }
                    candidate.recycle()
                    parent = next
                    depth++
                }
                parent?.recycle()
                return false
            } finally {
                node.recycle()
            }
        } finally {
            root.recycle()
        }
    }

    fun typeText(token: String, expectedEpoch: Long, value: String): Boolean {
        if (!SamuraiDeviceActionPolicy.validTextInput(value) || !actionContextValid(expectedEpoch)) return false
        val target = targets[token] ?: return false
        val root = rootInActiveWindow ?: return false
        try {
            if (root.packageName?.toString() != snapshotPackage || root.windowId != snapshotWindowId) return false
            val node = resolve(root, target.path) ?: return false
            try {
                if (!matches(node, target) || !node.isVisibleToUser || !node.isEnabled ||
                    !node.isEditable || node.isPassword) return false
                val args = android.os.Bundle().apply {
                    putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, value)
                }
                return node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
            } finally {
                node.recycle()
            }
        } finally {
            root.recycle()
        }
    }

    fun scroll(token: String, expectedEpoch: Long, forward: Boolean): Boolean {
        if (!actionContextValid(expectedEpoch)) return false
        val target = targets[token] ?: return false
        val root = rootInActiveWindow ?: return false
        try {
            if (root.packageName?.toString() != snapshotPackage || root.windowId != snapshotWindowId) return false
            val node = resolve(root, target.path) ?: return false
            try {
                if (!matches(node, target) || !node.isVisibleToUser || !node.isEnabled || !node.isScrollable) return false
                val action = if (forward) AccessibilityNodeInfo.ACTION_SCROLL_FORWARD else AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
                return node.performAction(action)
            } finally {
                node.recycle()
            }
        } finally {
            root.recycle()
        }
    }

    fun swipe(x1: Float, y1: Float, x2: Float, y2: Float, durationMs: Long, expectedEpoch: Long): Boolean {
        if (!actionContextValid(expectedEpoch)) return false
        val observation = lastScreen ?: return false
        if (!SamuraiDeviceActionPolicy.validSwipe(x1, y1, x2, y2, observation.screenWidth, observation.screenHeight, durationMs)) return false
        val path = Path().apply { moveTo(x1, y1); lineTo(x2, y2) }
        val stroke = GestureDescription.StrokeDescription(path, 0, durationMs.coerceIn(120, 1200))
        return dispatchGesture(GestureDescription.Builder().addStroke(stroke).build(), null, null)
    }

    private var lastScreen: SamuraiDeviceObservation? = null

    private fun actionContextValid(expectedEpoch: Long): Boolean {
        val now = SystemClock.elapsedRealtime()
        return isAutomationResumed() && expectedEpoch == epoch &&
            snapshotAt > 0L && now - snapshotAt in 0..MAX_SNAPSHOT_AGE_MS &&
            snapshotPackage.isNotBlank() && isPackageAllowed(snapshotPackage)
    }

    private fun isAutomationResumed(): Boolean =
        getSharedPreferences(PREFS, MODE_PRIVATE).getBoolean(KEY_RESUMED, false) &&
            !getSharedPreferences(PREFS, MODE_PRIVATE).getBoolean(KEY_STOPPED, true)

    private fun isPackageAllowed(packageName: String): Boolean =
        getSharedPreferences(PREFS, MODE_PRIVATE).getStringSet(KEY_ALLOWED_PACKAGES, emptySet())
            ?.contains(packageName) == true

    private fun resolve(root: AccessibilityNodeInfo, path: IntArray): AccessibilityNodeInfo? {
        var current = AccessibilityNodeInfo.obtain(root)
        for (index in path) {
            val next = current.getChild(index) ?: run { current.recycle(); return null }
            current.recycle()
            current = next
        }
        return current
    }

    private fun matches(node: AccessibilityNodeInfo, target: Target): Boolean {
        if (node.className?.toString().orEmpty() != target.className) return false
        if (labelSignature(node) != target.labelHash) return false
        val rect = Rect()
        node.getBoundsInScreen(rect)
        return kotlin.math.abs(rect.left - target.bounds.left) <= 2 &&
            kotlin.math.abs(rect.top - target.bounds.top) <= 2 &&
            kotlin.math.abs(rect.right - target.bounds.right) <= 2 &&
            kotlin.math.abs(rect.bottom - target.bounds.bottom) <= 2
    }

    private fun labelSignature(node: AccessibilityNodeInfo): Int {
        if (node.isPassword || node.isEditable) return 0
        val text = node.text?.toString().orEmpty()
        val description = node.contentDescription?.toString().orEmpty()
        return (text + "\u0000" + description).hashCode()
    }

    private fun roleFor(node: AccessibilityNodeInfo, className: String): String = when {
        node.isCheckable -> "checkable"
        node.isScrollable -> "scrollable"
        node.isClickable -> "clickable"
        className.contains("EditText", true) -> "text-input"
        className.contains("Button", true) -> "button"
        className.contains("Image", true) -> "image"
        className.contains("Text", true) -> "text"
        else -> "node"
    }

    companion object {
        private const val PREFS = "samurai_device_agent"
        private const val KEY_ALLOWED_PACKAGES = "allowed_packages"
        private const val KEY_RESUMED = "automation_resumed"
        private const val KEY_STOPPED = "emergency_stopped"
        private const val MAX_NODES = 120
        private const val MAX_SNAPSHOT_AGE_MS = 3000L
        @Volatile private var instance: SamuraiAccessibilityService? = null
        @Volatile var serviceConnected: Boolean = false
            private set

        fun current(): SamuraiAccessibilityService? = instance

        fun setAllowedPackage(context: android.content.Context, packageName: String): Boolean {
            if (!SamuraiDeviceActionPolicy.validPackageName(packageName)) return false
            val prefs = context.getSharedPreferences(PREFS, android.content.Context.MODE_PRIVATE)
            val packages = prefs.getStringSet(KEY_ALLOWED_PACKAGES, emptySet()).orEmpty().toMutableSet()
            packages.add(packageName)
            return prefs.edit().putStringSet(KEY_ALLOWED_PACKAGES, packages).commit()
        }

        fun removeAllowedPackage(context: android.content.Context, packageName: String): Boolean {
            if (!SamuraiDeviceActionPolicy.validPackageName(packageName)) return false
            val prefs = context.getSharedPreferences(PREFS, android.content.Context.MODE_PRIVATE)
            val packages = prefs.getStringSet(KEY_ALLOWED_PACKAGES, emptySet()).orEmpty().toMutableSet()
            packages.remove(packageName)
            val saved = prefs.edit().putStringSet(KEY_ALLOWED_PACKAGES, packages).commit()
            if (saved && instance?.snapshotPackage == packageName) instance?.clearPendingActions()
            return saved
        }

        fun resume(context: android.content.Context) {
            context.getSharedPreferences(PREFS, android.content.Context.MODE_PRIVATE).edit()
                .putBoolean(KEY_RESUMED, true).putBoolean(KEY_STOPPED, false).commit()
        }

        fun emergencyStop(context: android.content.Context) {
            context.getSharedPreferences(PREFS, android.content.Context.MODE_PRIVATE).edit()
                .putBoolean(KEY_RESUMED, false).putBoolean(KEY_STOPPED, true).commit()
            instance?.clearPendingActions()
        }

        fun isStopped(context: android.content.Context): Boolean =
            context.getSharedPreferences(PREFS, android.content.Context.MODE_PRIVATE)
                .getBoolean(KEY_STOPPED, true)

        fun allowedPackages(context: android.content.Context): Set<String> =
            context.getSharedPreferences(PREFS, android.content.Context.MODE_PRIVATE)
                .getStringSet(KEY_ALLOWED_PACKAGES, emptySet()).orEmpty().toSet()
    }

    private fun clearPendingActions() {
        targets.clear()
        snapshotAt = 0L
        snapshotPackage = ""
        snapshotWindowId = -1
        epoch++
    }
}
