package com.samurai.launcher

import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.URL
import javax.net.ssl.HttpsURLConnection

/**
 * Explicit, bounded upload of an Android browser accessibility snapshot.
 * Redirects are disabled so X-API-Key is never forwarded to another host.
 */
object X10AndroidSnapshotClient {
    private const val MAX_REQUEST_BYTES = 240 * 1024
    private const val MAX_RESPONSE_BYTES = 1024 * 1024

    fun upload(connection: X10CoreConnection, snapshot: JSONObject): JSONObject {
        val endpoint = X10EngineApiClient.validateEndpoint(connection.endpoint)
        require(connection.apiKey.isNotBlank()) { "CORE API KEY REQUIRED" }
        val body = snapshot.toString().toByteArray(Charsets.UTF_8)
        require(body.isNotEmpty() && body.size <= MAX_REQUEST_BYTES) {
            "SNAPSHOT EXCEEDS 240 KB TRANSPORT LIMIT"
        }

        val request = URL(endpoint + "/api/gui/intelligence/android-snapshot")
            .openConnection() as HttpsURLConnection
        try {
            request.requestMethod = "POST"
            request.connectTimeout = 8_000
            request.readTimeout = 12_000
            request.instanceFollowRedirects = false
            request.doOutput = true
            request.setRequestProperty("Accept", "application/json")
            request.setRequestProperty("Content-Type", "application/json; charset=utf-8")
            request.setRequestProperty("Cache-Control", "no-store")
            request.setRequestProperty("X-API-Key", connection.apiKey)
            request.setFixedLengthStreamingMode(body.size)
            request.outputStream.use { it.write(body) }

            val code = request.responseCode
            if (code !in 200..299) {
                throw IOException("CORE SNAPSHOT UPLOAD FAILED · HTTP $code")
            }
            val stream = request.inputStream
            val output = ByteArrayOutputStream(minOf(MAX_RESPONSE_BYTES, 8192))
            val buffer = ByteArray(8192)
            stream.use { input ->
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    if (count == 0) continue
                    if (output.size() + count > MAX_RESPONSE_BYTES) {
                        throw IOException("CORE RESPONSE EXCEEDS SIZE LIMIT")
                    }
                    output.write(buffer, 0, count)
                }
            }
            val response = JSONObject(output.toByteArray().toString(Charsets.UTF_8))
            if (!response.optBoolean("ok", false) || response.optJSONObject("snapshot") == null) {
                throw IOException("CORE DID NOT ACCEPT THE SNAPSHOT")
            }
            return response
        } finally {
            request.disconnect()
        }
    }
}
