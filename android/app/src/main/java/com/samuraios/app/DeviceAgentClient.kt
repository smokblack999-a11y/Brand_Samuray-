package com.samuraios.app

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

class DeviceAgentClient(private val settings: DeviceAgentSettings) {
    private fun connection(path: String, method: String): HttpURLConnection {
        require(settings.baseUrl.startsWith("https://")) { "HTTPS is required for the device bridge" }
        val connection = URL(settings.baseUrl.trimEnd('/') + path).openConnection() as HttpURLConnection
        connection.requestMethod = method
        connection.instanceFollowRedirects = false
        connection.connectTimeout = 5000
        connection.readTimeout = 8000
        connection.useCaches = false
        connection.setRequestProperty("Accept", "application/json")
        connection.setRequestProperty("Authorization", "Bearer " + settings.token)
        connection.setRequestProperty("X-Samurai-Device-ID", settings.deviceId)
        connection.setRequestProperty("Cache-Control", "no-store")
        return connection
    }

    fun sendObservation(payload: JSONObject) {
        request("/api/device/agent/observations", "POST", payload.toString())
    }

    fun claimNextCommand(): JSONObject? {
        val id = URLEncoder.encode(settings.deviceId, "UTF-8")
        val response = request("/api/device/agent/commands/next?device_id=$id", "GET")
        return response.optJSONObject("command")
    }

    fun reportResult(commandId: String, outcome: String, detail: String) {
        val body = JSONObject().apply {
            put("device_id", settings.deviceId)
            put("outcome", outcome)
            put("detail", detail.take(500))
        }
        request("/api/device/agent/commands/" + URLEncoder.encode(commandId, "UTF-8") + "/result", "POST", body.toString())
    }

    private fun request(path: String, method: String, body: String? = null): JSONObject {
        val connection = connection(path, method)
        try {
            if (body != null) {
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            }
            val code = connection.responseCode
            val stream = if (code in 200..299) connection.inputStream else connection.errorStream
            val response = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
            if (code !in 200..299) throw IllegalStateException("Device bridge HTTP $code")
            return if (response.isBlank()) JSONObject() else JSONObject(response)
        } finally {
            connection.disconnect()
        }
    }
}
