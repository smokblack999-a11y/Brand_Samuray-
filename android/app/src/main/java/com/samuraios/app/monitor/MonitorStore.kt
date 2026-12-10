package com.samuraios.app.monitor
import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONObject

internal class MonitorStore(context: Context) : SQLiteOpenHelper(context.applicationContext, "samurai_telegram_monitor_v1.db", null, 1) {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE events (event_id TEXT PRIMARY KEY NOT NULL, chat_key TEXT NOT NULL, timestamp_ms INTEGER NOT NULL, encrypted_payload BLOB NOT NULL)")
        db.execSQL("CREATE INDEX idx_monitor_events_chat_time ON events(chat_key, timestamp_ms DESC)")
    }
    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) { /* Explicit non-destructive migrations only. */ }
    fun insert(event: MonitorEvent): Boolean {
        val json = JSONObject().apply {
            put("eventId", event.eventId); put("chatKey", event.chatKey); put("chatTitle", event.chatTitle)
            put("sender", event.sender ?: JSONObject.NULL); put("text", event.text)
            put("timestampMs", event.timestampMs); put("source", event.source)
        }
        val values = ContentValues().apply {
            put("event_id", event.eventId); put("chat_key", event.chatKey); put("timestamp_ms", event.timestampMs)
            put("encrypted_payload", MonitorCrypto.encrypt(json.toString().toByteArray(Charsets.UTF_8)))
        }
        return writableDatabase.insertWithOnConflict("events", null, values, SQLiteDatabase.CONFLICT_IGNORE) != -1L
    }
    fun recent(chatKey: String, limit: Int = 100): List<MonitorEvent> {
        val result = mutableListOf<MonitorEvent>()
        readableDatabase.query("events", arrayOf("encrypted_payload"), "chat_key = ?", arrayOf(chatKey), null, null, "timestamp_ms DESC", limit.coerceIn(1, 500).toString()).use { cursor ->
            while (cursor.moveToNext()) {
                val json = JSONObject(String(MonitorCrypto.decrypt(cursor.getBlob(0)), Charsets.UTF_8))
                result += MonitorEvent(json.getString("eventId"), json.getString("chatKey"), json.getString("chatTitle"),
                    if (json.isNull("sender")) null else json.getString("sender"), json.getString("text"),
                    json.getLong("timestampMs"), json.getString("source"))
            }
        }
        return result
    }
}
