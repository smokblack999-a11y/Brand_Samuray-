package com.samuraios.app.monitor
import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.text.InputType
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.core.app.NotificationManagerCompat
import kotlin.concurrent.thread

class MonitorSetupActivity : ComponentActivity() {
    private lateinit var chatTitle: EditText
    private lateinit var chatIdInput: EditText
    private lateinit var apiKeyInput: EditText
    private lateinit var status: TextView
    private lateinit var coreStatus: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(32, 32, 32, 32) }
        root.addView(TextView(this).apply { text = "SAMURAI Telegram Monitor"; textSize = 22f })
        root.addView(TextView(this).apply { text = "Локальный сбор уведомлений одного личного чата. Для полной синхронизации запусти Core в Termux на этом же телефоне."; textSize = 14f })
        chatTitle = EditText(this).apply { hint = "Имя контакта из Telegram-уведомлений"; setSingleLine(true); setText(MonitorConfig.selectedChatTitle(this@MonitorSetupActivity).orEmpty()) }
        root.addView(chatTitle, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        status = TextView(this).apply { textSize = 14f }; root.addView(status)
        root.addView(Button(this).apply { text = "ОТКРЫТЬ ДОСТУП К УВЕДОМЛЕНИЯМ"; setOnClickListener { this@MonitorSetupActivity.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) } })
        root.addView(Button(this).apply {
            text = "СОХРАНИТЬ И ВКЛЮЧИТЬ ЛОКАЛЬНЫЙ СБОР"
            setOnClickListener {
                val title = chatTitle.text.toString().trim()
                if (title.isBlank()) { Toast.makeText(this@MonitorSetupActivity, "Укажи название чата", Toast.LENGTH_SHORT).show(); return@setOnClickListener }
                MonitorConfig.configure(this@MonitorSetupActivity, true, title); updateStatus()
            }
        })
        root.addView(TextView(this).apply { text = "MTProto bridge — существующая авторизованная сессия Core"; textSize = 17f; setPadding(0, 22, 0, 6) })
        apiKeyInput = EditText(this).apply { hint = "CORE_API_KEY из core/.env"; inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD; setSingleLine(true) }
        root.addView(apiKeyInput, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        root.addView(Button(this).apply {
            text = "СОХРАНИТЬ CORE API KEY"
            setOnClickListener {
                val key = apiKeyInput.text.toString().trim()
                if (key.isBlank()) { Toast.makeText(this@MonitorSetupActivity, "Вставь CORE_API_KEY", Toast.LENGTH_SHORT).show(); return@setOnClickListener }
                MonitorConfig.saveCoreApiKey(this@MonitorSetupActivity, key)
                apiKeyInput.text.clear()
                Toast.makeText(this@MonitorSetupActivity, "Ключ сохранён в зашифрованных настройках", Toast.LENGTH_SHORT).show()
            }
        })
        chatIdInput = EditText(this).apply { hint = "Числовой Telegram Chat ID"; inputType = InputType.TYPE_CLASS_NUMBER; setSingleLine(true) }
        root.addView(chatIdInput, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        root.addView(Button(this).apply {
            text = "ПРОВЕРИТЬ ЛОКАЛЬНЫЙ CORE"
            setOnClickListener { runCoreAction { CoreMonitorApi.status(this@MonitorSetupActivity).toString(2) } }
        })
        root.addView(Button(this).apply {
            text = "ЗАПУСТИТЬ MTProto МОНИТОРИНГ"
            setOnClickListener {
                val chatId = chatIdInput.text.toString().trim()
                runCoreAction { CoreMonitorApi.start(this@MonitorSetupActivity, chatId).toString(2) }
            }
        })
        root.addView(Button(this).apply {
            text = "ОСТАНОВИТЬ MTProto МОНИТОРИНГ"
            setOnClickListener { runCoreAction { CoreMonitorApi.stop(this@MonitorSetupActivity).toString(2) } }
        })
        coreStatus = TextView(this).apply { textSize = 13f; setPadding(0, 8, 0, 8) }
        root.addView(coreStatus)
        root.addView(Button(this).apply {
            text = "ОТКРЫТЬ ЛОКАЛЬНЫЙ АРХИВ"
            setOnClickListener { this@MonitorSetupActivity.startActivity(Intent(this@MonitorSetupActivity, MonitorInboxActivity::class.java)) }
        })
        root.addView(Button(this).apply {
            text = "ОСТАНОВИТЬ ЛОКАЛЬНЫЙ СБОР"
            setOnClickListener {
                getSharedPreferences("samurai_telegram_monitor_v1", MODE_PRIVATE).edit().putBoolean("enabled", false).apply()
                updateStatus()
            }
        })
        setContentView(root)
        updateStatus()
    }

    override fun onResume() { super.onResume(); updateStatus() }

    private fun runCoreAction(action: () -> String) {
        coreStatus.text = "Core: проверка…"
        thread(name = "samurai-monitor-core-api") {
            val result = runCatching(action).fold(
                onSuccess = { "Core: OK\n$it" },
                onFailure = { "Core: BLOCKED\n" + (it.message ?: "unknown error") }
            )
            runOnUiThread { if (!isFinishing) coreStatus.text = result }
        }
    }

    private fun updateStatus() {
        val enabled = MonitorConfig.isEnabled(this)
        val access = NotificationManagerCompat.getEnabledListenerPackages(this).contains(packageName)
        status.text = "Локальный сбор: " + (if (enabled) "ВКЛЮЧЁН" else "ВЫКЛЮЧЕН") +
            "\nДоступ к уведомлениям: " + (if (access) "разрешён" else "не разрешён")
    }
}
