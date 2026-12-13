package com.samurai.launcher

import android.Manifest
import android.accessibilityservice.AccessibilityService
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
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
    private var overlayMissionButton: Button? = null
    private var pendingMissionTargets: List<String>? = null
    private var pendingMissionPackageName: String? = null
    private var pendingMissionFingerprint: String? = null
    private var overlayWindowManager: WindowManager? = null
    private var pendingTarget: String? = null
    private var pendingPackageName: String? = null
    private var pendingFingerprint: String? = null
    private var localRecognizer: SpeechRecognizer? = null
    private val missionHandler = Handler(Looper.getMainLooper())
    private var missionTargets: List<String> = emptyList()
    private var missionStepIndex = 0
    private var missionPackageName: String? = null
    private var missionFingerprint: String? = null
    private var missionExpectedPackageName: String? = null
    private var missionExpectedFingerprint: String? = null
    private var missionActive = false
    private var missionCallback: ((String) -> Unit)? = null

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
        val mission = makeOverlayButton("CONFIRM VOICE MISSION") { startPendingMission() }
        mission.isEnabled = false
        overlayMissionButton = mission
        val stop = makeOverlayButton("STOP MISSION") { cancelSafeMission("USER_STOPPED") }
        val hide = makeOverlayButton("HIDE PANEL") { closeControlPanel() }

        panel.addView(title)
        panel.addView(state)
        panel.addView(observe)
        panel.addView(listen)
        panel.addView(click)
        panel.addView(mission)
        panel.addView(stop)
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
        cancelSafeMission("PANEL_CLOSED")
        destroyLocalRecognizer()
        pendingTarget = null
        pendingPackageName = null
        pendingFingerprint = null
        pendingMissionTargets = null
        pendingMissionPackageName = null
        pendingMissionFingerprint = null
        overlayMissionButton = null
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

    fun startSafeMission(
        targets: List<String>,
        startDelayMs: Long = 5_000L,
        expectedPackageName: String? = null,
        expectedFingerprint: String? = null,
        onUpdate: (String) -> Unit
    ): Boolean {
        if (missionActive || targets.isEmpty() || targets.size > 3) return false
        if (targets.any {
                it.isBlank() || it.length > 120 ||
                    X10DeviceAgentPolicy.isHighRiskLabel(it) ||
                    X10DeviceAgentPolicy.containsSensitiveContent(it)
            }) return false
        if (targets.map { X10DeviceAgentPolicy.normalize(it) }.toSet().size != targets.size) return false
        if ((expectedPackageName == null) != (expectedFingerprint == null)) return false
        if (expectedPackageName != null && expectedFingerprint.isNullOrBlank()) return false

        missionTargets = targets.toList()
        missionStepIndex = 0
        missionPackageName = null
        missionFingerprint = null
        missionExpectedPackageName = expectedPackageName
        missionExpectedFingerprint = expectedFingerprint
        missionCallback = onUpdate
        missionActive = true
        reportMission("MISSION ARMED · SWITCH TO TARGET APP · STARTS IN 5 SECONDS")
        missionHandler.postDelayed({ executeMissionStep() }, startDelayMs.coerceIn(1_000L, 10_000L))
        return true
    }

    fun cancelSafeMission(reason: String = "USER_STOPPED") {
        pendingMissionTargets = null
        pendingMissionPackageName = null
        pendingMissionFingerprint = null
        overlayMissionButton?.isEnabled = false
        if (!missionActive) {
            updateOverlayStatus("NO ACTIVE MISSION")
            return
        }
        missionHandler.removeCallbacksAndMessages(null)
        reportMission("MISSION STOPPED · " + reason)
        clearMission()
    }

    private fun executeMissionStep() {
        if (!missionActive) return
        val scan = scanCurrentWindow()
        if (scan == null) {
            finishMission("BLOCKED · NO ACTIVE APPLICATION WINDOW")
            return
        }
        try {
            if (scan.truncated) {
                finishMission("BLOCKED · SCREEN TREE LIMIT REACHED")
                return
            }
            if (scan.packageName == packageName) {
                finishMission("BLOCKED · SWITCH FROM SAMURAI TO THE TARGET APP")
                return
            }
            val controls = scan.candidates.map { it.control }
            val fingerprint = X10DeviceAgentPolicy.screenFingerprint(scan.packageName, controls)
            val expectedPackage = missionPackageName
            if (expectedPackage == null) {
                if (missionExpectedPackageName != null && scan.packageName != missionExpectedPackageName) {
                    finishMission("BLOCKED · TARGET APPLICATION CHANGED BEFORE START")
                    return
                }
                if (missionExpectedFingerprint != null && fingerprint != missionExpectedFingerprint) {
                    finishMission("BLOCKED · TARGET SCREEN CHANGED BEFORE START")
                    return
                }
                missionPackageName = scan.packageName
                missionFingerprint = fingerprint
            } else {
                if (scan.packageName != expectedPackage) {
                    finishMission("BLOCKED · APPLICATION CHANGED DURING MISSION")
                    return
                }
                if (fingerprint != missionFingerprint) {
                    finishMission("BLOCKED · SCREEN CHANGED BEFORE NEXT STEP")
                    return
                }
            }

            val target = missionTargets.getOrNull(missionStepIndex)
            if (target == null) {
                finishMission("MISSION COMPLETED · " + missionStepIndex + " STEPS VERIFIED")
                return
            }
            when (val resolution = X10DeviceAgentPolicy.resolveTarget(target, controls)) {
                is TargetResolution.Blocked -> finishMission("BLOCKED · " + resolution.reason)
                is TargetResolution.Ambiguous -> finishMission("BLOCKED · TARGET AMBIGUOUS · " + resolution.count)
                TargetResolution.NotFound -> finishMission("BLOCKED · TARGET NOT FOUND · " + target)
                is TargetResolution.Found -> {
                    val candidate = scan.candidates.singleOrNull { it.control == resolution.control }
                    if (candidate == null) {
                        finishMission("BLOCKED · TARGET STALE")
                        return
                    }
                    if (!candidate.node.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
                        finishMission("BLOCKED · ANDROID REJECTED CLICK")
                        return
                    }
                    missionFingerprint = fingerprint
                    reportMission("STEP " + (missionStepIndex + 1) + "/" + missionTargets.size +
                        " · CLICK DISPATCHED · VERIFYING SCREEN CHANGE")
                    missionHandler.postDelayed({ verifyMissionStep() }, MISSION_VERIFY_DELAY_MS)
                }
            }
        } finally {
            release(scan)
        }
    }

    private fun verifyMissionStep() {
        if (!missionActive) return
        val scan = scanCurrentWindow()
        if (scan == null) {
            finishMission("BLOCKED · NO ACTIVE WINDOW AFTER CLICK")
            return
        }
        try {
            if (scan.truncated) {
                finishMission("BLOCKED · SCREEN TREE LIMIT REACHED AFTER CLICK")
                return
            }
            if (scan.packageName != missionPackageName) {
                finishMission("BLOCKED · APPLICATION CHANGED AFTER CLICK")
                return
            }
            val controls = scan.candidates.map { it.control }
            val fingerprint = X10DeviceAgentPolicy.screenFingerprint(scan.packageName, controls)
            if (fingerprint == missionFingerprint) {
                finishMission("BLOCKED · NO VISIBLE SCREEN CHANGE · NO RETRY")
                return
            }
            missionFingerprint = fingerprint
            missionStepIndex += 1
            reportMission("STEP " + missionStepIndex + "/" + missionTargets.size + " · SCREEN CHANGE VERIFIED")
            if (missionStepIndex >= missionTargets.size) {
                finishMission("MISSION COMPLETED · " + missionStepIndex + " STEPS VERIFIED")
            } else {
                missionHandler.postDelayed({ executeMissionStep() }, MISSION_NEXT_STEP_DELAY_MS)
            }
        } finally {
            release(scan)
        }
    }

    private fun reportMission(message: String) {
        updateOverlayStatus(message)
        missionCallback?.invoke(message)
    }

    private fun finishMission(message: String) {
        if (!missionActive) return
        reportMission(message)
        clearMission()
    }

    private fun clearMission() {
        missionActive = false
        missionHandler.removeCallbacksAndMessages(null)
        missionTargets = emptyList()
        missionStepIndex = 0
        missionPackageName = null
        missionFingerprint = null
        missionExpectedPackageName = null
        missionExpectedFingerprint = null
        missionCallback = null
    }

    fun observeControls(): DeviceScreenObservation? {
        val scan = scanCurrentWindow() ?: return null
        return try {
            val controls = scan.candidates.map { it.control }
            val fingerprint = X10DeviceAgentPolicy.screenFingerprint(scan.packageName, controls)
            val observation = DeviceScreenObservation(
                packageName = scan.packageName,
                controls = controls,
                truncated = scan.truncated,
                fingerprint = fingerprint
            )
            val metrics = resources.displayMetrics
            runCatching {
                DeviceSenseObservationBridge.accessibility(
                    appId = packageName,
                    foregroundPackage = scan.packageName,
                    widthPx = metrics.widthPixels.coerceAtLeast(1),
                    heightPx = metrics.heightPixels.coerceAtLeast(1),
                    fingerprint = fingerprint,
                    controls = controls,
                    truncated = scan.truncated
                )
            }.onSuccess({ DeviceSenseObservationFeed.publish(it) })
            observation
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
        val appWindow = try {
            windows.firstOrNull {
                it.type == AccessibilityWindowInfo.TYPE_APPLICATION && it.isFocused
            } ?: windows.firstOrNull {
                it.type == AccessibilityWindowInfo.TYPE_APPLICATION && it.isActive
            } ?: windows.firstOrNull {
                it.type == AccessibilityWindowInfo.TYPE_APPLICATION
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
                    val confidence = results
                        ?.getFloatArray(SpeechRecognizer.CONFIDENCE_SCORES)
                        ?.firstOrNull()
                    publishSpeechObservation(transcript, "ru-RU", confidence)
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

    private fun startPendingMission() {
        val targets = pendingMissionTargets ?: return
        val expectedPackageName = pendingMissionPackageName ?: return
        val expectedFingerprint = pendingMissionFingerprint ?: return
        pendingMissionTargets = null
        pendingMissionPackageName = null
        pendingMissionFingerprint = null
        overlayMissionButton?.isEnabled = false
        val started = startSafeMission(
            targets,
            5_000L,
            expectedPackageName,
            expectedFingerprint
        ) { }
        if (!started) {
            updateOverlayStatus("MISSION NOT STARTED · POLICY OR ACTIVE-MISSION BLOCK")
        } else {
            updateOverlayStatus("MISSION AUTHORIZED · SWITCH TO TARGET APP · 5 SECONDS")
        }
    }

    private fun resolveSpokenClick(transcript: String) {
        val route = X10DeviceAgentPolicy.parseMissionCommand(transcript)
        if (route != null) {
            val observation = observeControls()
            if (observation == null || observation.truncated || observation.packageName == packageName) {
                pendingMissionTargets = null
                overlayMissionButton?.isEnabled = false
                updateOverlayStatus("MISSION BLOCKED · OPEN THE TARGET APP AND OBSERVE A COMPLETE SCREEN")
                return
            }
            when (val firstTarget = X10DeviceAgentPolicy.resolveTarget(route.first(), observation.controls)) {
                is TargetResolution.Found -> Unit
                is TargetResolution.Ambiguous -> {
                    pendingMissionTargets = null
                    overlayMissionButton?.isEnabled = false
                    updateOverlayStatus("MISSION BLOCKED · FIRST TARGET AMBIGUOUS")
                    return
                }
                TargetResolution.NotFound -> {
                    pendingMissionTargets = null
                    overlayMissionButton?.isEnabled = false
                    updateOverlayStatus("MISSION BLOCKED · FIRST TARGET NOT VISIBLE")
                    return
                }
                is TargetResolution.Blocked -> {
                    pendingMissionTargets = null
                    overlayMissionButton?.isEnabled = false
                    updateOverlayStatus("MISSION BLOCKED · " + firstTarget.reason)
                    return
                }
            }
            pendingMissionTargets = route
            pendingMissionPackageName = observation.packageName
            pendingMissionFingerprint = observation.fingerprint
            overlayMissionButton?.isEnabled = true
            pendingTarget = null
            pendingPackageName = null
            pendingFingerprint = null
            overlayClickButton?.isEnabled = false
            updateOverlayStatus("HEARD MISSION · " + route.joinToString(" → ") +
                " · TAP CONFIRM VOICE MISSION")
            return
        }
        pendingMissionTargets = null
        pendingMissionPackageName = null
        pendingMissionFingerprint = null
        overlayMissionButton?.isEnabled = false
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

    fun publishSpeechObservation(
        transcript: String,
        locale: String,
        confidence: Float? = null
    ) {
        if (transcript.isBlank()) return
        val metrics = resources.displayMetrics
        val foreground = currentForegroundPackage()
        runCatching {
            DeviceSenseObservationBridge.speech(
                appId = packageName,
                foregroundPackage = foreground,
                widthPx = metrics.widthPixels.coerceAtLeast(1),
                heightPx = metrics.heightPixels.coerceAtLeast(1),
                transcript = transcript,
                locale = locale,
                confidence = confidence
            )
        }.onSuccess({ DeviceSenseObservationFeed.publish(it) })
    }

    fun currentForegroundPackage(): String {
        val root = activeApplicationRoot() ?: return packageName
        return try {
            root.packageName?.toString()?.takeIf { it.isNotBlank() } ?: packageName
        } finally {
            recycle(root)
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
        private const val MISSION_VERIFY_DELAY_MS = 900L
        private const val MISSION_NEXT_STEP_DELAY_MS = 350L

        @Volatile
        private var activeService: X10AccessibilityService? = null

        fun current(): X10AccessibilityService? = activeService
    }
}
