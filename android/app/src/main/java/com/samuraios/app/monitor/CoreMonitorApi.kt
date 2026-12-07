package com.samuraios.app.monitor

import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

object CoreMonitorApi {
    private const val BASE_URL = "http://localhost:8787"

    private fun connection(context: Context, path: String, method: String, body: String? = null): HttpURLConnection {
        val key = MonitorConfig.coreApiKey(context) ?: throw IllegalStateException("Сначала сохрани CORE_API_KEY из Termux")
        val url = URL(BASE_URL + path)
        require(url.host == "localhost") { "Monitor API is restricted to localhost" }
        return (url.openConnection() as HttpURLConnection).apply {
            connectTimeout = 4000
            readTimeout = 20000
            requestMethod = method
            setRequestProperty("X-API-Key", key)
            setRequestProperty("Accept", "application/json")
            if (body != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            }
        }
    }

    private fun request(context: Context, path: String, method: String = "GET", body: String? = null): String {
        val connection = connection(context, path, method, body)
        try {
            val code = connection.responseCode
            val stream = if (code in 200..299) connection.inputStream else connection.errorStream
            val response = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
            if (code !in 200..299) throw IllegalStateException("Core HTTP $code: $response")
            return response
        } finally {
            connection.disconnect()
        }
    }

    fun status(context: Context): JSONObject =
        JSONObject(request(context, "/api/telegram/monitor/status"))

    fun start(context: Context, chatId: String): JSONObject {
        require(chatId.matches(Regex("[0-9]{1,20}"))) { "Укажи числовой ID личного диалога" }
        return JSONObject(request(context, "/api/telegram/monitor/start", "POST", JSONObject().put("chatId", chatId).toString()))
    }

    fun stop(context: Context): JSONObject =
        JSONObject(request(context, "/api/telegram/monitor/stop", "POST", "{}"))

    fun events(context: Context, limit: Int = 300): JSONArray =
        JSONObject(request(context, "/api/telegram/monitor/events?limit=${limit.coerceIn(1, 500)}")).optJSONArray("events") ?: JSONArray()

    fun openMedia(context: Context, eventId: String, mimeType: String?, originalName: String?) {
        require(eventId.matches(Regex("[a-f0-9]{64}"))) { "Invalid event ID" }
        val connection = connection(context, "/api/telegram/monitor/media/$eventId", "GET")
        val bytes = try {
            val code = connection.responseCode
            if (code !in 200..299) throw IllegalStateException("Core media HTTP $code")
            connection.inputStream.use { it.readBytes() }
        } finally {
            connection.disconnect()
        }
        val directory = File(context.cacheDir, "telegram-monitor").apply { mkdirs() }
        val safeName = (originalName ?: "telegram-media.bin").replace(Regex("[^A-Za-z0-9._-]"), "_").take(80)
        val file = File(directory, eventId.take(12) + "_" + safeName)
        file.writeBytes(bytes)
        val uri = FileProvider.getUriForFile(context, context.packageName + ".fileprovider", file)
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, mimeType?.takeIf { it.contains("/") } ?: "*/*")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    }
}
