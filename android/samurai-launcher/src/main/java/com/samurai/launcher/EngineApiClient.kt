package com.samurai.launcher

import org.json.JSONObject
import org.json.JSONArray
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.URI
import java.net.URL
import javax.net.ssl.HttpsURLConnection

data class EngineTaskSummary(val id: String, val name: String, val status: String, val currentStep: Int)

data class EngineHealth(
    val version: String,
    val plannerConfigured: Boolean,
    val browser: String,
    val maxActions: Int,
    val browserReady: Boolean?,
    val browserVersion: String
)

internal fun canEnableLiveMode(plannerConfigured: Boolean, browserReady: Boolean?): Boolean =
    plannerConfigured && browserReady == true

internal data class EngineRuntimeStatus(val browserReady: Boolean?, val browserVersion: String)

internal fun parseEngineRuntimeStatus(available: Boolean?, version: String?): EngineRuntimeStatus {
    if (available == null) return EngineRuntimeStatus(null, "NOT CHECKED")
    return EngineRuntimeStatus(
        browserReady = available,
        browserVersion = if (available) version?.takeIf { it.isNotBlank() } ?: "UNKNOWN" else "UNAVAILABLE"
    )
}

object EngineApiClient {
    internal const val MAX_RESPONSE_BYTES = 1_048_576

    fun validateEndpoint(raw: String): String {
        val endpoint = raw.trim().trimEnd('/')
        val uri = URI(endpoint)
        require(uri.scheme.equals("https", ignoreCase = true)) { "Для подключения требуется HTTPS" }
        require(!uri.host.isNullOrBlank()) { "Укажи корректный HTTPS-адрес сервера" }
        require(uri.userInfo == null && uri.query == null && uri.fragment == null) {
            "Адрес не должен содержать логин, пароль, query или fragment"
        }
        require(uri.path.isNullOrEmpty() || uri.path == "/") {
            "Укажи базовый адрес сервера без пути API"
        }
        return endpoint
    }

    internal fun validateTaskStartUrl(raw: String): String {
        val value = raw.trim()
        val uri = URI(value)
        require(uri.scheme.equals("https", ignoreCase = true)) { "Для стартового сайта требуется HTTPS" }
        require(!uri.host.isNullOrBlank() && uri.userInfo == null) {
            "Стартовый URL должен содержать публичный адрес без логина и пароля"
        }
        require(uri.fragment == null) { "Убери fragment из стартового URL" }
        return value
    }

    fun verify(endpointRaw: String, token: String): EngineHealth {
        val endpoint = validateEndpoint(endpointRaw)
        val health = JSONObject(request("$endpoint/api/health", null))
        require(health.optBoolean("ok", false)) { "Engine health check вернул ok=false" }
        // Authenticated route confirms the supplied token, not just network reachability.
        request("$endpoint/api/directions", token)
        val diagnostics = runCatching {
            JSONObject(request("$endpoint/api/diagnostics", token))
        }.getOrNull()
        val browserDiagnostics = diagnostics?.optJSONObject("browser")
        val runtime = parseEngineRuntimeStatus(
            available = browserDiagnostics?.takeIf { it.has("available") }?.optBoolean("available"),
            version = browserDiagnostics?.optString("version")
        )
        return EngineHealth(
            version = health.optString("version", "unknown"),
            plannerConfigured = health.optBoolean("planner_configured", false),
            browser = health.optString("browser", "unknown"),
            maxActions = health.optInt("max_actions", 0),
            browserReady = runtime.browserReady,
            browserVersion = runtime.browserVersion
        )
    }

    fun listTasks(endpointRaw: String, token: String): List<EngineTaskSummary> {
        val endpoint = validateEndpoint(endpointRaw)
        val array = JSONArray(request("$endpoint/api/tasks", token))
        return (0 until array.length()).map { index ->
            val item = array.getJSONObject(index)
            EngineTaskSummary(
                id = item.optString("id"),
                name = item.optString("name", "Untitled task"),
                status = item.optString("status", "unknown"),
                currentStep = item.optInt("current_step", 0)
            )
        }
    }

    internal fun validateTaskId(taskId: String): String {
        require(taskId.matches(Regex("[A-Za-z0-9_-]{1,64}"))) { "Некорректный ID задачи" }
        return taskId
    }

    fun getTaskDetail(endpointRaw: String, token: String, taskId: String): JSONObject {
        val endpoint = validateEndpoint(endpointRaw)
        val id = validateTaskId(taskId)
        return JSONObject(request("$endpoint/api/tasks/$id", token))
    }

    fun getTaskEvents(endpointRaw: String, token: String, taskId: String): JSONArray {
        val endpoint = validateEndpoint(endpointRaw)
        val id = validateTaskId(taskId)
        return JSONArray(request("$endpoint/api/tasks/$id/events", token))
    }

    fun createPlan(endpointRaw: String, token: String, taskId: String): JSONObject {
        val endpoint = validateEndpoint(endpointRaw)
        val id = validateTaskId(taskId)
        return JSONObject(request("$endpoint/api/tasks/$id/plan", token, "POST"))
    }

    internal fun validateExecutionConsent(runMode: String, allowPageContextToLlm: Boolean) {
        require(runMode == "dry_run" || runMode == "confirm_critical") {
            "Launcher permits only dry_run or confirm_critical execution"
        }
        require(runMode != "confirm_critical" || allowPageContextToLlm) {
            "Для контролируемого запуска требуется отдельное согласие на передачу контекста страницы AI-модели"
        }
        require(runMode != "dry_run" || !allowPageContextToLlm) {
            "Для dry_run передача контекста страницы не требуется"
        }
    }

    fun runLive(endpointRaw: String, token: String, taskId: String): JSONObject {
        val endpoint = validateEndpoint(endpointRaw)
        val id = validateTaskId(taskId)
        val task = getTaskDetail(endpoint, token, id)
        require(task.optString("run_mode") == "confirm_critical") {
            "Реальный запуск разрешён только в режиме confirm_critical"
        }
        require(task.optBoolean("allow_page_context_to_llm", false)) {
            "Нет согласия на передачу контекста страницы AI-модели"
        }
        require(task.optJSONObject("plan") != null && task.optString("status") == "planned") {
            "Сначала сформируй и проверь план"
        }
        return JSONObject(request("$endpoint/api/tasks/$id/run", token, "POST"))
    }

    fun approveTask(endpointRaw: String, token: String, taskId: String, approved: Boolean): JSONObject {
        val endpoint = validateEndpoint(endpointRaw)
        val id = validateTaskId(taskId)
        return JSONObject(request("$endpoint/api/tasks/$id/approve?approved=$approved", token, "POST"))
    }

    fun stopTask(endpointRaw: String, token: String, taskId: String): JSONObject {
        val endpoint = validateEndpoint(endpointRaw)
        val id = validateTaskId(taskId)
        return JSONObject(request("$endpoint/api/tasks/$id/stop", token, "POST"))
    }

    fun runDryRun(endpointRaw: String, token: String, taskId: String): JSONObject {
        val endpoint = validateEndpoint(endpointRaw)
        val id = validateTaskId(taskId)
        val task = getTaskDetail(endpoint, token, id)
        require(task.optString("run_mode") == "dry_run") {
            "Launcher permits only dry_run tasks; live execution is blocked"
        }
        require(task.optJSONObject("plan") != null && task.optString("status") == "planned") {
            "Сначала сформируй план и проверь его"
        }
        return JSONObject(request("$endpoint/api/tasks/$id/run", token, "POST"))
    }

    fun createDraftTask(
        endpointRaw: String,
        token: String,
        name: String,
        goal: String,
        startUrl: String,
        successUrlMarker: String,
        alternateTextMarker: String,
        runMode: String = "dry_run",
        allowPageContextToLlm: Boolean = false
    ): EngineTaskSummary {
        val endpoint = validateEndpoint(endpointRaw)
        require(name.isNotBlank() && name.length <= 120) { "Название задачи: 1–120 символов" }
        require(goal.trim().length in 10..5000) { "Описание задачи: 10–5000 символов" }
        require(startUrl.trim().length in 8..2048) { "Укажи полный стартовый URL" }
        val safeStartUrl = validateTaskStartUrl(startUrl)
        require(successUrlMarker.isNotBlank() && successUrlMarker.length <= 300) { "Укажи критерий успешного URL" }
        require(alternateTextMarker.isNotBlank() && alternateTextMarker.length <= 300) { "Укажи альтернативный текстовый критерий" }
        validateExecutionConsent(runMode, allowPageContextToLlm)

        val payload = JSONObject()
            .put("name", name.trim())
            .put("direction", "website_automation")
            .put("goal", goal.trim())
            .put("start_url", safeStartUrl)
            .put("reference_urls", JSONArray())
            .put("allowed_domains", JSONArray())
            .put("outcome_a", JSONObject()
                .put("kind", "url_contains")
                .put("value", successUrlMarker.trim())
                .put("description", "Success URL marker"))
            .put("outcome_b", JSONObject()
                .put("kind", "text_contains")
                .put("value", alternateTextMarker.trim())
                .put("description", "Alternate outcome marker"))
            .put("run_mode", runMode)
            .put("preauthorize_account_creation", false)
            .put("max_actions", 10)
            .put("store_screenshots", false)
            .put("allow_page_context_to_llm", allowPageContextToLlm)

        val created = JSONObject(request("$endpoint/api/tasks", token, "POST", payload.toString()))
        return EngineTaskSummary(
            id = created.optString("id"),
            name = created.optString("name", name.trim()),
            status = created.optString("status", "draft"),
            currentStep = created.optInt("current_step", 0)
        )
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
                    throw IOException("Engine API response exceeds the $maxBytes-byte limit")
                }
                output.write(buffer, 0, count)
            }
        }
        return output.toByteArray().toString(Charsets.UTF_8)
    }

    private fun request(url: String, token: String?, method: String = "GET", body: String? = null): String {
        val connection = URL(url).openConnection() as HttpsURLConnection
        try {
            connection.requestMethod = method
            connection.connectTimeout = 8_000
            connection.readTimeout = 8_000
            connection.instanceFollowRedirects = false
            connection.setRequestProperty("Accept", "application/json")
            connection.setRequestProperty("Cache-Control", "no-store")
            if (!token.isNullOrBlank()) connection.setRequestProperty("Authorization", "Bearer $token")
            if (body != null) {
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            }
            val code = connection.responseCode
            val stream = if (code in 200..299) connection.inputStream else connection.errorStream
            val responseBody = readBoundedResponse(stream)
            if (code !in 200..299) {
                val detail = runCatching { JSONObject(responseBody).optString("detail") }.getOrNull().orEmpty()
                throw IllegalStateException(if (detail.isNotBlank()) "HTTP $code: $detail" else "HTTP $code")
            }
            return responseBody
        } finally {
            connection.disconnect()
        }
    }
}
