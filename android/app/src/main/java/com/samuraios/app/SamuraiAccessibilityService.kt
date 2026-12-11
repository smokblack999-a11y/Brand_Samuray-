package com.samuraios.app

import android.accessibilityservice.AccessibilityButtonController
import android.accessibilityservice.AccessibilityService
import android.graphics.Rect
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONArray
import org.json.JSONObject

/**
 * On-demand, read-only browser accessibility snapshot bridge.
 * It ignores event payloads and captures only after a user presses the
 * system accessibility button. No gestures, clicks, persistence or network.
 */
class SamuraiAccessibilityService : AccessibilityService() {
    companion object {
        private const val MAX_NODES = 150
        private const val MAX_DEPTH = 24
        private val allowedPackages = setOf("com.android.chrome", "com.sec.android.app.sbrowser")
        @Volatile private var latestSnapshot: JSONObject? = null
        @Volatile private var shortcutAvailable: Boolean = false

        fun captureSnapshot(): JSONObject {
            val saved = latestSnapshot
            return if (saved != null) JSONObject(saved.toString()) else JSONObject()
                .put("ok", false)
                .put("error", "NO_BROWSER_SNAPSHOT")
                .put("readOnly", true)
        }

        fun clearSnapshot() { latestSnapshot = null }
        fun isShortcutAvailable(): Boolean = shortcutAvailable
    }

    private val accessibilityButtonCallback = object : AccessibilityButtonController.AccessibilityButtonCallback() {
        override fun onClicked(controller: AccessibilityButtonController) {
            latestSnapshot = captureActiveWindow()
        }
        override fun onAvailabilityChanged(controller: AccessibilityButtonController, available: Boolean) {
            shortcutAvailable = available
        }
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        val controller = getAccessibilityButtonController()
        shortcutAvailable = controller.isAccessibilityButtonAvailable()
        controller.registerAccessibilityButtonCallback(accessibilityButtonCallback)
    }

    // No accessibility event contents are collected or retained.
    override fun onAccessibilityEvent(event: AccessibilityEvent?) = Unit
    override fun onInterrupt() = Unit

    override fun onDestroy() {
        getAccessibilityButtonController().unregisterAccessibilityButtonCallback(accessibilityButtonCallback)
        latestSnapshot = null
        shortcutAvailable = false
        super.onDestroy()
    }

    private fun captureActiveWindow(): JSONObject {
        val root = rootInActiveWindow ?: return JSONObject()
            .put("ok", false).put("error", "ACTIVE_WINDOW_UNAVAILABLE").put("readOnly", true)

        val activePackage = safe(root.packageName?.toString(), 120)
        if (activePackage !in allowedPackages) {
            return JSONObject().put("ok", false).put("error", "UNSUPPORTED_ACTIVE_PACKAGE")
                .put("packageName", activePackage).put("readOnly", true)
        }

        val nodes = JSONArray()
        val queue = ArrayDeque<Pair<AccessibilityNodeInfo, Int>>()
        queue.add(root to 0)
        var truncated = false

        while (queue.isNotEmpty()) {
            if (nodes.length() >= MAX_NODES) { truncated = true; break }
            val (node, depth) = queue.removeFirst()
            val bounds = Rect()
            node.getBoundsInScreen(bounds)
            val className = safe(node.className?.toString(), 120)
            val editable = node.isEditable
            val password = node.isPassword || className.contains("Password", ignoreCase = true)
            val sensitive = editable || password
            val rawText = safe(node.text?.toString(), 300)
            val rawDescription = safe(node.contentDescription?.toString(), 300)
            // Never transmit editable/password values. Keep a distinct contentDescription
            // because Android/browser adapters may expose the control's actual label there.
            val safeDescription = if (sensitive && rawDescription == rawText) "" else rawDescription

            nodes.put(JSONObject()
                .put("className", className)
                .put("role", inferRole(className, node))
                .put("packageName", safe(node.packageName?.toString(), 120))
                .put("viewId", safe(node.viewIdResourceName, 180))
                .put("text", if (sensitive) "" else rawText)
                .put("contentDescription", safeDescription)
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
                .put("bounds", JSONObject().put("left", bounds.left).put("top", bounds.top)
                    .put("right", bounds.right).put("bottom", bounds.bottom)))

            if (depth >= MAX_DEPTH && node.childCount > 0) { truncated = true; continue }
            for (index in 0 until node.childCount) {
                if (nodes.length() + queue.size >= MAX_NODES) { truncated = true; break }
                node.getChild(index)?.let { queue.add(it to (depth + 1)) }
            }
        }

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

    private fun inferRole(className: String, node: AccessibilityNodeInfo): String {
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

    private fun safe(value: String?, limit: Int): String =
        (value ?: "").replace(Regex("[\\u0000-\\u001F\\u007F]"), " ").trim().take(limit)
}
