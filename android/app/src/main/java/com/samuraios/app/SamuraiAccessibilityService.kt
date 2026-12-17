package com.samuraios.app

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityServiceInfo
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class SamuraiAccessibilityService : AccessibilityService() {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private val pollInFlight = AtomicBoolean(false)
    private var lastObservationAt = 0L
    private var connected = false

    private val pollRunnable = object : Runnable {
        override fun run() {
            pollCommands()
            mainHandler.postDelayed(this, POLL_INTERVAL_MS)
        }
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        connected = true
        serviceInfo = serviceInfo.apply {
            eventTypes = AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED or
                AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED or
                AccessibilityEvent.TYPE_VIEW_SCROLLED or
                AccessibilityEvent.TYPE_VIEW_CLICKED
            feedbackType = AccessibilityServiceInfo.FEEDBACK_GENERIC
            flags = flags or AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS or
                AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS
            notificationTimeout = 350
        }
        mainHandler.removeCallbacks(pollRunnable)
        mainHandler.post(pollRunnable)
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (!connected || event == null) return
        val settings = DeviceAgentConfig.load(this)
        if (!settings.observationsEnabled || settings.baseUrl.isBlank() || settings.token.isBlank()) return
        val now = System.currentTimeMillis()
        if (now - lastObservationAt < OBSERVATION_THROTTLE_MS) return
        lastObservationAt = now
        val root = rootInActiveWindow ?: return
        val payload = buildObservation(event, root, settings.deviceId)
        io.execute {
            runCatching { DeviceAgentClient(settings).sendObservation(payload) }
        }
    }

    override fun onInterrupt() {
        connected = false
        mainHandler.removeCallbacks(pollRunnable)
    }

    override fun onDestroy() {
        connected = false
        mainHandler.removeCallbacks(pollRunnable)
        io.shutdownNow()
        super.onDestroy()
    }

    private fun buildObservation(
        event: AccessibilityEvent,
        root: AccessibilityNodeInfo,
        deviceId: String,
    ): JSONObject {
        val nodes = JSONArray()
        collectNodes(root, nodes, 0)
        return JSONObject().apply {
            put("device_id", deviceId)
            put("package_name", event.packageName?.toString().orEmpty())
            put("activity_name", root.className?.toString().orEmpty())
            put("event_type", event.eventType.toString())
            put("observed_at", Instant.now().toString())
            put("nodes", nodes)
        }
    }

    private fun collectNodes(node: AccessibilityNodeInfo?, output: JSONArray, depth: Int) {
        if (node == null || depth > MAX_TREE_DEPTH || output.length() >= MAX_NODES) return
        val sensitive = node.isPassword || node.isEditable
        val item = JSONObject().apply {
            put("text", if (sensitive) "" else node.text?.toString()?.take(180).orEmpty())
            put("content_description", if (sensitive) "" else node.contentDescription?.toString()?.take(180).orEmpty())
            put("view_id", node.viewIdResourceName?.take(180).orEmpty())
            put("class_name", node.className?.toString()?.take(180).orEmpty())
            put("clickable", node.isClickable)
            put("editable", node.isEditable)
            put("password", node.isPassword)
            put("enabled", node.isEnabled)
            put("visible", node.isVisibleToUser)
        }
        output.put(item)
        for (index in 0 until node.childCount) {
            if (output.length() >= MAX_NODES) break
            collectNodes(node.getChild(index), output, depth + 1)
        }
    }

    private fun pollCommands() {
        val settings = DeviceAgentConfig.load(this)
        if (!connected || !settings.executionEnabled || settings.baseUrl.isBlank() || settings.token.isBlank()) return
        if (!pollInFlight.compareAndSet(false, true)) return
        io.execute {
            try {
                val command = DeviceAgentClient(settings).claimNextCommand()
                if (command != null) {
                    mainHandler.post { executeCommand(command, settings) }
                }
            } catch (_: Exception) {
                // No retry of a claimed command occurs here. Network failures are surfaced by the next poll.
            } finally {
                pollInFlight.set(false)
            }
        }
    }

    private fun executeCommand(command: JSONObject, settings: DeviceAgentSettings) {
        val currentSettings = DeviceAgentConfig.load(this)
        val commandId = command.optString("command_id")
        val action = command.optString("action")
        val selector = command.optString("selector")
        val value = command.optString("value")
        val root = rootInActiveWindow
        val result = if (!currentSettings.executionEnabled || currentSettings.deviceId != settings.deviceId) {
            Triple("failed", false, "Execution disabled or device identity changed after command claim")
        } else if (root == null) {
            Triple("failed", false, "No active accessibility window")
        } else {
            runCatching {
                when (action) {
                    "tap_text" -> {
                        if (isCritical(selector)) Triple("failed", false, "Local policy blocked critical label")
                        else clickUniqueText(root, selector)
                    }
                    "tap_view_id" -> clickUniqueViewId(root, selector)
                    "set_text" -> setTextByViewId(root, selector, value)
                    "scroll_forward" -> scroll(root, AccessibilityNodeInfo.ACTION_SCROLL_FORWARD)
                    "scroll_backward" -> scroll(root, AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD)
                    "global_back" -> Triple(
                        if (performGlobalAction(GLOBAL_ACTION_BACK)) "dispatched_unverified" else "failed",
                        true,
                        "Back dispatched; verify next observation",
                    )
                    else -> Triple("failed", false, "Unsupported action")
                }
            }.getOrElse { Triple("failed", false, it.javaClass.simpleName) }
        }
        io.execute {
            runCatching {
                DeviceAgentClient(settings).reportResult(commandId, result.first, result.third)
            }
        }
    }

    private fun clickUniqueText(root: AccessibilityNodeInfo, exactText: String): Triple<String, Boolean, String> {
        if (exactText.isBlank()) return Triple("failed", false, "Empty text selector")
        val matches = root.findAccessibilityNodeInfosByText(exactText)
            .filter { it.isVisibleToUser && it.text?.toString()?.trim() == exactText.trim() }
        if (matches.size != 1) return Triple("failed", false, "Selector is missing or ambiguous")
        val target = clickableAncestor(matches.single())
            ?: return Triple("failed", false, "No clickable target for exact text")
        val label = target.text?.toString().orEmpty() + " " + target.contentDescription?.toString().orEmpty()
        if (isCritical(label)) return Triple("failed", false, "Local policy blocked critical control")
        val accepted = target.performAction(AccessibilityNodeInfo.ACTION_CLICK)
        return if (accepted) Triple("dispatched_unverified", true, "Click dispatched; verify with a fresh observation")
        else Triple("failed", false, "Accessibility click was rejected")
    }

    private fun clickUniqueViewId(root: AccessibilityNodeInfo, viewId: String): Triple<String, Boolean, String> {
        if (viewId.isBlank()) return Triple("failed", false, "Empty view ID selector")
        val matches = root.findAccessibilityNodeInfosByViewId(viewId).filter { it.isVisibleToUser && it.isEnabled }
        if (matches.size != 1) return Triple("failed", false, "View ID is missing or ambiguous")
        val target = matches.single()
        val clickTarget = if (target.isClickable) target else clickableAncestor(target)
            ?: return Triple("failed", false, "No clickable target for view ID")
        val label = clickTarget.text?.toString().orEmpty() + " " + clickTarget.contentDescription?.toString().orEmpty()
        if (isCritical(label)) return Triple("failed", false, "Local policy blocked critical control")
        val accepted = clickTarget.performAction(AccessibilityNodeInfo.ACTION_CLICK)
        return if (accepted) Triple("dispatched_unverified", true, "Click dispatched; verify with a fresh observation")
        else Triple("failed", false, "Accessibility click was rejected")
    }

    private fun setTextByViewId(root: AccessibilityNodeInfo, viewId: String, text: String): Triple<String, Boolean, String> {
        if (viewId.isBlank()) return Triple("failed", false, "Empty view ID selector")
        val matches = root.findAccessibilityNodeInfosByViewId(viewId).filter { it.isVisibleToUser && it.isEnabled }
        if (matches.size != 1) return Triple("failed", false, "View ID is missing or ambiguous")
        val target = matches.single()
        if (!target.isEditable || target.isPassword) return Triple("failed", false, "Target is not a non-password editable field")
        val args = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text) }
        val accepted = target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
        val verified = accepted && target.refresh() && target.text?.toString() == text
        return if (verified) Triple("verified", true, "Exact text read-back matched")
        else if (accepted) Triple("dispatched_unverified", true, "Set-text dispatched; exact read-back unavailable")
        else Triple("failed", false, "Accessibility set-text was rejected")
    }

    private fun scroll(root: AccessibilityNodeInfo, action: Int): Triple<String, Boolean, String> {
        val target = findScrollable(root, 0) ?: return Triple("failed", false, "No visible scrollable node")
        val accepted = target.performAction(action)
        return if (accepted) Triple("dispatched_unverified", true, "Scroll dispatched; verify with a fresh observation")
        else Triple("failed", false, "Scroll action was rejected")
    }

    private fun findScrollable(node: AccessibilityNodeInfo?, depth: Int): AccessibilityNodeInfo? {
        if (node == null || depth > MAX_TREE_DEPTH) return null
        if (node.isVisibleToUser && node.isEnabled && node.isScrollable) return node
        for (index in 0 until node.childCount) {
            findScrollable(node.getChild(index), depth + 1)?.let { return it }
        }
        return null
    }

    private fun clickableAncestor(node: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        var current: AccessibilityNodeInfo? = node
        var depth = 0
        while (current != null && depth < 6) {
            if (current.isVisibleToUser && current.isEnabled && current.isClickable) return current
            current = current.parent
            depth++
        }
        return null
    }

    private fun isCritical(label: String): Boolean {
        val value = label.lowercase()
        return listOf(
            "pay", "payment", "purchase", "buy", "checkout", "subscribe", "delete",
            "remove", "cancel account", "send", "publish", "submit", "confirm",
            "agree", "accept terms", "transfer", "withdraw", "оплат", "платёж",
            "платеж", "купить", "заказ", "подпис", "удал", "отправ", "опубликов",
            "подтверд", "перевод", "вывести",
        ).any { value.contains(it) }
    }

    companion object {
        private const val POLL_INTERVAL_MS = 5000L
        private const val OBSERVATION_THROTTLE_MS = 1200L
        private const val MAX_NODES = 100
        private const val MAX_TREE_DEPTH = 12
    }
}
