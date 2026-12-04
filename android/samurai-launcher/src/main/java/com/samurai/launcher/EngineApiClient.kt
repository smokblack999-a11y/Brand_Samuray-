package com.samurai.launcher

import org.json.JSONObject
import java.net.URI
import java.net.URL
import javax.net.ssl.HttpsURLConnection

data class EngineHealth(
    val version: String,
    val plannerConfigured: Boolean,
    val browser: String,
    val maxActions: Int
)

object EngineApiClient {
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

    fun verify(endpointRaw: String, token: String): EngineHealth {
        val endpoint = validateEndpoint(endpointRaw)
        val health = JSONObject(request("$endpoint/api/health", null))
        require(health.optBoolean("ok", false)) { "Engine health check вернул ok=false" }
        // Authenticated route confirms the supplied token, not just network reachability.
        request("$endpoint/api/directions", token)
        return EngineHealth(
            version = health.optString("version", "unknown"),
            plannerConfigured = health.optBoolean("planner_configured", false),
            browser = health.optString("browser", "unknown"),
            maxActions = health.optInt("max_actions", 0)
        )
    }

    private fun request(url: String, token: String?): String {
        val connection = URL(url).openConnection() as HttpsURLConnection
        try {
            connection.requestMethod = "GET"
            connection.connectTimeout = 8_000
            connection.readTimeout = 8_000
            connection.instanceFollowRedirects = false
            connection.setRequestProperty("Accept", "application/json")
            connection.setRequestProperty("Cache-Control", "no-store")
            if (!token.isNullOrBlank()) connection.setRequestProperty("Authorization", "Bearer $token")
            val code = connection.responseCode
            val stream = if (code in 200..299) connection.inputStream else connection.errorStream
            val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            if (code !in 200..299) {
                val detail = runCatching { JSONObject(body).optString("detail") }.getOrNull().orEmpty()
                throw IllegalStateException(if (detail.isNotBlank()) "HTTP $code: $detail" else "HTTP $code")
            }
            return body
        } finally {
            connection.disconnect()
        }
    }
}
