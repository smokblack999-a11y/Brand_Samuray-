package com.samuraios.app

import org.json.JSONArray
import org.json.JSONObject

enum class DeviceObservationSource(val wireValue: String) {
    ANDROID_ACCESSIBILITY("android_accessibility"),
    CAMERA_OBJECT_DETECTION("camera_object_detection"),
    LOCAL_OCR("local_ocr"),
    SPEECH_RECOGNITION("speech_recognition")
}

enum class CoordinateSpace(val wireValue: String) {
    SCREEN_PIXELS("screen_pixels"),
    CAMERA_IMAGE_PIXELS("camera_image_pixels"),
    PREVIEW_PIXELS("preview_pixels")
}

data class DeviceSenseControl(
    val id: String,
    val label: String,
    val role: String,
    val boundsPx: List<Int>,
    val enabled: Boolean,
    val clickable: Boolean,
    val editable: Boolean = false
)

data class DeviceSenseTextBlock(
    val text: String,
    val language: String?,
    val confidence: Float?,
    val bounds: List<Int>?,
    val coordinateSpace: CoordinateSpace?
)

data class DeviceSenseObject(
    val category: String,
    val confidence: Float,
    val trackingId: String?,
    val bounds: List<Int>,
    val coordinateSpace: CoordinateSpace
)

data class DeviceSenseSpeech(
    val transcript: String,
    val language: String?,
    val confidence: Float?,
    val recognitionMode: String
)

data class DeviceSenseObservation(
    val observationId: String,
    val sessionId: String,
    val source: DeviceObservationSource,
    val observedAt: String,
    val appId: String,
    val foregroundPackage: String?,
    val screenWidthPx: Int,
    val screenHeightPx: Int,
    val rotationDegrees: Int,
    val screenFingerprint: String?,
    val screenCoordinateSpace: CoordinateSpace = CoordinateSpace.SCREEN_PIXELS,
    val controls: List<DeviceSenseControl> = emptyList(),
    val textBlocks: List<DeviceSenseTextBlock> = emptyList(),
    val objects: List<DeviceSenseObject> = emptyList(),
    val speech: DeviceSenseSpeech? = null,
    val truncated: Boolean = false,
    val sourceConfidence: Float? = null,
    val warnings: List<String> = emptyList(),
    val localOnly: Boolean = true
) {
    fun validate(): List<String> {
        val errors = mutableListOf<String>()
        if (!UUID_PATTERN.matches(observationId)) errors += "observation_id_invalid"
        if (!UUID_PATTERN.matches(sessionId)) errors += "session_id_invalid"
        if (!RFC3339_PATTERN.matches(observedAt)) errors += "observed_at_invalid"
        if (appId.isBlank()) errors += "app_id_missing"
        if (foregroundPackage.isNullOrBlank()) errors += "foreground_package_missing"
        if (screenWidthPx <= 0 || screenHeightPx <= 0) errors += "screen_dimensions_invalid"
        if (rotationDegrees !in setOf(0, 90, 180, 270)) errors += "screen_rotation_invalid"
        if (screenFingerprint != null && !SHA256_PATTERN.matches(screenFingerprint)) errors += "screen_fingerprint_invalid"
        if (sourceConfidence != null && !sourceConfidence.isFinite()) errors += "source_confidence_invalid"
        if (controls.any { it.id.isBlank() || it.role.isBlank() || !validBounds(it.boundsPx) }) errors += "control_invalid"
        if (textBlocks.any { (it.confidence != null && !it.confidence.isFinite()) || (it.bounds != null && !validBounds(it.bounds)) }) errors += "text_block_invalid"
        if (objects.any { !it.confidence.isFinite() || !validBounds(it.bounds) }) errors += "object_invalid"
        if (speech != null && speech.recognitionMode !in setOf("on_device", "network")) errors += "speech_mode_invalid"
        if (speech?.confidence != null && !speech.confidence.isFinite()) errors += "speech_confidence_invalid"
        return errors
    }

    /** Serializes a privacy-filtered observation. Raw media is never part of this envelope. */
    fun toJson(): JSONObject {
        val errors = validate()
        require(errors.isEmpty()) { "Invalid Device Sense observation: ${errors.joinToString(",")}" }

        val controlsJson = JSONArray()
        controls.forEach { control ->
            val safeLabel = DeviceSensePrivacy.redact(control.label)
            controlsJson.put(JSONObject()
                .put("id", control.id)
                .put("label", safeLabel)
                .put("role", control.role)
                .put("bounds_px", intArray(control.boundsPx))
                .put("enabled", control.enabled)
                .put("clickable", control.clickable)
                .put("editable", control.editable))
        }

        val textJson = JSONArray()
        textBlocks.forEach { block ->
            val item = JSONObject()
                .put("text", DeviceSensePrivacy.redact(block.text))
                .put("language", block.language)
                .put("confidence", block.confidence?.coerceIn(0f, 1f))
            if (block.bounds != null) item.put("bounds", intArray(block.bounds))
            if (block.coordinateSpace != null) item.put("coordinate_space", block.coordinateSpace.wireValue)
            textJson.put(item)
        }

        val objectsJson = JSONArray()
        objects.forEach { item ->
            objectsJson.put(JSONObject()
                .put("category", DeviceSensePrivacy.redact(item.category))
                .put("confidence", item.confidence.coerceIn(0f, 1f))
                .put("tracking_id", item.trackingId)
                .put("bounds", intArray(item.bounds))
                .put("coordinate_space", item.coordinateSpace.wireValue))
        }

        val speechJson = speech?.let {
            JSONObject()
                .put("transcript", DeviceSensePrivacy.redact(it.transcript))
                .put("language", it.language)
                .put("confidence", it.confidence?.coerceIn(0f, 1f))
                .put("recognition_mode", it.recognitionMode)
        }

        val quality = JSONObject()
            .put("truncated", truncated)
            .put("source_confidence", sourceConfidence?.coerceIn(0f, 1f))
            .put("warnings", JSONArray(warnings.map { DeviceSensePrivacy.redact(it) }))

        val privacy = JSONObject()
            .put("local_only", localOnly)
            .put("sensitive_content_redacted", true)
            .put("media_attached", false)

        return JSONObject()
            .put("schema_version", "1.0")
            .put("observation_id", observationId)
            .put("session_id", sessionId)
            .put("source", source.wireValue)
            .put("observed_at", observedAt)
            .put("device", JSONObject()
                .put("platform", "android")
                .put("app_id", appId)
                .put("foreground_package", foregroundPackage))
            .put("screen", JSONObject()
                .put("width_px", screenWidthPx)
                .put("height_px", screenHeightPx)
                .put("rotation_degrees", rotationDegrees)
                .put("fingerprint", screenFingerprint)
                .put("coordinate_space", screenCoordinateSpace.wireValue))
            .put("controls", controlsJson)
            .put("text_blocks", textJson)
            .put("objects", objectsJson)
            .put("speech", speechJson)
            .put("quality", quality)
            .put("privacy", privacy)
    }

    companion object {
        private val UUID_PATTERN = Regex("(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")
        private val RFC3339_PATTERN = Regex("^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?(?:Z|[+-]\\d{2}:\\d{2})$")
        private val SHA256_PATTERN = Regex("(?i)^(?:sha256:)?[0-9a-f]{64}$")
        private fun validBounds(bounds: List<Int>): Boolean =
            bounds.size == 4 && bounds[2] >= bounds[0] && bounds[3] >= bounds[1]
        private fun intArray(values: List<Int>) = JSONArray().apply { values.forEach { put(it) } }
    }
}

/** Redacts likely credentials and personal identifiers before data leaves the device boundary. */
internal object DeviceSensePrivacy {
    private val sensitiveWords = Regex(
        "(?i)(password|passcode|парол|пин-код|pin code|otp|одноразов|cvv|cvc|номер карты|card number|код подтверждения)"
    )
    private val email = Regex("(?i)\\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}\\b")
    private val longNumber = Regex("(?<!\\d)(?:\\d[ -]?){6,19}(?!\\d)")

    fun redact(input: String): String {
        if (sensitiveWords.containsMatchIn(input) || email.containsMatchIn(input) || longNumber.containsMatchIn(input)) {
            return "[REDACTED]"
        }
        return input.take(1000)
    }
}
