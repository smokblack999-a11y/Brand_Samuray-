package com.samurai.launcher

import android.Manifest
import android.accessibilityservice.AccessibilityService
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Rect
import org.json.JSONArray
import org.json.JSONObject
import java.util.ArrayDeque
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.content.Intent
import android.content.pm.PackageManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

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

    private var overlayView: LinearLayout? = null
    private var overlayStatus: TextView? = null
    private var overlayClickButton: Button? = null
    private var overlayWindowManager: WindowManager? = null
    private var pendingTarget: String? = null
    private var pendingPackageName: String? = null
    private var pendingFingerprint: String? = null
    private var localRecognizer: SpeechRecognizer? = null

    override fun onServiceConnected() {
        super.onServiceConnected()
        activeService = this
    }

    // Deliberately do not persist or forward accessibility events.
    override fun onAccessibilityEvent(event: AccessibilityEvent?) = Unit

    override fun onInterrupt() = Unit

    override fun onUnbind(intent: Intent): Boolean {
        closeControlPanel()
        if (activeService === this) activeService = null
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        closeControlPanel()
        if (activeService === this) activeService = null
        super.onDestroy()
    }

    fun showControlPanel(): Boolean {
        if (overlayView != null) return true
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            return false
        }

        val panel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(10), dp(8), dp(10), dp(8))
            setBackgroundColor(Color.rgb(12, 18, 42))
        }
        val title = TextView(this).apply {
            text = "SAMURAI X10"
            textSize = 12f
            setTextColor(Color.rgb(165, 181, 255))
            setPadding(0, 0, 0, dp(4))
        }
        val state = TextView(this).apply {
            text = "READY · USER CONTROLLED"
            textSize = 10f
            setTextColor(Color.WHITE)
            setPadding(0, 0, 0, dp(6))
        }
        overlayStatus = state
        val observe = makeOverlayButton("OBSERVE SCREEN") { refreshOverlayObservation() }
        val listen = makeOverlayButton("PUSH TO TALK · LOCAL") { startOverlaySpeech() }
        val click = makeOverlayButton("CONFIRM CLICK") { clickPendingTarget() }
        click.isEnabled = false
        overlayClickButton = click
        val hide = makeOverlayButton("HIDE PANEL") { closeControlPanel() }

        panel.addView(title)
        panel.addView(state)
        panel.addView(observe)
        panel.addView(listen)
        panel.addView(click)
        panel.addView(hide)

        val manager = getSystemService(WINDOW_SERVICE) as WindowManager
        val layout = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.END
            x = dp(12)
            y = dp(160)
        }

        return try {
            manager.addView(panel, layout)
            overlayWindowManager = manager
            overlayView = panel
            updateOverlayStatus("PANEL READY · OPEN THE APP TO CONTROL")
            true
        } catch (_: Exception) {
            overlayStatus = null
            overlayClickButton = null
            false
        }
    }

    fun closeControlPanel() {
        destroyLocalRecognizer()
        pendingTarget = null
        pendingPackageName = null
        pendingFingerprint = null
        val view = overlayView
        overlayView = null
        overlayStatus = null
        overlayClickButton = null
        val manager = overlayWindowManager
        overlayWindowManager = null
        if (view != null && manager != null) {
            try { manager.removeView(view) } catch (_: Exception) { }
        }
    }

    fun observeControls(): DeviceScreenObservation? {
        val scan = scanCurrentWindow() ?: return null
        return try {
            val controls = scan.candidates.map { it.control }
            DeviceScreenObservation(
                packageName = scan.packageName,
                controls = controls,
                truncated = scan.truncated,
                fingerprint = X10DeviceAgentPolicy.screenFingerprint(scan.packageName, controls)
            )
        } finally {
            release(scan)
        }
    }

    fun clickExactLabel(label: String, expectedPackageName: String, expectedFingerprint: String): String {
        if (X10DeviceAgentPolicy.isHighRiskLabel(label)) return "BLOCKED_HIGH_RISK"
        if (X10DeviceAgentPolicy.containsSensitiveContent(label)) return "BLOCKED_SENSITIVE_TARGET"

        val scan = scanCurrentWindow() ?: return "NO_ACTIVE_WINDOW"
        try {
            if (scan.truncated) return "BLOCKED_TREE_LIMIT_REACHED"
            if (scan.packageName != expectedPackageName) return "BLOCKED_APP_CHANGED"
            val controls = scan.candidates.map { it.control }
            val currentFingerprint = X10DeviceAgentPolicy.screenFingerprint(scan.packageName, controls)
            if (expectedFingerprint.isBlank() || currentFingerprint != expectedFingerprint) {
                return "BLOCKED_SCREEN_CHANGED"
            }

            when (val resolution = X10DeviceAgentPolicy.resolveTarget(label, controls)) {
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

    /**
     * Explicit read-only browser snapshot. Only Chrome and Samsung Internet are
     * eligible for export; editable/password values are always redacted.
     * The returned content is untrusted and remains in memory until the caller releases it.
     */
    fun captureBrowserSnapshot(): JSONObject {
        val root = activeApplicationRoot() ?: return snapshotError("ACTIVE_WINDOW_UNAVAILABLE")
        val activePackage = safeSnapshotString(root.packageName?.toString(), 120)
        if (activePackage !in BROWSER_PACKAGES) {
            recycle(root)
            return snapshotError("UNSUPPORTED_ACTIVE_PACKAGE").put("packageName", activePackage)
        }

        val nodes = JSONArray()
        val queue = ArrayDeque<Pair<AccessibilityNodeInfo, Int>>()
        queue.add(root to 0)
        var truncated = false

        try {
            while (queue.isNotEmpty()) {
                if (nodes.length() >= MAX_SNAPSHOT_NODES) {
                    truncated = true
                    break
                }
                val (node, depth) = queue.removeFirst()
                try {
                    val nodePackage = safeSnapshotString(node.packageName?.toString(), 120)
                        .ifBlank { activePackage }
                    if (nodePackage != activePackage) continue
                    // Do not export hidden/off-screen accessibility nodes.
                    if (!node.isVisibleToUser) continue

                    val className = safeSnapshotString(node.className?.toString(), 120)
                    val editable = node.isEditable
                    val password = node.isPassword || className.contains("Password", ignoreCase = true)
                    val sensitive = editable || password
                    val bounds = Rect()
                    node.getBoundsInScreen(bounds)

                    nodes.put(JSONObject()
                        .put("className", className)
                        .put("role", inferSnapshotRole(className, node))
                        .put("packageName", nodePackage)
                        .put("viewId", safeSnapshotString(node.viewIdResourceName, 180))
                        .put("text", if (sensitive) "" else safeSnapshotString(node.text?.toString(), 300))
                        .put("contentDescription", if (sensitive) "" else safeSnapshotString(node.contentDescription?.toString(), 300))
                        .put("textRedacted", sensitive)
                        .put("password", password)
                        .put("editable", editable)
                        .put("clickable", node.isClickable)
                        .put("enabled", node.isEnabled)
                        .put("focusable", node.isFocusable)
                        .put("focused", node.isFocused)
                        .put("checkable", node.isCheckable)
                        .put("checked", node.isChecked)
                        .put("selected", node.isSelected)
                        .put("scrollable", node.isScrollable)
                        .put("visibleToUser", node.isVisibleToUser)
                        .put("depth", depth)
                        .put("bounds", JSONObject()
                            .put("left", bounds.left)
                            .put("top", bounds.top)
                            .put("right", bounds.right)
                            .put("bottom", bounds.bottom)))

                    val childCount = node.childCount
                    if (depth >= MAX_SNAPSHOT_DEPTH && childCount > 0) {
                        truncated = true
                        continue
                    }
                    for (index in 0 until childCount) {
                        if (nodes.length() + queue.size >= MAX_SNAPSHOT_NODES) {
                            truncated = true
                            break
                        }
                        val child = node.getChild(index) ?: continue
                        queue.add(child to (depth + 1))
                    }
                } finally {
                    recycle(node)
                }
            }
        } finally {
            while (queue.isNotEmpty()) {
                recycle(queue.removeFirst().first)
            }
        }

        if (nodes.length() == 0) return snapshotError("EMPTY_BROWSER_SNAPSHOT")

        return JSONObject()
            .put("ok", true)
            .put("schemaVersion", "android-accessibility-1.0")
            .put("source", "samurai-android-accessibility-service")
            .put("readOnly", true)
            .put("untrustedUiContent", true)
            .put("capturedAt", System.currentTimeMillis())
            .put("packageName", activePackage)
            .put("nodeCount", nodes.length())
            .put("truncated", truncated)
            .put("nodes", nodes)
    }

    private fun snapshotError(code: String): JSONObject =
        JSONObject().put("ok", false).put("error", code).put("readOnly", true)

    private fun safeSnapshotString(value: String?, limit: Int): String =
        (value ?: "").replace(Regex("[\\u0000-\\u001F\\u007F]"), " ")
            .replace(Regex("\\s+"), " ").trim().take(limit)

    private fun inferSnapshotRole(className: String, node: AccessibilityNodeInfo): String {
        val name = className.lowercase()
        return when {
            name.contains("button") -> "button"
            name.contains("edittext") -> "textbox"
            name.contains("checkbox") -> "checkbox"
            name.contains("radiobutton") -> "radio"
            name.contains("switch") -> "switch"
            name.contains("seekbar") -> "slider"
            name.contains("spinner") -> "combobox"
            name.contains("image") && node.isClickable -> "button"
            node.isScrollable -> "scrollable"
            else -> "unknown"
        }
    }

    private fun scanCurrentWindow(): NodeScan? {
        val root = activeApplicationRoot() ?: return null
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

    private fun activeApplicationRoot(): AccessibilityNodeInfo? {
        // Never fall back to an arbitrary application window: it may belong
        // to a background app. If Android cannot identify the focused/active
        // app window, use only rootInActiveWindow or fail closed.
        val appWindow = try {
            windows.firstOrNull {
                it.type == AccessibilityWindowInfo.TYPE_APPLICATION && it.isFocused
            } ?: windows.firstOrNull {
                it.type == AccessibilityWindowInfo.TYPE_APPLICATION && it.isActive
            }
        } catch (_: Exception) {
            null
        }
        return appWindow?.root ?: rootInActiveWindow
    }

    private fun refreshOverlayObservation() {
        val observation = observeControls()
        if (observation == null) {
            pendingTarget = null
            overlayClickButton?.isEnabled = false
            updateOverlayStatus("NO ACTIVE APP WINDOW")
            return
        }
        if (observation.truncated) {
            pendingTarget = null
            overlayClickButton?.isEnabled = false
            updateOverlayStatus("TREE TOO LARGE · ACTIONS BLOCKED")
            return
        }
        val labels = observation.controls.take(5).joinToString(" · ") { it.label }
        pendingTarget = null
        pendingPackageName = null
        pendingFingerprint = null
        overlayClickButton?.isEnabled = false
        updateOverlayStatus(
            observation.packageName + " · " + observation.controls.size +
                " CONTROLS" + if (labels.isBlank()) "" else " · " + labels
        )
    }

    private fun startOverlaySpeech() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            updateOverlayStatus("ON-DEVICE SPEECH REQUIRES ANDROID 12+")
            return
        }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            updateOverlayStatus("MICROPHONE PERMISSION REQUIRED IN X10 DEVICE AGENT")
            return
        }
        if (!SpeechRecognizer.isOnDeviceRecognitionAvailable(this)) {
            updateOverlayStatus("LOCAL SPEECH MODEL UNAVAILABLE · NO CLOUD FALLBACK")
            return
        }

        destroyLocalRecognizer()
        try {
            val local = SpeechRecognizer.createOnDeviceSpeechRecognizer(this)
            localRecognizer = local
            local.setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {
                    updateOverlayStatus("LISTENING · ON-DEVICE · SPEAK ONE COMMAND")
                }
                override fun onBeginningOfSpeech() {
                    updateOverlayStatus("SPEECH DETECTED · ON-DEVICE")
                }
                override fun onRmsChanged(rmsdB: Float) = Unit
                override fun onBufferReceived(buffer: ByteArray?) = Unit
                override fun onEndOfSpeech() {
                    updateOverlayStatus("PROCESSING LOCALLY...")
                }
                override fun onError(error: Int) {
                    destroyLocalRecognizer()
                    updateOverlayStatus("LOCAL SPEECH ERROR · " + error)
                }
                override fun onResults(results: Bundle?) {
                    val transcript = results
                        ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                        ?.firstOrNull()
                        .orEmpty()
                    destroyLocalRecognizer()
                    resolveSpokenClick(transcript)
                }
                override fun onPartialResults(partialResults: Bundle?) = Unit
                override fun onEvent(eventType: Int, params: Bundle?) = Unit
            })

            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ru-RU")
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
                putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            }
            local.startListening(intent)
        } catch (error: Exception) {
            destroyLocalRecognizer()
            updateOverlayStatus("LOCAL SPEECH START FAILED · " + (error.message ?: "unknown"))
        }
    }

    private fun resolveSpokenClick(transcript: String) {
        val target = X10DeviceAgentPolicy.parseTapCommand(transcript)
        if (target == null) {
            pendingTarget = null
            overlayClickButton?.isEnabled = false
            updateOverlayStatus("UNSUPPORTED COMMAND · SAY: НАЖМИ КНОПКУ + LABEL")
            return
        }

        val observation = observeControls()
        if (observation == null || observation.truncated) {
            pendingTarget = null
            overlayClickButton?.isEnabled = false
            updateOverlayStatus("BLOCKED · SCREEN OBSERVATION UNAVAILABLE OR TRUNCATED")
            return
        }

        when (val result = X10DeviceAgentPolicy.resolveTarget(target, observation.controls)) {
            is TargetResolution.Found -> {
                pendingTarget = target
                pendingPackageName = observation.packageName
                pendingFingerprint = observation.fingerprint
                overlayClickButton?.isEnabled = true
                overlayClickButton?.text = "CONFIRM: " + target
                updateOverlayStatus(
                    "HEARD: " + transcript + " · ONE MATCH IN " + result.control.packageName +
                        " · TAP CONFIRM TO CLICK"
                )
            }
            is TargetResolution.Ambiguous -> {
                pendingTarget = null
                pendingPackageName = null
                pendingFingerprint = null
                overlayClickButton?.isEnabled = false
                updateOverlayStatus("BLOCKED · " + result.count + " EXACT MATCHES")
            }
            TargetResolution.NotFound -> {
                pendingTarget = null
                overlayClickButton?.isEnabled = false
                updateOverlayStatus("TARGET NOT FOUND · " + target)
            }
            is TargetResolution.Blocked -> {
                pendingTarget = null
                overlayClickButton?.isEnabled = false
                updateOverlayStatus("BLOCKED · " + result.reason)
            }
        }
    }

    private fun clickPendingTarget() {
        val target = pendingTarget ?: return
        val app = pendingPackageName ?: return
        val fingerprint = pendingFingerprint ?: return
        pendingTarget = null
        pendingPackageName = null
        pendingFingerprint = null
        overlayClickButton?.isEnabled = false
        val result = clickExactLabel(target, app, fingerprint)
        overlayClickButton?.text = "CONFIRM CLICK"
        updateOverlayStatus(
            if (result == "ACTION_DISPATCHED") {
                "CLICK DISPATCHED · VERIFY THE APP RESULT"
            } else {
                "ACTION BLOCKED / FAILED · " + result
            }
        )
    }

    private fun makeOverlayButton(label: String, action: () -> Unit): Button =
        Button(this).apply {
            text = label
            isAllCaps = false
            textSize = 10f
            setOnClickListener { action() }
        }

    private fun updateOverlayStatus(value: String) {
        overlayStatus?.text = value.take(240)
    }

    private fun destroyLocalRecognizer() {
        val current = localRecognizer
        localRecognizer = null
        try { current?.cancel() } catch (_: Exception) { }
        try { current?.destroy() } catch (_: Exception) { }
    }

    private fun release(scan: NodeScan) {
        scan.candidates.forEach { recycle(it.node) }
    }

    @Suppress("DEPRECATION")
    private fun recycle(node: AccessibilityNodeInfo) {
        node.recycle()
    }

    private fun dp(value: Int): Int =
        (value * resources.displayMetrics.density).toInt()

    companion object {
        private const val MAX_NODES = 800
        private const val MAX_CONTROLS = 200
        private const val MAX_DEPTH = 24
        private const val MAX_LABEL_CHARS = 120
        private const val MAX_SNAPSHOT_NODES = 500
        private const val MAX_SNAPSHOT_DEPTH = 24
        private val BROWSER_PACKAGES = setOf("com.android.chrome", "com.sec.android.app.sbrowser")

        @Volatile
        private var activeService: X10AccessibilityService? = null

        fun current(): X10AccessibilityService? = activeService
    }
}
