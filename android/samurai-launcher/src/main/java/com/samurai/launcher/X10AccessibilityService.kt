package com.samurai.launcher

import android.accessibilityservice.AccessibilityService
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.graphics.Rect

class X10AccessibilityService : AccessibilityService() {
    private data class NodeCandidate(
        val control: DeviceControl,
        val node: AccessibilityNodeInfo
    )

    private data class NodeScan(
        val packageName: String,
        val candidates: List<NodeCandidate>,
        val truncated: Boolean
    )

    override fun onServiceConnected() {
        super.onServiceConnected()
        activeService = this
    }

    // Deliberately do not persist or forward accessibility events.
    override fun onAccessibilityEvent(event: AccessibilityEvent?) = Unit

    override fun onInterrupt() = Unit

    override fun onUnbind(intent: android.content.Intent?): Boolean {
        if (activeService === this) activeService = null
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        if (activeService === this) activeService = null
        super.onDestroy()
    }

    fun observeControls(): DeviceScreenObservation? {
        val scan = scanCurrentWindow() ?: return null
        return try {
            DeviceScreenObservation(
                packageName = scan.packageName,
                controls = scan.candidates.map { it.control },
                truncated = scan.truncated
            )
        } finally {
            release(scan)
        }
    }

    fun clickExactLabel(label: String): String {
        if (X10DeviceAgentPolicy.isHighRiskLabel(label)) {
            return "BLOCKED_HIGH_RISK"
        }
        if (X10DeviceAgentPolicy.containsSensitiveContent(label)) {
            return "BLOCKED_SENSITIVE_TARGET"
        }

        val scan = scanCurrentWindow() ?: return "NO_ACTIVE_WINDOW"
        try {
            if (scan.truncated) return "BLOCKED_TREE_LIMIT_REACHED"

            when (val resolution = X10DeviceAgentPolicy.resolveTarget(label, scan.candidates.map { it.control })) {
                is TargetResolution.Blocked -> return "BLOCKED_" + resolution.reason
                is TargetResolution.Ambiguous -> return "BLOCKED_AMBIGUOUS_" + resolution.count
                TargetResolution.NotFound -> return "TARGET_NOT_FOUND"
                is TargetResolution.Found -> {
                    val candidate = scan.candidates.singleOrNull { it.control == resolution.control }
                        ?: return "TARGET_STALE"
                    val dispatched = candidate.node.performAction(AccessibilityNodeInfo.ACTION_CLICK)
                    return if (dispatched) "ACTION_DISPATCHED" else "ACTION_REJECTED_BY_ANDROID"
                }
            }
        } finally {
            release(scan)
        }
    }

    private fun scanCurrentWindow(): NodeScan? {
        val root = rootInActiveWindow ?: return null
        val packageName = root.packageName?.toString() ?: "unknown"
        val candidates = ArrayList<NodeCandidate>()
        var visited = 0
        var truncated = false

        fun visit(node: AccessibilityNodeInfo, depth: Int) {
            if (visited >= MAX_NODES || depth > MAX_DEPTH || candidates.size >= MAX_CONTROLS) {
                truncated = true
                return
            }
            visited += 1

            val className = node.className?.toString() ?: "View"
            val isTextEntry = className.contains("EditText", ignoreCase = true) ||
                className.contains("AutoCompleteTextView", ignoreCase = true)
            val label = node.contentDescription?.toString()?.trim()
                ?.takeIf { it.isNotEmpty() }
                ?: node.text?.toString()?.trim().orEmpty()

            if (node.isClickable &&
                node.isVisibleToUser &&
                !node.isPassword &&
                !isTextEntry &&
                label.isNotBlank() &&
                label.length <= MAX_LABEL_CHARS &&
                !X10DeviceAgentPolicy.containsSensitiveContent(label)
            ) {
                val bounds = Rect()
                node.getBoundsInScreen(bounds)
                val control = DeviceControl(
                    label = label,
                    role = className.substringAfterLast('.').take(60),
                    packageName = node.packageName?.toString() ?: packageName,
                    enabled = node.isEnabled,
                    clickable = node.isClickable,
                    bounds = bounds.flattenToString()
                )
                candidates.add(NodeCandidate(control, AccessibilityNodeInfo.obtain(node)))
            }

            val childCount = node.childCount
            for (index in 0 until childCount) {
                if (visited >= MAX_NODES || candidates.size >= MAX_CONTROLS) {
                    truncated = true
                    break
                }
                val child = node.getChild(index) ?: continue
                try {
                    visit(child, depth + 1)
                } finally {
                    recycle(child)
                }
            }
        }

        try {
            visit(root, 0)
        } finally {
            recycle(root)
        }

        return NodeScan(packageName, candidates, truncated)
    }

    private fun release(scan: NodeScan) {
        scan.candidates.forEach { recycle(it.node) }
    }

    @Suppress("DEPRECATION")
    private fun recycle(node: AccessibilityNodeInfo) {
        node.recycle()
    }

    companion object {
        private const val MAX_NODES = 800
        private const val MAX_CONTROLS = 200
        private const val MAX_DEPTH = 24
        private const val MAX_LABEL_CHARS = 120

        @Volatile
        private var activeService: X10AccessibilityService? = null

        fun current(): X10AccessibilityService? = activeService
    }
}
