package com.samurai.launcher

import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.URI
import java.net.URL
import javax.net.ssl.HttpsURLConnection

data class X10EngineHealth(
    val engine: String,
    val runtime: String,
    val autonomy: String,
    val planner: String,
    val tools: List<String>,
    val storagePersistent: Boolean,
    val storageMultiProcessSafe: Boolean
)

data class X10EngineTask(
    val id: String,
    val goal: String,
    val state: String,
    val planner: String,
    val resultCode: String
)

object X10EngineApiClient {
    internal const val MAX_RESPONSE_BYTES = 1_048_576

    fun validateEndpoint(raw: String): String {
        val value = raw.trim().trimEnd('/')
        val uri = URI(value)
        require(uri.scheme.equals("https", ignoreCase = true)) { "Для SAMURAI Core требуется HTTPS" }
        require(!uri.host.isNullOrBlank()) { "Укажи корректный HTTPS-адрес" }
        require(uri.userInfo == null && uri.query == null && uri.fragment == null) {
            "Адрес не должен содержать логин, пароль, query или fragment"
        }
        require(uri.path.isNullOrEmpty() || uri.path == "/") {
            "Укажи базовый адрес Core без пути API"
        }
        return value
    }

    internal fun validateTaskId(value: String): String {
        require(value.matches(Regex("[A-Fa-f0-9-]{36}"))) { "Некорректный ID задачи" }
        return value
    }

    internal fun parseHealth(raw: String): X10EngineHealth {
        val json = JSONObject(raw)
        require(json.optBoolean("ok", false)) { "X10 Engine health вернул ok=false" }
        val storage = json.optJSONObject("storage") ?: JSONObject()
        val toolsJson = json.optJSONArray("tools") ?: JSONArray()
        val tools = (0 until toolsJson.length()).map { toolsJson.optString(it) }
        return X10EngineHealth(
            engine = json.optString("engine", "unknown"),
            runtime = json.optString("runtime", "unknown"),
            autonomy = json.optString("autonomy", "UNKNOWN"),
            planner = json.optString("planner", "UNKNOWN"),
            tools = tools,
            storagePersistent = storage.optBoolean("persistent", false),
            storageMultiProcessSafe = storage.optBoolean("multiProcessSafe", false)
        )
    }

    internal fun parseTask(json: JSONObject): X10EngineTask {
        val result = json.optJSONObject("result") ?: JSONObject()
        return X10EngineTask(
            id = json.optString("id"),
            goal = json.optString("goal"),
            state = json.optString("state", "UNKNOWN"),
            planner = json.optString("planner", "—"),
            resultCode = result.optString("code", "")
        )
    }

    fun verify(endpoint: String, apiKey: String): X10EngineHealth =
        parseHealth(request(endpoint, "/api/x10/engine/health", apiKey))

    fun listTasks(endpoint: String, apiKey: String): List<X10EngineTask> {
        val response = JSONObject(request(endpoint, "/api/x10/tasks?limit=50", apiKey))
        val tasks = response.optJSONArray("tasks") ?: JSONArray()
        return (0 until tasks.length()).map { parseTask(tasks.getJSONObject(it)) }
    }

    fun createTask(endpoint: String, apiKey: String, goal: String): X10EngineTask {
        require(goal.trim().isNotEmpty() && goal.trim().length <= 2000) {
            "Цель задачи должна содержать 1–2000 символов"
        }
        val body = JSONObject().put("goal", goal.trim()).toString()
        val response = JSONObject(request(endpoint, "/api/x10/tasks", apiKey, "POST", body))
        val task = response.optJSONObject("task") ?: error("Core не вернул созданную задачу")
        return parseTask(task)
    }

    fun runTask(endpoint: String, apiKey: String, taskId: String): X10EngineTask {
        val id = validateTaskId(taskId)
        val response = JSONObject(request(endpoint, "/api/x10/tasks/$id/run", apiKey, "POST", "{}"))
        val task = response.optJSONObject("task") ?: error("Core не вернул результат задачи")
        return parseTask(task)
    }

    private fun request(
        endpointRaw: String,
        path: String,
        apiKey: String,
        method: String = "GET",
        body: String? = null
    ): String {
        require(apiKey.isNotBlank()) { "CORE_API_KEY обязателен" }
        val endpoint = validateEndpoint(endpointRaw)
        val connection = URL(endpoint + path).openConnection() as HttpsURLConnection
        try {
            connection.requestMethod = method
            connection.connectTimeout = 8_000
            connection.readTimeout = 12_000
            connection.instanceFollowRedirects = false
            connection.setRequestProperty("Accept", "application/json")
            connection.setRequestProperty("Cache-Control", "no-store")
            connection.setRequestProperty("X-API-Key", apiKey)
            if (body != null) {
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            }
            val code = connection.responseCode
            val stream = if (code in 200..299) connection.inputStream else connection.errorStream
            val response = readBoundedResponse(stream)
            if (code !in 200..299) {
                val message = runCatching {
                    val error = JSONObject(response).optJSONObject("error")
                    error?.optString("message")?.takeIf { it.isNotBlank() }
                }.getOrNull()
                throw IOException(if (message != null) "HTTP $code: $message" else "HTTP $code")
            }
            return response
        } finally {
            connection.disconnect()
        }
    }

    internal fun readBoundedResponse(input: InputStream?, maxBytes: Int = MAX_RESPONSE_BYTES): String {
        if (input == null) return ""
        require(maxBytes > 0) { "Response limit must be positive" }
        val output = ByteArrayOutputStream(minOf(maxBytes, 8_192))
        val buffer = ByteArray(8_192)
        input.use { stream ->
            while (true) {
                val count = stream.read(buffer)
                if (count < 0) break
                if (count == 0) continue
                if (output.size() + count > maxBytes) {
                    throw IOException("X10 Engine response exceeds the $maxBytes-byte limit")
                }
                output.write(buffer, 0, count)
            }
        }
        return output.toByteArray().toString(Charsets.UTF_8)
    }
}
