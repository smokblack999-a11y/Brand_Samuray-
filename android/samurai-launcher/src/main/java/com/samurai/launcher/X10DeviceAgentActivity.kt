package com.samurai.launcher

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import org.json.JSONObject
import java.util.concurrent.Executors

class X10DeviceAgentActivity : Activity() {
    private val theme get() = SamuraiThemeStore(this).load()
    private lateinit var status: TextView
    private lateinit var commandInput: EditText
    private lateinit var snapshotOutput: TextView
    private lateinit var executeButton: Button
    private lateinit var browserSnapshotOutput: TextView
    private lateinit var uploadSnapshotButton: Button
    private var latestBrowserSnapshot: JSONObject? = null
    private val snapshotExecutor = Executors.newSingleThreadExecutor()
    private var recognizer: SpeechRecognizer? = null
    private var pendingTarget: String? = null
    private var pendingPackageName: String? = null
    private var pendingFingerprint: String? = null
    private var pendingOverlayStart = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(20), dp(18), dp(20))
            setBackgroundColor(theme.background)
        }
        val scroll = ScrollView(this).apply { isFillViewport = true }
        val content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        scroll.addView(content, ViewGroup.LayoutParams(-1, -2))

        content.addView(text("SAMURAI X10 DEVICE AGENT", 23f, theme.text, true))
        content.addView(text("LOCAL HEARING + ACCESSIBILITY VISION", 10f, theme.accent, true))
        content.addView(text(
            "Голос распознаётся только локальным Android on-device recognizer. Экран читается через Accessibility после отдельного включения в настройках Android. Никакой фоновой записи.",
            12f, theme.muted, false
        ).apply { setPadding(0, dp(8), 0, dp(14)) })

        status = text("CHECKING DEVICE AGENT...", 11f, theme.muted, true)
        content.addView(status, params())
        content.addView(button("OPEN ANDROID ACCESSIBILITY SETTINGS") {
            startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
        }, params())
        content.addView(button("OBSERVE CURRENT SCREEN CONTROLS") {
            showScreenObservation()
        }, params())

        content.addView(button("CAPTURE BROWSER SNAPSHOT · READ ONLY") {
            captureBrowserSnapshot()
        }, params())
        uploadSnapshotButton = button("UPLOAD SNAPSHOT TO CORE · HTTPS") {
            confirmUploadBrowserSnapshot()
        }.apply { isEnabled = false }
        content.addView(uploadSnapshotButton, params())
        browserSnapshotOutput = text("No browser snapshot captured.", 10f, theme.muted, false)
        content.addView(browserSnapshotOutput, params())
        content.addView(button("PUSH TO TALK · LOCAL ONLY") {
            requestMicAndListen()
        }, params())
        content.addView(button("START FLOATING CROSS-APP CONTROL PANEL") {
            startFloatingPanel()
        }, params())

        content.addView(text("TRANSCRIPT / COMMAND", 10f, theme.accent, true).apply {
            setPadding(0, dp(14), 0, dp(6))
        })
        commandInput = EditText(this).apply {
            hint = "Скажи: нажми кнопку Продолжить"
            setTextColor(theme.text)
            setHintTextColor(theme.muted)
            textSize = 14f
            minLines = 2
            maxLines = 4
            setPadding(dp(12), dp(10), dp(12), dp(10))
            background = panel(theme.raised, theme.accentDeep)
        }
        content.addView(commandInput, params())
        content.addView(button("CHECK EXACT TARGET") { checkCommand() }, params())

        executeButton = button("CONFIRM + CLICK ONE BUTTON") { confirmAndClick() }
        executeButton.isEnabled = false
        content.addView(executeButton, params())

        content.addView(text("CURRENT SCREEN · ACCESSIBLE CONTROLS", 10f, theme.accent, true).apply {
            setPadding(0, dp(14), 0, dp(6))
        })
        snapshotOutput = text("No screen observation yet.", 11f, theme.muted, false)
        content.addView(snapshotOutput, params())

        content.addView(text(
            "V1 умеет только одно точное нажатие по уникальной доступной подписи. Ввод текста, пароли, OTP, платежи, отправка, удаление, согласия и другие опасные действия не автоматизируются.",
            10f, theme.muted, false
        ).apply { setPadding(0, dp(14), 0, dp(8)) })

        root.addView(scroll, LinearLayout.LayoutParams(-1, -1))
        setContentView(root)
    }

    override fun onResume() {
        super.onResume()
        updateServiceStatus()
    }

    private fun updateServiceStatus() {
        status.text = if (X10AccessibilityService.current() != null) {
            "ACCESSIBILITY CONNECTED · EXPLICIT USER ENABLED"
        } else {
            "ACCESSIBILITY OFFLINE · ENABLE SAMURAI X10 DEVICE AGENT IN ANDROID SETTINGS"
        }
    }

    private fun showScreenObservation() {
        val service = X10AccessibilityService.current()
        if (service == null) {
            status.text = "BLOCKED · ACCESSIBILITY SERVICE NOT ENABLED"
            snapshotOutput.text = "Open Android Accessibility Settings and enable SAMURAI X10 Device Agent."
            return
        }

        val observation = service.observeControls()
        if (observation == null) {
            status.text = "NO ACTIVE WINDOW · UNLOCK DEVICE AND TRY AGAIN"
            return
        }

        val lines = observation.controls.take(80).mapIndexed { index, control ->
            (index + 1).toString() + ". [" + control.role + "] " + control.label +
                " · " + if (control.enabled) "enabled" else "disabled"
        }
        snapshotOutput.text = "APP: " + observation.packageName +
            "\nCONTROLS: " + observation.controls.size +
            (if (observation.truncated) "\nWARNING: TREE LIMIT REACHED; ACTIONS DISABLED" else "") +
            "\n\n" + if (lines.isEmpty()) "NO SAFE CLICKABLE CONTROLS FOUND" else lines.joinToString("\n")
        status.text = "SCREEN OBSERVED · ACCESSIBILITY TREE ONLY · NO PIXEL OCR"
        pendingTarget = null
        pendingPackageName = null
        pendingFingerprint = null
        executeButton.isEnabled = false
    }

    private fun captureBrowserSnapshot() {
        val service = X10AccessibilityService.current()
        if (service == null) {
            latestBrowserSnapshot = null
            uploadSnapshotButton.isEnabled = false
            status.text = "BLOCKED · ACCESSIBILITY SERVICE NOT ENABLED"
            browserSnapshotOutput.text = "Enable SAMURAI X10 Device Agent in Android Accessibility settings first."
            return
        }

        val snapshot = runCatching { service.captureBrowserSnapshot() }.getOrElse {
            latestBrowserSnapshot = null
            uploadSnapshotButton.isEnabled = false
            status.text = "SNAPSHOT CAPTURE FAILED · " + (it.message ?: "unknown")
            return
        }
        if (!snapshot.optBoolean("ok", false)) {
            latestBrowserSnapshot = null
            uploadSnapshotButton.isEnabled = false
            status.text = "BROWSER SNAPSHOT UNAVAILABLE · " + snapshot.optString("error", "UNKNOWN")
            browserSnapshotOutput.text = "Only Chrome and Samsung Internet are supported for browser snapshots."
            return
        }

        latestBrowserSnapshot = JSONObject(snapshot.toString())
        uploadSnapshotButton.isEnabled = true
        val nodes = snapshot.optJSONArray("nodes")
        val count = nodes?.length() ?: 0
        val preview = (0 until minOf(count, 16)).mapNotNull { index ->
            val node = nodes?.optJSONObject(index) ?: return@mapNotNull null
            val label = node.optString("text").ifBlank { node.optString("contentDescription") }
            label.takeIf { it.isNotBlank() }?.let { "• " + it.take(100) }
        }
        browserSnapshotOutput.text =
            "APP: " + snapshot.optString("packageName") +
            "\nNODES: " + count +
            "\nTRUNCATED: " + snapshot.optBoolean("truncated") +
            "\nREAD ONLY · UNTRUSTED PAGE CONTENT" +
            (if (preview.isEmpty()) "" else "\n\n" + preview.joinToString("\n"))
        status.text = "BROWSER ACCESSIBILITY SNAPSHOT CAPTURED · NOT UPLOADED"
    }

    private fun confirmUploadBrowserSnapshot() {
        val snapshot = latestBrowserSnapshot ?: run {
            status.text = "CAPTURE A BROWSER SNAPSHOT FIRST"
            return
        }
        val connection = X10CoreConnectionStore(this).load()
        if (connection == null) {
            AlertDialog.Builder(this)
                .setTitle("CORE CONNECTION REQUIRED")
                .setMessage("Сначала подключи HTTPS SAMURAI Core в разделе SAMURAI ENGINE. Ключ хранится через Android Keystore.")
                .setNegativeButton("CANCEL", null)
                .setPositiveButton("OPEN CORE SETTINGS") { _, _ ->
                    startActivity(Intent(this, X10EngineActivity::class.java))
                }
                .show()
            return
        }

        AlertDialog.Builder(this)
            .setTitle("UPLOAD BROWSER SNAPSHOT TO CORE?")
            .setMessage(
                "В SAMURAI Core по HTTPS будут отправлены видимый текст страницы и метаданные accessibility-дерева. " +
                "Поля ввода и пароли редактируются. Данные страницы считаются недоверенными. " +
                "Этот endpoint только проверяет и нормализует snapshot: AI-анализ и выполнение действий не запускаются. Продолжить?"
            )
            .setNegativeButton("CANCEL", null)
            .setPositiveButton("UPLOAD") { _, _ -> uploadBrowserSnapshot(connection, snapshot) }
            .show()
    }

    private fun uploadBrowserSnapshot(connection: X10CoreConnection, snapshot: JSONObject) {
        uploadSnapshotButton.isEnabled = false
        status.text = "UPLOADING SNAPSHOT TO CORE OVER HTTPS..."
        snapshotExecutor.execute {
            val result = runCatching { X10AndroidSnapshotClient.upload(connection, JSONObject(snapshot.toString())) }
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                result.onSuccess { response ->
                    val accepted = response.optJSONObject("snapshot")
                    status.text = "CORE ACCEPTED SNAPSHOT · " +
                        (accepted?.optInt("nodeCount", 0) ?: 0) +
                        " NODES · NO AI OR ACTION EXECUTION"
                    uploadSnapshotButton.isEnabled = false
                }.onFailure { error ->
                    status.text = "SNAPSHOT UPLOAD FAILED · " + (error.message ?: "unknown")
                    uploadSnapshotButton.isEnabled = latestBrowserSnapshot != null
                }
            }
        }
    }

    private fun requestMicAndListen() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), MIC_PERMISSION_REQUEST)
            return
        }
        startLocalRecognition()
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == MIC_PERMISSION_REQUEST) {
            if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) {
                startLocalRecognition()
            } else {
                status.text = "MICROPHONE PERMISSION DENIED · NO RECORDING STARTED"
            }
        } else if (requestCode == OVERLAY_MIC_PERMISSION_REQUEST) {
            pendingOverlayStart = false
            if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) {
                openFloatingPanel()
            } else {
                status.text = "MICROPHONE PERMISSION DENIED · FLOATING VOICE PANEL NOT STARTED"
            }
        }
    }

    private fun startFloatingPanel() {
        if (X10AccessibilityService.current() == null) {
            status.text = "ENABLE SAMURAI X10 DEVICE AGENT IN ANDROID ACCESSIBILITY SETTINGS FIRST"
            return
        }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            pendingOverlayStart = true
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), OVERLAY_MIC_PERMISSION_REQUEST)
            return
        }
        openFloatingPanel()
    }

    private fun openFloatingPanel() {
        val service = X10AccessibilityService.current()
        if (service == null) {
            status.text = "ACCESSIBILITY SERVICE DISCONNECTED"
            return
        }
        val opened = service.showControlPanel()
        status.text = if (opened) {
            "FLOATING CONTROL PANEL READY · SWITCH TO THE APP YOU WANT TO CONTROL"
        } else {
            "FLOATING PANEL FAILED · CHECK MICROPHONE PERMISSION AND ACCESSIBILITY"
        }
    }

    private fun startLocalRecognition() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            status.text = "ON-DEVICE SPEECH REQUIRES ANDROID 12 OR NEWER"
            return
        }
        if (!SpeechRecognizer.isOnDeviceRecognitionAvailable(this)) {
            status.text = "LOCAL SPEECH MODEL UNAVAILABLE · CLOUD FALLBACK DISABLED"
            return
        }

        destroyRecognizer()
        try {
            val localRecognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(this)
            recognizer = localRecognizer
            localRecognizer.setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {
                    status.text = "LISTENING · ON-DEVICE · SAY ONE SHORT COMMAND"
                }

                override fun onBeginningOfSpeech() {
                    status.text = "SPEECH DETECTED · ON-DEVICE"
                }

                override fun onRmsChanged(rmsdB: Float) = Unit
                override fun onBufferReceived(buffer: ByteArray?) = Unit

                override fun onEndOfSpeech() {
                    status.text = "PROCESSING LOCALLY..."
                }

                override fun onError(error: Int) {
                    status.text = "LOCAL SPEECH ERROR · CODE " + error + " · NO CLOUD FALLBACK"
                    destroyRecognizer()
                }

                override fun onResults(results: Bundle?) {
                    val transcript = results
                        ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                        ?.firstOrNull()
                        .orEmpty()
                    commandInput.setText(transcript)
                    destroyRecognizer()
                    if (transcript.isBlank()) {
                        status.text = "NO SPEECH RECOGNIZED · TRY AGAIN"
                    } else {
                        status.text = "TRANSCRIPT READY · REVIEW BEFORE EXECUTION"
                        checkCommand()
                    }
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
            localRecognizer.startListening(intent)
        } catch (error: Exception) {
            destroyRecognizer()
            status.text = "ON-DEVICE SPEECH START FAILED · " + (error.message ?: "unknown")
        }
    }

    private fun destroyRecognizer() {
        val current = recognizer
        recognizer = null
        try { current?.cancel() } catch (_: Exception) { }
        try { current?.destroy() } catch (_: Exception) { }
    }

    private fun checkCommand() {
        val target = X10DeviceAgentPolicy.parseTapCommand(commandInput.text.toString())
        if (target == null) {
            pendingTarget = null
            pendingPackageName = null
            pendingFingerprint = null
            executeButton.isEnabled = false
            status.text = "COMMAND NOT SUPPORTED · USE: НАЖМИ КНОПКУ + EXACT LABEL"
            return
        }

        val service = X10AccessibilityService.current()
        val observation = service?.observeControls()
        if (observation == null) {
            pendingTarget = null
            pendingPackageName = null
            pendingFingerprint = null
            executeButton.isEnabled = false
            status.text = "BLOCKED · ACCESSIBILITY SERVICE OR ACTIVE WINDOW UNAVAILABLE"
            return
        }
        if (observation.truncated) {
            pendingTarget = null
            pendingPackageName = null
            pendingFingerprint = null
            executeButton.isEnabled = false
            status.text = "BLOCKED · SCREEN TREE LIMIT REACHED"
            return
        }

        when (val resolution = X10DeviceAgentPolicy.resolveTarget(target, observation.controls)) {
            is TargetResolution.Found -> {
                pendingTarget = target
                pendingPackageName = observation.packageName
                pendingFingerprint = observation.fingerprint
                executeButton.isEnabled = true
                status.text = "ONE EXACT MATCH FOUND · " + resolution.control.label +
                    " · APP " + resolution.control.packageName
            }
            is TargetResolution.Ambiguous -> {
                pendingTarget = null
                pendingPackageName = null
                pendingFingerprint = null
                executeButton.isEnabled = false
                status.text = "BLOCKED · " + resolution.count + " EXACT MATCHES · TARGET IS AMBIGUOUS"
            }
            TargetResolution.NotFound -> {
                pendingTarget = null
                executeButton.isEnabled = false
                status.text = "TARGET NOT FOUND · OBSERVE SCREEN AGAIN"
            }
            is TargetResolution.Blocked -> {
                pendingTarget = null
                executeButton.isEnabled = false
                status.text = "BLOCKED · " + resolution.reason
            }
        }
    }

    private fun confirmAndClick() {
        val target = pendingTarget ?: return
        val expectedPackageName = pendingPackageName ?: return
        val expectedFingerprint = pendingFingerprint ?: return
        AlertDialog.Builder(this)
            .setTitle("CONFIRM ONE ACCESSIBILITY CLICK")
            .setMessage("SAMURAI will search the active screen again and click only one enabled control whose accessible label exactly equals:\n\n" +
                target + "\n\nNo coordinate guessing. Continue?")
            .setNegativeButton("CANCEL", null)
            .setPositiveButton("CLICK ONCE") { _, _ ->
                val service = X10AccessibilityService.current()
                if (service == null) {
                    status.text = "BLOCKED · ACCESSIBILITY SERVICE DISCONNECTED"
                    executeButton.isEnabled = false
                    return@setPositiveButton
                }
                executeButton.isEnabled = false
                val result = service.clickExactLabel(target, expectedPackageName, expectedFingerprint)
                pendingTarget = null
                pendingPackageName = null
                pendingFingerprint = null
                val resultMessage = when (result) {
                    "ACTION_DISPATCHED" -> "ACTION DISPATCHED TO ANDROID · VERIFY SCREEN RESULT"
                    "TARGET_NOT_FOUND" -> "BLOCKED · TARGET DISAPPEARED BEFORE CLICK"
                    "BLOCKED_TREE_LIMIT_REACHED" -> "BLOCKED · SCREEN TREE TOO LARGE TO PROVE UNIQUENESS"
                    "NO_ACTIVE_WINDOW" -> "BLOCKED · NO ACTIVE WINDOW"
                    "BLOCKED_APP_CHANGED" -> "BLOCKED · ACTIVE APP CHANGED AFTER APPROVAL"
                    "BLOCKED_SCREEN_CHANGED" -> "BLOCKED · SCREEN CHANGED AFTER APPROVAL"
                    "ACTION_REJECTED_BY_ANDROID" -> "ANDROID REJECTED ACCESSIBILITY CLICK"
                    else -> "BLOCKED · " + result
                }
                showScreenObservation()
                status.text = resultMessage
            }
            .show()
    }

    private fun button(label: String, action: () -> Unit) = Button(this).apply {
        text = label
        isAllCaps = false
        textSize = 11f
        setTextColor(theme.text)
        background = panel(theme.raised, theme.accent)
        setOnClickListener { action() }
    }

    private fun text(value: String, size: Float, color: Int, bold: Boolean) = TextView(this).apply {
        text = value
        textSize = size
        setTextColor(color)
        typeface = if (bold) android.graphics.Typeface.DEFAULT_BOLD else android.graphics.Typeface.DEFAULT
    }

    private fun panel(fill: Int, stroke: Int) = android.graphics.drawable.GradientDrawable().apply {
        setColor(fill)
        cornerRadius = dp(theme.radiusDp).toFloat()
        setStroke(dp(1), stroke)
    }

    private fun params() = LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(8) }
    private fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()

    override fun onDestroy() {
        destroyRecognizer()
        snapshotExecutor.shutdownNow()
        latestBrowserSnapshot = null
        super.onDestroy()
    }

    companion object {
        private const val MIC_PERMISSION_REQUEST = 731
        private const val OVERLAY_MIC_PERMISSION_REQUEST = 732
    }
}
