package com.samuraios.app.monitor
import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.core.app.NotificationManagerCompat

class MonitorSetupActivity : ComponentActivity() {
    private lateinit var chatTitle: EditText
    private lateinit var status: TextView
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(32, 32, 32, 32) }
        root.addView(TextView(this).apply { text = "SAMURAI Telegram Monitor"; textSize = 22f })
        root.addView(TextView(this).apply { text = "Укажи точное название личного диалога из уведомлений Telegram. Сбор выключен, пока ты явно его не включишь."; textSize = 14f })
        chatTitle = EditText(this).apply { hint = "Имя контакта / название диалога"; setSingleLine(true); setText(MonitorConfig.selectedChatTitle(this@MonitorSetupActivity).orEmpty()) }
        root.addView(chatTitle, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        status = TextView(this).apply { textSize = 14f }; root.addView(status)
        root.addView(Button(this).apply { text = "ОТКРЫТЬ ДОСТУП К УВЕДОМЛЕНИЯМ"; setOnClickListener { startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) } })
        root.addView(Button(this).apply {
            text = "СОХРАНИТЬ И ВКЛЮЧИТЬ"
            setOnClickListener {
                val title = chatTitle.text.toString().trim()
                if (title.isBlank()) { Toast.makeText(this@MonitorSetupActivity, "Укажи название чата", Toast.LENGTH_SHORT).show(); return@setOnClickListener }
                MonitorConfig.configure(this@MonitorSetupActivity, true, title); updateStatus()
            }
        })
        root.addView(Button(this).apply {
            text = "ОТКРЫТЬ ЛОКАЛЬНЫЙ АРХИВ"
            setOnClickListener { startActivity(Intent(this@MonitorSetupActivity, MonitorInboxActivity::class.java)) }
        })
        root.addView(Button(this).apply {
            text = "ОСТАНОВИТЬ МОНИТОРИНГ"
            setOnClickListener { getSharedPreferences("samurai_telegram_monitor_v1", MODE_PRIVATE).edit().putBoolean("enabled", false).apply(); updateStatus() }
        })
        setContentView(root); updateStatus()
    }
    override fun onResume() { super.onResume(); updateStatus() }
    private fun updateStatus() {
        val enabled = MonitorConfig.isEnabled(this)
        val access = NotificationManagerCompat.getEnabledListenerPackages(this).contains(packageName)
        status.text = "Мониторинг: " + (if (enabled) "ВКЛЮЧЁН" else "ВЫКЛЮЧЕН") + "\nДоступ к уведомлениям: " + (if (access) "разрешён" else "не разрешён")
    }
}
