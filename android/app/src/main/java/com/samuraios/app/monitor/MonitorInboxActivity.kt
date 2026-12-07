package com.samuraios.app.monitor

import android.os.Bundle
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import java.text.DateFormat
import java.util.Date
import kotlin.concurrent.thread

class MonitorInboxActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val title = MonitorConfig.selectedChatTitle(this)
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(24, 24, 24, 24) }
        root.addView(TextView(this).apply { text = "SAMURAI Monitor — архив"; textSize = 22f })
        root.addView(TextView(this).apply { text = title ?: "Чат не выбран"; textSize = 15f })
        val body = TextView(this).apply { textSize = 14f; setPadding(0, 20, 0, 0) }
        root.addView(body)
        setContentView(ScrollView(this).apply { addView(root) })
        if (title == null) {
            body.text = "Сначала выбери личный чат в настройках Monitor."
            return
        }
        body.text = "Загрузка локального архива…"
        thread(name = "samurai-monitor-inbox") {
            val events = runCatching {
                MonitorStore(applicationContext).use { it.recent(MonitorCrypto.encodeChatKey(title), 300) }
            }.getOrDefault(emptyList())
            val rendered = if (events.isEmpty()) "Пока нет сохранённых сообщений." else
                events.asReversed().joinToString("\n\n") { event ->
                    val time = DateFormat.getDateTimeInstance().format(Date(event.timestampMs))
                    "[$time] " + (event.sender ?: title) + "\n" + event.text
                }
            runOnUiThread { if (!isFinishing) body.text = rendered }
        }
    }
}
