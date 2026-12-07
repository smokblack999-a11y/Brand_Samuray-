package com.samuraios.app.monitor

import android.os.Bundle
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import org.json.JSONArray
import org.json.JSONObject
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
        val body = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(body, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        setContentView(ScrollView(this).apply { addView(root) })
        body.addView(TextView(this).apply { text = "Загрузка локальных записей…"; textSize = 14f })
        thread(name = "samurai-monitor-inbox") {
            val localEvents = if (title == null) emptyList() else runCatching {
                MonitorStore(applicationContext).use { it.recent(MonitorCrypto.encodeChatKey(title), 300) }
            }.getOrDefault(emptyList())
            val coreEvents = runCatching { CoreMonitorApi.events(applicationContext, 300) }.getOrNull()
            runOnUiThread {
                if (isFinishing) return@runOnUiThread
                body.removeAllViews()
                body.addView(TextView(this).apply { text = "Локальные уведомления: ${localEvents.size}"; textSize = 17f })
                if (localEvents.isEmpty()) body.addView(TextView(this).apply { text = "Нет сохранённых уведомлений." })
                localEvents.asReversed().forEach { event ->
                    val text = "[" + DateFormat.getDateTimeInstance().format(Date(event.timestampMs)) + "] " +
                        (event.sender ?: event.chatTitle) + "\n" + event.text
                    body.addView(TextView(this).apply { this.text = text; textSize = 14f; setPadding(0, 10, 0, 10) })
                }
                body.addView(TextView(this).apply { text = "MTProto / медиа"; textSize = 17f; setPadding(0, 18, 0, 6) })
                if (coreEvents == null) {
                    body.addView(TextView(this).apply { text = "Core недоступен. Проверь, что Core запущен в Termux на этом телефоне и API key сохранён." })
                } else if (coreEvents.length() == 0) {
                    body.addView(TextView(this).apply { text = "Пока нет новых сообщений из MTProto." })
                } else {
                    for (index in 0 until coreEvents.length()) {
                        val event = coreEvents.optJSONObject(index) ?: continue
                        addCoreEvent(body, event)
                    }
                }
            }
        }
    }

    private fun addCoreEvent(parent: LinearLayout, event: JSONObject) {
        val date = event.optString("date", "")
        val sender = event.optString("senderId", "unknown")
        val text = event.optString("text", "")
        val mediaAvailable = event.optBoolean("mediaAvailable", false)
        val label = "[" + date + "] sender " + sender + "\n" +
            (text.ifBlank { if (mediaAvailable) "Медиафайл без подписи" else "Пустое сообщение" })
        parent.addView(TextView(this).apply { this.text = label; textSize = 14f; setPadding(0, 10, 0, 4) })
        if (mediaAvailable) {
            parent.addView(Button(this).apply {
                this.text = "ОТКРЫТЬ МЕДИА"
                setOnClickListener {
                    val eventId = event.optString("eventId", "")
                    val mime = event.optString("mediaMimeType", "").takeIf { it.isNotBlank() }
                    val name = event.optString("mediaFileName", "telegram-media.bin")
                    thread(name = "samurai-monitor-media") {
                        val result = runCatching { CoreMonitorApi.openMedia(this@MonitorInboxActivity, eventId, mime, name) }
                        if (result.isFailure) runOnUiThread {
                            Toast.makeText(this@MonitorInboxActivity, result.exceptionOrNull()?.message ?: "Не удалось открыть медиа", Toast.LENGTH_LONG).show()
                        }
                    }
                }
            })
        }
    }
}
