package com.samuraios.app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import java.io.ByteArrayOutputStream
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.webkit.ProxyConfig
import androidx.webkit.ProxyController
import androidx.webkit.WebViewFeature
import androidx.webkit.WebViewCompat
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.UUID

/**
 * Persistent in-app browser surface. It deliberately does not export cookies or
 * page contents to the remote engine. The existing Device Agent can observe and
 * control this foreground window only when its own consent/settings are enabled.
 */
class SamuraiEmbeddedBrowserActivity : ComponentActivity() {
    private data class PendingNavigationAck(val commandId: String, val leaseToken: String, val targetHost: String)
    private lateinit var webView: WebView
    private lateinit var address: EditText
    private lateinit var status: TextView
    private val io = Executors.newSingleThreadExecutor()
    private val handler = Handler(Looper.getMainLooper())
    private val offlineOcr = OfflineOcrEngine(this)
    private var taskId: String = ""
    private var lastNotifiedStatus: String = ""
    private var polling = false
    private var commandPolling = false
    private var commandInFlight = false
    private var pendingNavigationAck: PendingNavigationAck? = null
    @Volatile private var allowedDomains: Set<String> = emptySet()
    private var deviceSessionId: String = ""
    @Volatile private var controlOwner: String = "manual"
    @Volatile private var pendingTaskUrl: String? = null
    private lateinit var controlButton: Button
    private var taskProxy: TaskWebViewProxy? = null
    private var webRtcBlocker: androidx.webkit.ScriptHandler? = null
    private var taskProxySetupAttempted = false
    @Volatile private var taskProxyReady = false

    private val commandPoll = object : Runnable {
        override fun run() {
            if (taskId.isNotBlank() && controlOwner == "engine") pollDeviceCommand()
            handler.postDelayed(this, 1200L)
        }
    }

    private val statusPoll = object : Runnable {
        override fun run() {
            if (taskId.isNotBlank()) pollTaskStatus()
            handler.postDelayed(this, 10_000L)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 8801)
        }
        taskId = intent.getStringExtra(EXTRA_TASK_ID).orEmpty()
            .ifBlank { getSharedPreferences(PREFS, MODE_PRIVATE).getString(KEY_TASK_ID, "").orEmpty() }

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(0xFF080E1B.toInt())
        }
        val top = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(12), dp(8), dp(12), dp(8))
        }
        status = TextView(this).apply {
            text = if (taskId.isBlank()) "SAMURAI BROWSER · MANUAL MODE" else "TASK $taskId"
            setTextColor(0xFF7ECFFF.toInt())
            textSize = 12f
        }
        address = EditText(this).apply {
            setText(savedInstanceState?.getString(STATE_URL)
                ?: intent.getStringExtra(EXTRA_URL)
                ?: getSharedPreferences(PREFS, MODE_PRIVATE).getString(KEY_URL, "https://"))
            setTextColor(0xFFEAF2FF.toInt())
            setHintTextColor(0xFF8195AE.toInt())
            hint = "https://site.example"
            textSize = 13f
            isSingleLine = true
            inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_URI
            imeOptions = android.view.inputmethod.EditorInfo.IME_ACTION_GO
            setPadding(dp(10), dp(5), dp(10), dp(5))
            setBackgroundColor(0xFF142237.toInt())
            setOnEditorActionListener { _, actionId, _ ->
                if (actionId == android.view.inputmethod.EditorInfo.IME_ACTION_GO) {
                    navigateFromAddress()
                    true
                } else false
            }
        }
        val addressRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        addressRow.addView(address, LinearLayout.LayoutParams(0, dp(44), 1f))
        addressRow.addView(Button(this).apply {
            text = "ОТКРЫТЬ"
            setOnClickListener { navigateFromAddress() }
        }, LinearLayout.LayoutParams(dp(92), dp(44)))
        val controls = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        controls.addView(Button(this).apply {
            text = "←"
            setOnClickListener { if (webView.canGoBack()) webView.goBack() }
        })
        controls.addView(Button(this).apply {
            text = "→"
            setOnClickListener { if (webView.canGoForward()) webView.goForward() }
        })
        controls.addView(Button(this).apply {
            text = "↻"
            setOnClickListener { webView.reload() }
        })
        controlButton = Button(this).apply {
            text = "ЗАБРАТЬ УПРАВЛЕНИЕ"
            setOnClickListener { changeControlOwner(if (controlOwner == "engine") "manual" else "engine") }
        }
        controls.addView(controlButton)
        top.addView(status)
        top.addView(addressRow)
        top.addView(controls)
        top.addView(Button(this).apply {
            text = "УСТАНОВИТЬ OCR RU+EN · ОФЛАЙН"
            setOnClickListener { prepareOfflineOcrModels() }
        })
        root.addView(top)

        webView = WebView(this).apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.javaScriptCanOpenWindowsAutomatically = false
            settings.setSupportMultipleWindows(false)
            webChromeClient = WebChromeClient()
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView?, request: android.webkit.WebResourceRequest?): Boolean {
                    val target = request?.url ?: return true
                    if (taskId.isBlank()) {
                        return target.scheme !in setOf("https", "http")
                    }
                    val host = target.host?.lowercase().orEmpty()
                    // Task WebViews are HTTPS-only. Engine ownership additionally enforces
                    // the server host allowlist; the proxy validates every CONNECT.
                    return target.scheme != "https" || host.isBlank() || target.userInfo != null || (controlOwner == "engine" && host !in allowedDomains)
                }

                @Suppress("DEPRECATION")
                override fun shouldOverrideUrlLoading(view: WebView?, url: String?): Boolean {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) return false
                    val target = runCatching { android.net.Uri.parse(url.orEmpty()) }.getOrNull() ?: return true
                    if (taskId.isBlank()) return target.scheme !in setOf("https", "http")
                    val host = target.host?.lowercase().orEmpty()
                    return target.scheme != "https" || host.isBlank() || target.userInfo != null || (controlOwner == "engine" && host !in allowedDomains)
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    if (!url.isNullOrBlank()) {
                        address.setText(url)
                        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_URL, url).apply()
                        val pending = pendingNavigationAck
                        val finishedHost = runCatching { android.net.Uri.parse(url).host?.lowercase().orEmpty() }.getOrDefault("")
                        if (pending != null && controlOwner == "engine" && finishedHost in allowedDomains) {
                            pendingNavigationAck = null
                            acknowledgeDeviceCommand(
                                pending.commandId, pending.leaseToken,
                                JSONObject().put("ok", true).put("execution", "navigation_finished").put("host", finishedHost)
                            )
                        }
                    }
                }
            }
            setBackgroundColor(0xFFFFFFFF.toInt())
        }
        root.addView(webView)
        setContentView(root)

        val initialUrl = savedInstanceState?.getString(STATE_URL)
            ?: intent.getStringExtra(EXTRA_URL)
            ?: getSharedPreferences(PREFS, MODE_PRIVATE).getString(KEY_URL, null)
        if (taskId.isBlank() && savedInstanceState != null) {
            val restored = webView.restoreState(savedInstanceState)
            if (restored == null && !initialUrl.isNullOrBlank()) loadManualUrl(initialUrl)
        } else if (!initialUrl.isNullOrBlank() && initialUrl != "https://") {
            // Never restore a task WebView before its server allowlist is loaded.
            if (taskId.isBlank()) loadManualUrl(initialUrl) else pendingTaskUrl = initialUrl
        }
        if (taskId.isNotBlank()) {
            getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_TASK_ID, taskId).apply()
            // Bridge session IDs are globally unique in the Engine database.
            // Keep one stable ID per task, not one ID shared by every task on this device.
            val sessionPrefKey = "$KEY_DEVICE_SESSION:$taskId"
            deviceSessionId = getSharedPreferences(PREFS, MODE_PRIVATE)
                .getString(sessionPrefKey, null) ?: UUID.randomUUID().toString().also {
                    getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(sessionPrefKey, it).apply()
                }
            createNotificationChannel()
            attachDeviceSession()
            handler.post(statusPoll)
            handler.post(commandPoll)
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putString(STATE_URL, webView.url ?: address.text.toString())
        webView.saveState(outState)
        super.onSaveInstanceState(outState)
    }

    override fun onPause() {
        handler.removeCallbacks(commandPoll)
        webView.onPause()
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        webView.onResume()
        if (taskId.isNotBlank()) {
            handler.removeCallbacks(commandPoll)
            handler.post(commandPoll)
        }
    }

    override fun onDestroy() {
        handler.removeCallbacks(statusPoll)
        handler.removeCallbacks(commandPoll)
        webView.stopLoading()
        webView.destroy()
        webRtcBlocker?.remove()
        webRtcBlocker = null
        if (taskProxy != null) {
            runCatching {
                if (WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE)) {
                    ProxyController.getInstance().clearProxyOverride(
                        java.util.concurrent.Executor { command -> handler.post(command) },
                        Runnable { taskProxy?.close(); taskProxy = null; taskProxyReady = false }
                    )
                } else {
                    taskProxy?.close()
                    taskProxy = null
                }
            }.onFailure {
                taskProxy?.close()
                taskProxy = null
            }
        }
        io.execute { offlineOcr.close() }
        io.shutdown()
        super.onDestroy()
    }


    /**
     * WebView proxy override is process-wide. Task mode therefore fails closed:
     * no task URL is loaded unless the runtime supports PROXY_OVERRIDE and the
     * loopback DNS-pinning proxy has been installed successfully.
     */
    private fun configureTaskProxy() {
        if (taskId.isBlank() || taskProxySetupAttempted || allowedDomains.isEmpty()) return
        taskProxySetupAttempted = true
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE)) {
            status.text = "BLOCKED · WebView proxy feature unsupported"
            return
        }
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            status.text = "BLOCKED · document-start WebRTC guard unsupported"
            return
        }
        try {
            // Install before any task page is loaded. This blocks WebRTC's direct
            // UDP/STUN path inside the task WebView; the HTTP(S) proxy alone cannot.
            webRtcBlocker?.remove()
            webRtcBlocker = WebViewCompat.addDocumentStartJavaScript(
                webView, WEBRTC_BLOCKER_SCRIPT, setOf("*")
            )
            val proxy = TaskWebViewProxy({ allowedDomains }) { controlOwner == "manual" }
            val port = proxy.start()
            taskProxy = proxy
            val config = ProxyConfig.Builder()
                .addProxyRule("127.0.0.1:$port")
                .removeImplicitRules()
                .build()
            ProxyController.getInstance().setProxyOverride(
                config,
                java.util.concurrent.Executor { command -> handler.post(command) },
                Runnable {
                    taskProxyReady = true
                    status.text = "TASK $taskId · PINNED HTTPS PROXY"
                    loadPendingTaskUrl()
                }
            )
        } catch (error: Exception) {
            taskProxy?.close()
            taskProxy = null
            status.text = "BLOCKED · proxy setup failed"
        }
    }

    private fun loadPendingTaskUrl() {
        if (!taskProxyReady) return
        val pending = pendingTaskUrl ?: return
        val uri = runCatching { android.net.Uri.parse(pending) }.getOrNull()
        val host = uri?.host?.lowercase().orEmpty()
        if (uri?.scheme == "https" && host.isNotBlank() && host in allowedDomains && uri.userInfo == null) {
            pendingTaskUrl = null
            webView.loadUrl(pending)
        } else if (allowedDomains.isNotEmpty()) {
            pendingTaskUrl = null
            status.text = "BLOCKED · URL вне разрешённого списка задачи"
        }
    }

    private fun navigateFromAddress() {
        val entered = address.text.toString().trim()
        val raw = if (entered.isNotBlank() && "://" !in entered) "https://$entered" else entered
        if (taskId.isBlank()) {
            loadManualUrl(raw)
            return
        }
        if (controlOwner != "manual") {
            Toast.makeText(this, "Сначала забери управление у движка", Toast.LENGTH_LONG).show()
            return
        }
        val uri = runCatching { android.net.Uri.parse(raw) }.getOrNull()
        val host = uri?.host?.lowercase().orEmpty()
        if (uri?.scheme == "https" && host.isNotBlank() && host in allowedDomains && uri.userInfo == null) {
            webView.loadUrl(uri.toString())
        } else {
            Toast.makeText(this, "В задаче разрешены только HTTPS-домены из allowlist", Toast.LENGTH_LONG).show()
        }
    }

    private fun loadManualUrl(raw: String) {
        val uri = runCatching { android.net.Uri.parse(raw) }.getOrNull()
        if (uri != null && uri.scheme in setOf("https", "http") && !uri.host.isNullOrBlank() && uri.userInfo == null) {
            webView.loadUrl(raw)
        } else {
            Toast.makeText(this, "Некорректный HTTP/HTTPS адрес", Toast.LENGTH_LONG).show()
        }
    }

    private fun deviceApi(method: String, path: String, body: JSONObject? = null): JSONObject {
        val cfg = EngineConnectionConfig.load(this)
        require(EngineConnectionConfig.isAllowedBaseUrl(cfg.baseUrl) && cfg.apiToken.length >= 24)
        val connection = (URL(cfg.baseUrl.trimEnd('/') + path).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 5000
            readTimeout = 7000
            instanceFollowRedirects = false
            setRequestProperty("Authorization", "Bearer " + cfg.apiToken)
            setRequestProperty("Accept", "application/json")
            setRequestProperty("Cache-Control", "no-store")
            if (body != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
            }
        }
        try {
            if (body != null) connection.outputStream.use {
                it.write(body.toString().toByteArray(Charsets.UTF_8))
            }
            val code = connection.responseCode
            val stream = if (code in 200..299) connection.inputStream else connection.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
            require(code in 200..299) { "Device bridge HTTP $code: $text" }
            return if (text.isBlank()) JSONObject() else JSONObject(text)
        } finally { connection.disconnect() }
    }

    private fun attachDeviceSession() {
        if (taskId.isBlank() || deviceSessionId.isBlank()) return
        io.execute {
            val result = runCatching {
                deviceApi("POST", "/api/tasks/$taskId/device/attach",
                    JSONObject().put("session_id", deviceSessionId))
            }
            handler.post {
                result.onSuccess {
                    controlOwner = it.optString("state", "manual")
                    updateControlButton()
                }.onFailure {
                    status.text = "DEVICE BRIDGE OFFLINE · ${it.message ?: "unknown error"}"
                }
            }
        }
    }

    private fun changeControlOwner(owner: String) {
        if (taskId.isBlank() || deviceSessionId.isBlank()) return
        if (owner == "manual") {
            controlOwner = "manual"
            taskProxy?.closeActiveConnections()
            webView.stopLoading()
            pendingNavigationAck?.let { pending ->
                pendingNavigationAck = null
                acknowledgeDeviceCommand(
                    pending.commandId, pending.leaseToken,
                    JSONObject().put("ok", false).put("needs_human", true).put("error", "manual_takeover_during_navigation")
                )
            }
            updateControlButton()
        }
        controlButton.isEnabled = false
        io.execute {
            val result = runCatching {
                deviceApi("POST", "/api/tasks/$taskId/device/$deviceSessionId/control/$owner")
            }
            handler.post {
                controlButton.isEnabled = true
                result.onSuccess {
                    val previousOwner = controlOwner
                    controlOwner = it.optString("owner", owner)
                    if (previousOwner != controlOwner) taskProxy?.closeActiveConnections()
                    updateControlButton()
                    status.text = if (controlOwner == "manual") "РУЧНОЙ РЕЖИМ · ТА ЖЕ WEBVIEW" else "ENGINE MODE · WEBVIEW SESSION"
                    Toast.makeText(this, if (controlOwner == "manual") "Управление у пользователя" else "Управление передано Engine", Toast.LENGTH_SHORT).show()
                }.onFailure {
                    Toast.makeText(this, "Не удалось сменить владельца: ${it.message}", Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    private fun updateControlButton() {
        controlButton.text = if (controlOwner == "engine") "ЗАБРАТЬ УПРАВЛЕНИЕ" else "ВЕРНУТЬ УПРАВЛЕНИЕ ENGINE"
    }

    private fun pollTaskStatus() {
        if (polling) return
        polling = true
        io.execute {
            val result = runCatching {
                val cfg = EngineConnectionConfig.load(this)
                require(EngineConnectionConfig.isAllowedBaseUrl(cfg.baseUrl) && cfg.apiToken.length >= 24)
                val connection = (URL(cfg.baseUrl.trimEnd('/') + "/api/tasks/$taskId").openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 5000
                    readTimeout = 7000
                    instanceFollowRedirects = false
                    setRequestProperty("Authorization", "Bearer " + cfg.apiToken)
                    setRequestProperty("Accept", "application/json")
                    setRequestProperty("Cache-Control", "no-store")
                }
                try {
                    val code = connection.responseCode
                    require(code in 200..299) { "Task status HTTP $code" }
                    val taskJson = JSONObject(connection.inputStream.bufferedReader().use { it.readText() })
                    val taskState = taskJson.optString("status").lowercase()
                    val domains = taskJson.optJSONArray("allowed_domains")
                    val configured = if (domains == null) emptySet() else (0 until domains.length()).mapNotNull { domains.optString(it).lowercase().takeIf(String::isNotBlank) }.toSet()
                    val startHost = runCatching { android.net.Uri.parse(taskJson.optString("start_url")).host?.lowercase() }.getOrNull()
                    allowedDomains = configured + listOfNotNull(startHost)
                    runCatching { deviceApi("POST", "/api/tasks/$taskId/device/$deviceSessionId/heartbeat") }
                    taskState
                } finally { connection.disconnect() }
            }
            handler.post {
                polling = false
                result.getOrNull()?.let { state ->
                    if (allowedDomains.isNotEmpty()) configureTaskProxy()
                    loadPendingTaskUrl()
                    status.text = if (taskProxyReady) "TASK $taskId · $state · PROXY" else "TASK $taskId · $state"
                    val terminal = state in setOf("completed", "succeeded", "failed", "cancelled", "stopped", "awaiting_approval", "needs_human")
                    if (terminal && state != lastNotifiedStatus) {
                        lastNotifiedStatus = state
                        showTaskNotification(state)
                    }
                }
            }
        }
    }

    private fun pollDeviceCommand() {
        if (commandPolling || commandInFlight || controlOwner != "engine" || deviceSessionId.isBlank()) return
        commandPolling = true
        io.execute {
            val result = runCatching { deviceApi("GET", "/api/tasks/$taskId/device/$deviceSessionId/commands/next") }
            handler.post {
                commandPolling = false
                if (controlOwner != "engine") return@post
                val command = result.getOrNull()?.optJSONObject("command") ?: return@post
                commandInFlight = true
                executeDeviceCommand(command)
            }
        }
    }

    private fun executeDeviceCommand(command: JSONObject) {
        val commandId = command.optString("command_id")
        val leaseToken = command.optString("lease_token")
        val payload = command.optJSONObject("payload")
        if (commandId.isBlank() || leaseToken.length != 32 || payload == null) {
            acknowledgeDeviceCommand(commandId, leaseToken, JSONObject().put("ok", false).put("error", "invalid_command_envelope"))
            return
        }
        val action = payload.optString("action")
        if (action == "fill" && payload.optString("value").contains("{{secret:", ignoreCase = true)) {
            acknowledgeDeviceCommand(commandId, leaseToken, JSONObject().put("ok", false).put("needs_human", true).put("error", "worker_secret_not_available_on_device"))
            return
        }
        when (action) {
            "capture" -> captureAndUploadScreenshot(commandId, leaseToken)
            "goto" -> {
                val targetUrl = payload.optString("url")
                val uri = runCatching { android.net.Uri.parse(targetUrl) }.getOrNull()
                val host = uri?.host?.lowercase().orEmpty()
                if (!taskProxyReady || uri?.scheme != "https" || host.isBlank() || host !in allowedDomains || uri.userInfo != null) {
                    acknowledgeDeviceCommand(commandId, leaseToken, JSONObject().put("ok", false).put("needs_human", true).put("error", "navigation_host_not_allowlisted"))
                } else {
                    val pending = PendingNavigationAck(commandId, leaseToken, host)
                    pendingNavigationAck = pending
                    webView.loadUrl(targetUrl)
                    handler.postDelayed({
                        if (pendingNavigationAck === pending) {
                            pendingNavigationAck = null
                            acknowledgeDeviceCommand(
                                commandId, leaseToken,
                                JSONObject().put("ok", false).put("needs_human", true).put("error", "navigation_timeout")
                            )
                        }
                    }, 25_000L)
                }
            }
            "wait_url" -> {
                val expected = payload.optString("value")
                val current = webView.url.orEmpty()
                acknowledgeDeviceCommand(commandId, leaseToken, JSONObject().put("ok", current.contains(expected)).put("url", runCatching { android.net.Uri.parse(current).buildUpon().clearQuery().fragment(null).build().toString() }.getOrDefault("")).put("needs_human", !current.contains(expected)))
            }
            "inspect", "click", "fill", "select", "check", "wait_text", "choose" -> {
                val target = payload.optJSONObject("target") ?: JSONObject()
                val script = buildDeviceScript(action, target, payload.optString("value"), payload.optBoolean("checked"), payload, payload.optString("dom_fingerprint"))
                webView.evaluateJavascript(script) { raw ->
                    val result = runCatching { JSONObject(raw ?: "{}") }
                        .getOrElse { JSONObject().put("ok", false).put("error", "invalid_webview_result") }
                    acknowledgeDeviceCommand(commandId, leaseToken, result)
                }
            }
            else -> acknowledgeDeviceCommand(commandId, leaseToken, JSONObject().put("ok", false).put("needs_human", true).put("error", "unsupported_action"))
        }
    }


    private fun prepareOfflineOcrModels() {
        status.text = "OCR · DOWNLOADING RU+EN MODELS"
        io.execute {
            val result = runCatching {
                offlineOcr.prepareModels { progress ->
                    handler.post { status.text = "OCR · $progress" }
                }
            }
            handler.post {
                val ready = result.getOrDefault(false)
                status.text = if (ready) "OCR RU+EN · OFFLINE READY" else "OCR BLOCKED · MODEL DOWNLOAD/VERIFY FAILED"
                Toast.makeText(this, if (ready) "Русский и английский OCR готовы офлайн" else "Не удалось подготовить OCR-модели", Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun captureAndUploadScreenshot(commandId: String, leaseToken: String) {
        if (controlOwner != "engine" || webView.width <= 0 || webView.height <= 0) {
            acknowledgeDeviceCommand(commandId, leaseToken, JSONObject().put("ok", false).put("needs_human", true).put("error", "screenshot_unavailable"))
            return
        }
        val scale = minOf(1f, 1280f / webView.width.toFloat(), 1600f / webView.height.toFloat())
        val width = (webView.width * scale).toInt().coerceAtLeast(1)
        val height = (webView.height * scale).toInt().coerceAtLeast(1)
        val bitmap = runCatching {
            Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888).also { image ->
                val canvas = Canvas(image)
                canvas.scale(width.toFloat() / webView.width, height.toFloat() / webView.height)
                webView.draw(canvas)
            }
        }.getOrNull()
        if (bitmap == null) {
            acknowledgeDeviceCommand(commandId, leaseToken, JSONObject().put("ok", false).put("needs_human", true).put("error", "screenshot_render_failed"))
            return
        }
        val bytes = ByteArrayOutputStream().use { output ->
            var quality = 72
            do {
                output.reset()
                bitmap.compress(Bitmap.CompressFormat.JPEG, quality, output)
                quality -= 8
            } while (output.size() > 750_000 && quality >= 32)
            output.toByteArray()
        }
        bitmap.recycle()
        if (bytes.isEmpty() || bytes.size > 750_000) {
            acknowledgeDeviceCommand(commandId, leaseToken, JSONObject().put("ok", false).put("needs_human", true).put("error", "screenshot_size_limit"))
            return
        }
        io.execute {
            val ocrText = runCatching { offlineOcr.recognize(bytes) }.getOrNull()
            val uploaded = runCatching {
                val cfg = EngineConnectionConfig.load(this)
                require(EngineConnectionConfig.isAllowedBaseUrl(cfg.baseUrl) && cfg.apiToken.length >= 24)
                val connection = (URL(cfg.baseUrl.trimEnd('/') + "/api/tasks/$taskId/device/$deviceSessionId/observations/screenshot").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 5000
                    readTimeout = 7000
                    instanceFollowRedirects = false
                    doOutput = true
                    setRequestProperty("Authorization", "Bearer " + cfg.apiToken)
                    setRequestProperty("Content-Type", "image/jpeg")
                    setRequestProperty("Accept", "application/json")
                    setRequestProperty("Cache-Control", "no-store")
                    setFixedLengthStreamingMode(bytes.size)
                }
                try {
                    connection.outputStream.use { it.write(bytes) }
                    val code = connection.responseCode
                    val stream = if (code in 200..299) connection.inputStream else connection.errorStream
                    val text = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
                    require(code in 200..299) { "Screenshot upload HTTP $code: $text" }
                    JSONObject(text)
                } finally { connection.disconnect() }
            }
            val result = uploaded.fold(
                onSuccess = { response ->
                    val ref = response.optString("screenshot_ref")
                    if (ref.isBlank()) JSONObject().put("ok", false).put("error", "missing_screenshot_ref")
                    else JSONObject().put("ok", true).put("execution", "screenshot_captured").put("screenshot_ref", ref).put("bytes", bytes.size).apply {
                        if (!ocrText.isNullOrBlank()) put("ocr_text", ocrText.take(3000))
                    }
                },
                onFailure = { error ->
                    JSONObject().put("ok", false).put("needs_human", true).put("error", "screenshot_upload_failed").put("detail", error.message.orEmpty().take(160))
                }
            )
            acknowledgeDeviceCommand(commandId, leaseToken, result)
        }
    }

    private fun buildDeviceScript(action: String, target: JSONObject, value: String, checked: Boolean, choice: JSONObject? = null, expectedFingerprint: String = ""): String {
        val actionJson = JSONObject.quote(action)
        val targetJson = target.toString()
        val valueJson = JSONObject.quote(value)
        val checkedJson = checked.toString()
        val choiceJson = (choice ?: JSONObject()).toString()
        val expectedFingerprintJson = JSONObject.quote(expectedFingerprint)
        return """
            (() => {
              const action = $actionJson, target = $targetJson, value = $valueJson, checked = $checkedJson;
              const choice = $choiceJson, expectedFingerprint = $expectedFingerprintJson;
              const norm = s => String(s || '').replace(/\s+/g, ' ').trim();
              const redactText = s => norm(s).replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]').replace(/\b(?:\+?\d[\d\s().-]{7,}\d)\b/g, '[redacted-phone]').replace(/(password|passwd|token|secret|api[_ -]?key|пароль)\s*[:=]\s*\S+/gi, '$1=[redacted]');
              const clip = s => redactText(s).slice(0,240);
              const safeUrl = u => { try { const x = new URL(u, location.href); x.search = ''; x.hash = ''; return x.href.slice(0,500); } catch (_) { return ''; } };
              const visible = el => {
                if (!el || !el.isConnected) return false;
                const r = el.getBoundingClientRect(), s = getComputedStyle(el);
                return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0' && !el.closest('[aria-hidden=true]');
              };
              const collectChoices = () => {
                const contextOf = el => clip((el.closest('fieldset,[role=group],article,section,li,[class*=card],[class*=plan]') || el.parentElement || el).innerText || '').slice(0,180);
                const result = [];
                const add = (kind, elements, labelOf) => {
                  let index = 0;
                  for (const el of elements) {
                    if (!visible(el) || el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
                    const label = clip(labelOf(el));
                    if (!label) continue;
                    result.push({kind,index,label,context:contextOf(el),el});
                    index += 1;
                    if (index >= 61) break;
                  }
                };
                add('button', Array.from(document.querySelectorAll('button,input[type=button],[role=button]')), el => el.getAttribute('aria-label') || el.innerText || el.value || el.textContent);
                add('link', Array.from(document.querySelectorAll('a[href]')), el => el.getAttribute('aria-label') || el.innerText || el.textContent);
                let radioIndex = 0;
                for (const el of Array.from(document.querySelectorAll('input[type=radio],[role=radio]'))) {
                  const labels = el.labels ? Array.from(el.labels) : [];
                  const visibleLabel = labels.find(visible) || (el.parentElement && visible(el.parentElement) ? el.parentElement : null);
                  if ((!visible(el) && !visibleLabel) || el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
                  const label = clip(el.getAttribute('aria-label') || labels.map(x => x.innerText).join(' ') || (visibleLabel && visibleLabel.innerText));
                  if (!label) continue;
                  result.push({kind:'radio',index:radioIndex,label,context:contextOf(visibleLabel || el),el,clickTarget:visible(el) ? el : visibleLabel});
                  radioIndex += 1;
                  if (radioIndex >= 61) break;
                }
                return result;
              };
              const fingerprint = data => {
                const raw = JSON.stringify(data);
                let hash = 2166136261;
                for (let i = 0; i < raw.length; i++) { hash ^= raw.charCodeAt(i); hash = Math.imul(hash, 16777619); }
                return (hash >>> 0).toString(16).padStart(8, '0');
              };
              const snapshot = () => {
                const text = el => clip(el.innerText || el.textContent || '');
                const labels = Array.from(document.querySelectorAll('label')).filter(visible).map(text).filter(Boolean).slice(0,60);
                const headings = Array.from(document.querySelectorAll('h1,h2,h3')).filter(visible).map(text).filter(Boolean).slice(0,20);
                const buttons = Array.from(document.querySelectorAll('button,input[type=button],input[type=submit],[role=button]')).filter(visible).map(el => ({
                  text: text(el), aria_label: clip(el.getAttribute('aria-label') || ''), role: el.getAttribute('role') || (el.tagName === 'BUTTON' ? 'button' : ''), type: (el.type || '').toLowerCase(), disabled: !!el.disabled
                })).slice(0,60);
                const links = Array.from(document.querySelectorAll('a[href]')).filter(visible).map(el => ({text:text(el),href:safeUrl(el.href)})).slice(0,60);
                const fields = Array.from(document.querySelectorAll('input,textarea,select')).filter(visible).map(el => ({
                  element:el.tagName.toLowerCase(), type:(el.type || '').toLowerCase(), name:clip(el.name || ''),
                  placeholder:clip(el.getAttribute('placeholder') || ''), aria_label:clip(el.getAttribute('aria-label') || ''),
                  labels:Array.from(el.labels || []).map(text).filter(Boolean), options:el.tagName === 'SELECT' ? Array.from(el.options).filter(o => !o.disabled).map(o => ({value:String(o.value).slice(0,120),label:clip(o.text)})).slice(0,40) : [],
                  required:!!el.required, disabled:!!el.disabled
                })).slice(0,30);
                const test_ids = Array.from(document.querySelectorAll('[data-testid]')).filter(visible).map(el => clip(el.getAttribute('data-testid'))).filter(Boolean).slice(0,60);
                const choiceElements = collectChoices();
                const choices = choiceElements.map(({el,clickTarget,...item}) => item);
                const projection = {url:safeUrl(location.href),title:clip(document.title),headings,labels,buttons,links,fields,test_ids,choices};
                return {...projection,body_text:redactText(document.body ? document.body.innerText : '').slice(0,4000),dom_fingerprint:fingerprint(projection),choiceElements};
              };
              if (action === 'inspect') {
                const current = snapshot();
                delete current.choiceElements;
                return {ok:true,snapshot:current};
              }
              if (action === 'choose') {
                const current = snapshot();
                if (current.dom_fingerprint !== expectedFingerprint) return {ok:false,needs_human:true,error:'stale_dom_fingerprint'};
                const matches = current.choiceElements.filter(item =>
                  item.kind === choice.choice_kind && item.index === choice.choice_index &&
                  item.label === choice.choice_candidate && item.context === choice.choice_context
                );
                if (matches.length !== 1) return {ok:false,needs_human:true,error:'choice_candidate_changed',matches:matches.length};
                const selected = matches[0], el = selected.el, clickTarget = selected.clickTarget || el, tag = el.tagName.toLowerCase(), type = (el.type || '').toLowerCase();
                if (/(pay|payment|purchase|checkout|delete|remove|submit|send|publish|transfer|withdraw|оплат|плат[её]ж|купить|удалить|отправить|опубликовать|перевод|вывести)/i.test(selected.label + ' ' + selected.context))
                  return {ok:false,needs_human:true,error:'sensitive_choice_blocked'};
                if (selected.kind === 'radio') {
                  if (type !== 'radio' && el.getAttribute('role') !== 'radio') return {ok:false,needs_human:true,error:'radio_type_changed'};
                  clickTarget.click();
                  return {ok:true,execution:'radio_choice_selected',choice:selected.label};
                }
                if (selected.kind === 'link') {
                  if (el.closest('form') || new URL(el.href,location.href).origin !== location.origin)
                    return {ok:false,needs_human:true,error:'unsafe_choice_link'};
                } else if (el.closest('form') || (tag === 'button' && (type === 'submit' || type === 'image'))) {
                  return {ok:false,needs_human:true,error:'form_submission_blocked'};
                }
                el.click();
                return {ok:true,execution:'visible_choice_dispatched',choice:selected.label};
              }
              if (action === 'wait_text') {
                const found = norm(document.body ? document.body.innerText : '').includes(value);
                return {ok:found,needs_human:!found,url:safeUrl(location.href),title:clip(document.title)};
              }
              const candidates = [];
              const add = el => { if (el && visible(el) && !candidates.includes(el)) candidates.push(el); };
              const kind = target.kind, wanted = norm(target.value), role = norm(target.role);
              if (!wanted) return {ok:false,needs_human:true,error:'empty_target'};
              if (kind === 'test_id') document.querySelectorAll('[data-testid]').forEach(el => { if (el.getAttribute('data-testid') === wanted) add(el); });
              else if (kind === 'placeholder') document.querySelectorAll('[placeholder]').forEach(el => { if (el.getAttribute('placeholder') === wanted) add(el); });
              else if (kind === 'label') document.querySelectorAll('label').forEach(el => {
                if (norm(el.innerText || el.textContent) === wanted) { add(el.control); if (el.htmlFor) add(document.getElementById(el.htmlFor)); }
              });
              else if (kind === 'text') document.querySelectorAll('button,a,[role=button],[role=link],label,[tabindex]').forEach(el => { if (norm(el.innerText || el.textContent) === wanted) add(el); });
              else if (kind === 'role') {
                const selector = role === 'button' ? 'button,input[type=button],[role=button]' :
                  role === 'link' ? 'a[href],[role=link]' :
                  role === 'textbox' ? 'input:not([type]),input[type=text],input[type=email],input[type=search],input[type=tel],input[type=url],textarea,[role=textbox]' :
                  role === 'checkbox' ? 'input[type=checkbox],[role=checkbox]' :
                  role === 'radio' ? 'input[type=radio],[role=radio]' :
                  role === 'combobox' ? 'select,[role=combobox]' :
                  role === 'option' ? 'option,[role=option]' :
                  role === 'tab' ? '[role=tab]' : '[role=menuitem]';
                document.querySelectorAll(selector).forEach(el => {
                  const name = norm(el.getAttribute('aria-label') || el.innerText || el.labels && Array.from(el.labels).map(x => x.innerText).join(' '));
                  if (name === wanted) add(el);
                });
              }
              if (candidates.length !== 1) return {ok:false,needs_human:true,error:'target_not_unique',matches:candidates.length};
              const el = candidates[0], tag = el.tagName.toLowerCase(), type = (el.type || '').toLowerCase();
              if (el.disabled || el.getAttribute('aria-disabled') === 'true') return {ok:false,needs_human:true,error:'target_disabled'};
              const label = norm(el.innerText || el.value || el.getAttribute('aria-label'));
              if (/(pay|payment|purchase|checkout|delete|remove|submit|send|publish|transfer|withdraw|оплат|плат[её]ж|купить|удалить|отправить|опубликовать|перевод|вывести)/i.test(label))
                return {ok:false,needs_human:true,error:'sensitive_control_blocked'};
              if (action === 'click') {
                if (el.closest('form') || (tag === 'button' && type === 'submit') || (tag === 'input' && ['submit','image'].includes(type)))
                  return {ok:false,needs_human:true,error:'form_submission_blocked'};
                if (tag === 'a' && new URL(el.href,location.href).origin !== location.origin)
                  return {ok:false,needs_human:true,error:'cross_origin_link_blocked'};
                if (!(tag === 'button' || tag === 'a' || ['button','link','menuitem','tab'].includes(el.getAttribute('role'))))
                  return {ok:false,needs_human:true,error:'not_interactive'};
                el.click();
                return {ok:true,execution:'click_dispatched',url:safeUrl(location.href)};
              }
              if (action === 'fill') {
                if (!(['input','textarea'].includes(tag)) || ['password','hidden','file','checkbox','radio','submit','button'].includes(type) || el.isContentEditable)
                  return {ok:false,needs_human:true,error:'field_type_blocked'};
                const setter = Object.getOwnPropertyDescriptor(tag === 'textarea' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,'value').set;
                setter.call(el,value); el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true}));
                return {ok:true,execution:'value_set',field_type:type || tag};
              }
              if (action === 'select') {
                if (tag !== 'select') return {ok:false,needs_human:true,error:'not_select'};
                const matches = Array.from(el.options).filter(o => !o.disabled && (norm(o.text) === value || o.value === value));
                if (matches.length !== 1) return {ok:false,needs_human:true,error:'option_not_unique'};
                el.value = matches[0].value; el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true}));
                return {ok:true,execution:'option_selected'};
              }
              if (action === 'check') {
                if (!(['checkbox','radio'].includes(type))) return {ok:false,needs_human:true,error:'not_checkable'};
                el.checked = checked; el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true}));
                return {ok:true,execution:'check_state_set',checked:el.checked};
              }
              return {ok:false,needs_human:true,error:'unsupported_action'};
            })()
        """.trimIndent()
    }

    private fun acknowledgeDeviceCommand(commandId: String, leaseToken: String, result: JSONObject) {
        io.execute {
            val ack = runCatching {
                require(commandId.isNotBlank() && leaseToken.length == 32)
                deviceApi("POST", "/api/tasks/$taskId/device/$deviceSessionId/commands/$commandId/ack",
                    JSONObject().put("lease_token", leaseToken).put("result", result))
            }
            handler.post {
                commandInFlight = false
                if (ack.isFailure) {
                    val reason = ack.exceptionOrNull()?.message ?: "unknown"
                    status.text = "COMMAND ACK FAILED · $reason"
                }
                if (controlOwner == "engine") handler.postDelayed(commandPoll, 350L)
            }
        }
    }

    private fun showTaskNotification(state: String) {
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) return
        val open = Intent(this, SamuraiEmbeddedBrowserActivity::class.java).apply {
            putExtra(EXTRA_TASK_ID, taskId)
            putExtra(EXTRA_URL, webView.url ?: address.text.toString())
            addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        }
        val pending = PendingIntent.getActivity(this, taskId.hashCode(), open,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val title = when (state) {
            "completed", "succeeded" -> "SAMURAI: задача завершена"
            "awaiting_approval", "needs_human" -> "SAMURAI: требуется твоё действие"
            else -> "SAMURAI: задача остановлена"
        }
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val notification = if (Build.VERSION.SDK_INT >= 26) {
            android.app.Notification.Builder(this, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.stat_notify_sync)
                .setContentTitle(title)
                .setContentText("Статус: $state · Нажми, чтобы открыть эту вкладку")
                .setContentIntent(pending).setAutoCancel(true).build()
        } else {
            @Suppress("DEPRECATION")
            android.app.Notification.Builder(this)
                .setSmallIcon(android.R.drawable.stat_notify_sync)
                .setContentTitle(title)
                .setContentText("Статус: $state")
                .setContentIntent(pending).setAutoCancel(true).build()
        }
        manager.notify(taskId.hashCode(), notification)
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            manager.createNotificationChannel(NotificationChannel(CHANNEL_ID, "SAMURAI задачи", NotificationManager.IMPORTANCE_DEFAULT))
        }
    }

    private fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()

    companion object {
        const val EXTRA_URL = "samurai.browser.url"
        const val EXTRA_TASK_ID = "samurai.browser.task_id"
        private const val PREFS = "samurai_embedded_browser"
        private const val KEY_URL = "last_url"
        private const val KEY_TASK_ID = "last_task_id"
        private const val KEY_DEVICE_SESSION = "device_session_id"
        private const val STATE_URL = "browser_url"
        private const val CHANNEL_ID = "samurai_task_updates"
        private const val WEBRTC_BLOCKER_SCRIPT = """
            (() => {
              const blocked = () => { throw new DOMException('WebRTC is disabled in SAMURAI task mode', 'NotAllowedError'); };
              for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport']) {
                try { Object.defineProperty(window, name, { value: undefined, writable: false, configurable: false }); } catch (_) {}
              }
              try {
                if (navigator.mediaDevices) {
                  Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => blocked(), writable: false });
                  Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', { value: async () => blocked(), writable: false });
                }
              } catch (_) {}
            })();
        """
    }
}
