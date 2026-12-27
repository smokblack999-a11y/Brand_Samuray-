package com.samuraios.app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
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
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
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
    private lateinit var webView: WebView
    private lateinit var address: TextView
    private lateinit var status: TextView
    private val io = Executors.newSingleThreadExecutor()
    private val handler = Handler(Looper.getMainLooper())
    private var taskId: String = ""
    private var lastNotifiedStatus: String = ""
    private var polling = false
    private var deviceSessionId: String = ""
    private var controlOwner: String = "manual"
    private lateinit var controlButton: Button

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
        address = TextView(this).apply {
            text = savedInstanceState?.getString(STATE_URL)
                ?: intent.getStringExtra(EXTRA_URL)
                ?: getSharedPreferences(PREFS, MODE_PRIVATE).getString(KEY_URL, "https://")
            setTextColor(0xFFEAF2FF.toInt())
            textSize = 11f
            setPadding(0, dp(4), 0, dp(8))
        }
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
        top.addView(address)
        top.addView(controls)
        root.addView(top)

        webView = WebView(this).apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.javaScriptCanOpenWindowsAutomatically = false
            settings.setSupportMultipleWindows(false)
            webChromeClient = WebChromeClient()
            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView?, url: String?) {
                    if (!url.isNullOrBlank()) {
                        address.text = url
                        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_URL, url).apply()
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
        if (savedInstanceState != null) {
            val restored = webView.restoreState(savedInstanceState)
            if (restored == null && !initialUrl.isNullOrBlank()) webView.loadUrl(initialUrl)
        } else if (!initialUrl.isNullOrBlank() && initialUrl != "https://") {
            val parsed = android.net.Uri.parse(initialUrl)
            if (parsed.scheme == "https" || parsed.scheme == "http") webView.loadUrl(initialUrl)
            else Toast.makeText(this, "Разрешены только HTTP/HTTPS адреса", Toast.LENGTH_LONG).show()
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
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putString(STATE_URL, webView.url ?: address.text.toString())
        webView.saveState(outState)
        super.onSaveInstanceState(outState)
    }

    override fun onPause() {
        webView.onPause()
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        webView.onResume()
    }

    override fun onDestroy() {
        handler.removeCallbacks(statusPoll)
        webView.stopLoading()
        webView.destroy()
        io.shutdownNow()
        super.onDestroy()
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
        controlButton.isEnabled = false
        io.execute {
            val result = runCatching {
                deviceApi("POST", "/api/tasks/$taskId/device/$deviceSessionId/control/$owner")
            }
            handler.post {
                controlButton.isEnabled = true
                result.onSuccess {
                    controlOwner = it.optString("owner", owner)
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
                    val taskState = JSONObject(connection.inputStream.bufferedReader().use { it.readText() }).optString("status").lowercase()
                    runCatching { deviceApi("POST", "/api/tasks/$taskId/device/$deviceSessionId/heartbeat") }
                    taskState
                } finally { connection.disconnect() }
            }
            handler.post {
                polling = false
                result.getOrNull()?.let { state ->
                    status.text = "TASK $taskId · $state"
                    val terminal = state in setOf("completed", "succeeded", "failed", "cancelled", "stopped", "awaiting_approval", "needs_human")
                    if (terminal && state != lastNotifiedStatus) {
                        lastNotifiedStatus = state
                        showTaskNotification(state)
                    }
                }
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
    }
}
