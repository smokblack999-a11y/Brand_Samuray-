package com.samurai.launcher

import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.util.UUID

/**
 * Emits the Android Device Sense envelope consumed by the shared BRAIN
 * PerceptionObservation v1 adapter. This class performs no I/O.
 */
internal object DeviceSenseObservationBridge {
    private val sessionId: String = UUID.randomUUID().toString()
    private val emailPattern = Regex("""(?i)\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b""")
    private val longNumberPattern = Regex("""(?<!\d)\d{6,}(?!\d)""")
    private val speechCodePattern = Regex("""(?<!\d)\d{4,8}(?!\d)""")
    private val sensitiveSpeechPattern = Regex(
        """(?iu)(?<![\p{L}\p{N}_])(?:password|passcode|passwd|pin(?:\s*code)?|otp|one[- ]time(?: password| code)?|verification code|security code|cvv|cvc|card number|api key|access token|secret|парол\p{L}*|пин(?:[- ]?код)?|одноразов\p{L}*\s+код|код\s+подтвержден\p{L}*|код\s+из\s+смс|смс[- ]код|код\s+безопасност\p{L}*|номер\s+карт\p{L}*|секрет\p{L}*|токен\p{L}*)(?![\p{L}\p{N}_])"""
    )

    fun accessibility(
        appId: String,
        foregroundPackage: String,
        widthPx: Int,
        heightPx: Int,
        fingerprint: String,
        controls: List<DeviceControl>,
        truncated: Boolean,
        observedAt: Instant = Instant.now()
    ): String {
        require(appId.isNotBlank()) { "app_id_required" }
        require(foregroundPackage.isNotBlank()) { "foreground_package_required" }
        require(widthPx > 0 && heightPx > 0) { "screen_dimensions_invalid" }

        val controlArray = JSONArray()
        controls.forEachIndexed { index, control ->
            val bounds = parseBounds(control.bounds)
            controlArray.put(JSONObject()
                .put("id", "android-control-$index")
                .put("label", redact(control.label))
                .put("role", control.role.take(60))
                .put("bounds_px", JSONArray().put(bounds[0]).put(bounds[1]).put(bounds[2]).put(bounds[3]))
                .put("enabled", control.enabled)
                .put("clickable", control.clickable)
                .put("editable", false))
        }

        return base(
            source = "android_accessibility",
            appId = appId,
            foregroundPackage = foregroundPackage,
            widthPx = widthPx,
            heightPx = heightPx,
            fingerprint = fingerprint,
            observedAt = observedAt
        )
            .put("controls", controlArray)
            .put("quality", JSONObject()
                .put("truncated", truncated)
                .put("warnings", JSONArray().put("redaction_limited_to_emails_and_long_numeric_sequences")))
            .toString()
    }

    fun speech(
        appId: String,
        foregroundPackage: String,
        widthPx: Int,
        heightPx: Int,
        transcript: String,
        locale: String,
        confidence: Float? = null,
        observedAt: Instant = Instant.now()
    ): String {
        require(appId.isNotBlank()) { "app_id_required" }
        require(foregroundPackage.isNotBlank()) { "foreground_package_required" }
        require(widthPx > 0 && heightPx > 0) { "screen_dimensions_invalid" }
        require(transcript.isNotBlank()) { "speech_transcript_required" }
        require(locale.isNotBlank()) { "speech_locale_required" }

        val speech = JSONObject()
            .put("transcript", redactSpeech(transcript))
            .put("language", locale)
            .put("recognition_mode", "on_device")
        if (confidence != null && confidence.isFinite() && confidence in 0f..1f) {
            speech.put("confidence", confidence.toDouble().coerceIn(0.0, 1.0))
        }

        return base(
            source = "speech_recognition",
            appId = appId,
            foregroundPackage = foregroundPackage,
            widthPx = widthPx,
            heightPx = heightPx,
            fingerprint = null,
            observedAt = observedAt
        )
            .put("speech", speech)
            .put("quality", JSONObject()
                .put("truncated", false)
                .put("warnings", JSONArray()
                    .put("speech_credential_keywords_redact_entire_transcript")
                    .put("speech_numeric_codes_4_to_8_digits_redacted")
                    .put("speech_redaction_is_heuristic_not_a_complete_pii_detector")))
            .toString()
    }

    internal fun parseBounds(flattened: String): IntArray {
        val parts = flattened.trim().split(Regex("""[\s,]+"""))
        require(parts.size == 4) { "accessibility_bounds_invalid" }
        val values = parts.map { it.toIntOrNull() ?: throw IllegalArgumentException("accessibility_bounds_invalid") }
        val (left, top, right, bottom) = values
        require(right >= left && bottom >= top) { "accessibility_bounds_order_invalid" }
        return intArrayOf(left, top, right, bottom)
    }

    internal fun redact(value: String): String =
        value.replace(emailPattern, "[REDACTED]")
            .replace(longNumberPattern, "[REDACTED]")
            .take(500)

    internal fun redactSpeech(value: String): String {
        val bounded = value.take(500)
        if (sensitiveSpeechPattern.containsMatchIn(bounded)) {
            return "[REDACTED_SENSITIVE_SPEECH]"
        }
        return bounded
            .replace(emailPattern, "[REDACTED]")
            .replace(speechCodePattern, "[REDACTED]")
            .replace(longNumberPattern, "[REDACTED]")
    }

    private fun base(
        source: String,
        appId: String,
        foregroundPackage: String,
        widthPx: Int,
        heightPx: Int,
        fingerprint: String?,
        observedAt: Instant
    ): JSONObject {
        val device = JSONObject()
            .put("platform", "android")
            .put("app_id", appId)
            .put("foreground_package", foregroundPackage)
        val screen = JSONObject()
            .put("width_px", widthPx)
            .put("height_px", heightPx)
        if (!fingerprint.isNullOrBlank()) screen.put("fingerprint", fingerprint)

        return JSONObject()
            .put("schema_version", "1.0")
            .put("observation_id", UUID.randomUUID().toString())
            .put("session_id", sessionId)
            .put("source", source)
            .put("observed_at", observedAt.toString())
            .put("device", device)
            .put("screen", screen)
            .put("privacy", JSONObject()
                .put("local_only", true)
                .put("sensitive_content_redacted", true)
                .put("media_attached", false))
    }
}

/** Bounded, process-local handoff. No disk persistence, networking, or background capture. */
object DeviceSenseObservationFeed {
    private data class Entry(val json: String, val receivedAtNanos: Long)
    private const val MAX_ITEMS = 32
    private const val TTL_NANOS = 8_000_000_000L
    private val lock = Any()
    private val entries = ArrayList<Entry>()

    internal fun publish(json: String, nowNanos: Long = System.nanoTime()) {
        // Validate that the stored payload is JSON before accepting it.
        JSONObject(json)
        synchronized(lock) {
            prune(nowNanos)
            entries.add(Entry(json, nowNanos))
            while (entries.size > MAX_ITEMS) entries.removeAt(0)
        }
    }

    fun latestJson(nowNanos: Long = System.nanoTime()): String? = synchronized(lock) {
        prune(nowNanos)
        entries.lastOrNull()?.json
    }

    fun drainJson(nowNanos: Long = System.nanoTime()): List<String> = synchronized(lock) {
        prune(nowNanos)
        val result = entries.map { it.json }
        entries.clear()
        result
    }

    internal fun clearForTests() = synchronized(lock) { entries.clear() }

    private fun prune(nowNanos: Long) {
        entries.removeAll { nowNanos - it.receivedAtNanos > TTL_NANOS || nowNanos < it.receivedAtNanos }
    }
}
