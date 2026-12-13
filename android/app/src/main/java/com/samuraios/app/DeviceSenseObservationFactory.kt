package com.samuraios.app

import android.graphics.RectF
import java.time.Instant
import java.util.UUID

/**
 * Converts existing local Android sensor results into the shared observation envelope.
 * This factory does not upload data or trigger Android actions.
 */
data class DeviceSenseCameraDetection(
    val leftPx: Float,
    val topPx: Float,
    val rightPx: Float,
    val bottomPx: Float,
    val category: String,
    val confidence: Float,
    val trackingId: String? = null
)

object DeviceSenseObservationFactory {
    /** Parses Android Rect.flattenToString(): "left top right bottom". */
    fun parseAccessibilityBounds(raw: String): List<Int>? {
        val parts = raw.trim().split(Regex("\\s+"))
        if (parts.size != 4) return null
        val values = parts.map { it.toIntOrNull() ?: return null }
        if (values[2] < values[0] || values[3] < values[1]) return null
        return values
    }

    fun fromAccessibility(
        sessionId: String,
        appId: String,
        foregroundPackage: String,
        screenWidthPx: Int,
        screenHeightPx: Int,
        rotationDegrees: Int,
        fingerprint: String,
        controls: List<DeviceSenseControl>,
        truncated: Boolean
    ): DeviceSenseObservation = base(
        sessionId, DeviceObservationSource.ANDROID_ACCESSIBILITY, appId, foregroundPackage,
        screenWidthPx, screenHeightPx, rotationDegrees, fingerprint
    ).copy(controls = controls, truncated = truncated)

    fun fromOcr(
        sessionId: String,
        appId: String,
        foregroundPackage: String?,
        screenWidthPx: Int,
        screenHeightPx: Int,
        rotationDegrees: Int,
        fingerprint: String?,
        result: LocalOcrResult,
        language: String = "rus+kaz"
    ): DeviceSenseObservation = base(
        sessionId, DeviceObservationSource.LOCAL_OCR, appId, foregroundPackage,
        screenWidthPx, screenHeightPx, rotationDegrees, fingerprint, CoordinateSpace.CAMERA_IMAGE_PIXELS
    ).copy(
        textBlocks = if (result.text.isBlank()) emptyList() else listOf(
            DeviceSenseTextBlock(
                text = result.text,
                language = language,
                confidence = (result.meanConfidence / 100f).coerceIn(0f, 1f),
                bounds = null,
                coordinateSpace = null
            )
        ),
        sourceConfidence = (result.meanConfidence / 100f).coerceIn(0f, 1f)
    )

    /** Adapter for existing LocalVisionAnalyzer results. */
    fun fromCameraDetections(
        sessionId: String,
        appId: String,
        foregroundPackage: String?,
        screenWidthPx: Int,
        screenHeightPx: Int,
        rotationDegrees: Int,
        detections: List<VisionOverlayDetection>
    ): DeviceSenseObservation = fromCameraBoxes(
        sessionId, appId, foregroundPackage, screenWidthPx, screenHeightPx, rotationDegrees,
        detections.map {
            DeviceSenseCameraDetection(
                leftPx = it.bounds.left,
                topPx = it.bounds.top,
                rightPx = it.bounds.right,
                bottomPx = it.bounds.bottom,
                category = it.label,
                confidence = it.confidence,
                trackingId = it.trackingId?.toString()
            )
        }
    )

    /** Pure-data entry point, also usable in local JVM unit tests. */
    fun fromCameraBoxes(
        sessionId: String,
        appId: String,
        foregroundPackage: String?,
        screenWidthPx: Int,
        screenHeightPx: Int,
        rotationDegrees: Int,
        detections: List<DeviceSenseCameraDetection>
    ): DeviceSenseObservation {
        val objects = detections.mapNotNull { detection ->
            val bounds = detection.toIntBounds() ?: return@mapNotNull null
            DeviceSenseObject(
                category = detection.category,
                confidence = detection.confidence.coerceIn(0f, 1f),
                trackingId = detection.trackingId,
                bounds = bounds,
                coordinateSpace = CoordinateSpace.PREVIEW_PIXELS
            )
        }
        val confidence = objects.map { it.confidence }.takeIf { it.isNotEmpty() }?.average()?.toFloat()
        return base(
            sessionId, DeviceObservationSource.CAMERA_OBJECT_DETECTION, appId, foregroundPackage,
            screenWidthPx, screenHeightPx, rotationDegrees, null, CoordinateSpace.PREVIEW_PIXELS
        ).copy(objects = objects, sourceConfidence = confidence)
    }

    private fun DeviceSenseCameraDetection.toIntBounds(): List<Int>? {
        if (!leftPx.isFinite() || !topPx.isFinite() || !rightPx.isFinite() || !bottomPx.isFinite()) return null
        if (rightPx < leftPx || bottomPx < topPx) return null
        return listOf(kotlin.math.floor(leftPx).toInt(), kotlin.math.floor(topPx).toInt(),
            kotlin.math.ceil(rightPx).toInt(), kotlin.math.ceil(bottomPx).toInt())
    }

    fun fromSpeech(
        sessionId: String,
        appId: String,
        foregroundPackage: String?,
        screenWidthPx: Int,
        screenHeightPx: Int,
        rotationDegrees: Int,
        transcript: String,
        language: String?,
        confidence: Float?,
        recognitionMode: String
    ): DeviceSenseObservation = base(
        sessionId, DeviceObservationSource.SPEECH_RECOGNITION, appId, foregroundPackage,
        screenWidthPx, screenHeightPx, rotationDegrees, null
    ).copy(
        speech = DeviceSenseSpeech(transcript, language, confidence, recognitionMode),
        sourceConfidence = confidence,
        localOnly = recognitionMode == "on_device"
    )

    private fun base(
        sessionId: String,
        source: DeviceObservationSource,
        appId: String,
        foregroundPackage: String?,
        width: Int,
        height: Int,
        rotation: Int,
        fingerprint: String?,
        coordinateSpace: CoordinateSpace = CoordinateSpace.SCREEN_PIXELS
    ) = DeviceSenseObservation(
        observationId = UUID.randomUUID().toString(),
        sessionId = sessionId,
        source = source,
        observedAt = Instant.now().toString(),
        appId = appId,
        foregroundPackage = foregroundPackage,
        screenWidthPx = width,
        screenHeightPx = height,
        rotationDegrees = rotation,
        screenFingerprint = fingerprint,
        screenCoordinateSpace = coordinateSpace
    )

    private fun RectF.toIntBounds(): List<Int>? {
        if (!left.isFinite() || !top.isFinite() || !right.isFinite() || !bottom.isFinite()) return null
        if (right < left || bottom < top) return null
        return listOf(kotlin.math.floor(left).toInt(), kotlin.math.floor(top).toInt(),
            kotlin.math.ceil(right).toInt(), kotlin.math.ceil(bottom).toInt())
    }
}
