package com.samuraios.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DeviceSenseObservationTest {
    private fun observation() = DeviceSenseObservation(
        observationId = "550e8400-e29b-41d4-a716-446655440000",
        sessionId = "550e8400-e29b-41d4-a716-446655440001",
        source = DeviceObservationSource.ANDROID_ACCESSIBILITY,
        observedAt = "2026-12-13T10:00:00Z",
        appId = "com.samuraios.app",
        foregroundPackage = "com.example.target",
        screenWidthPx = 1080,
        screenHeightPx = 2340,
        rotationDegrees = 0,
        screenFingerprint = "a".repeat(64),
        controls = listOf(
            DeviceSenseControl("node-1", "Continue", "button", listOf(10, 20, 300, 80), true, true)
        )
    )

    @Test fun validObservationSerializesWithVersionAndSource() {
        val json = observation().toJson()
        assertEquals("1.0", json.getString("schema_version"))
        assertEquals("android_accessibility", json.getString("source"))
        assertEquals("com.example.target", json.getJSONObject("device").getString("foreground_package"))
        assertEquals("Continue", json.getJSONArray("controls").getJSONObject(0).getString("label"))
    }

    @Test fun credentialsAndPersonalIdentifiersAreRedacted() {
        val json = observation().copy(
            controls = listOf(
                DeviceSenseControl("secret", "123456", "text", listOf(0, 0, 10, 10), true, false, true)
            ),
            textBlocks = listOf(DeviceSenseTextBlock("user@example.com", "en", 0.9f, null, null)),
            speech = DeviceSenseSpeech("my password is abc", "en-US", 0.95f, "on_device")
        ).toJson()

        assertEquals("[REDACTED]", json.getJSONArray("controls").getJSONObject(0).getString("label"))
        assertEquals("[REDACTED]", json.getJSONArray("text_blocks").getJSONObject(0).getString("text"))
        assertEquals("[REDACTED]", json.getJSONObject("speech").getString("transcript"))
        assertTrue(json.getJSONObject("privacy").getBoolean("sensitive_content_redacted"))
        assertFalse(json.getJSONObject("privacy").getBoolean("media_attached"))
    }

    @Test fun invalidFingerprintFailsValidationAndSerialization() {
        val invalid = observation().copy(screenFingerprint = "not-a-hash")
        assertTrue(invalid.validate().contains("screen_fingerprint_invalid"))
        try {
            invalid.toJson()
            throw AssertionError("Expected invalid observation to be rejected")
        } catch (expected: IllegalArgumentException) {
            assertTrue(expected.message!!.contains("screen_fingerprint_invalid"))
        }
    }

    @Test fun truncatedObservationIsExplicitInPayload() {
        val json = observation().copy(truncated = true).toJson()
        assertTrue(json.getJSONObject("quality").getBoolean("truncated"))
    }

    @Test fun rawMediaIsNeverAttached() {
        val json = observation().toJson()
        assertFalse(json.has("image"))
        assertFalse(json.has("audio"))
        assertFalse(json.getJSONObject("privacy").getBoolean("media_attached"))
    }

    @Test fun localOcrResultMapsToRussianKazakhTextObservation() {
        val observation = DeviceSenseObservationFactory.fromOcr(
            sessionId = "550e8400-e29b-41d4-a716-446655440001",
            appId = "com.samuraios.app",
            foregroundPackage = "com.example.target",
            screenWidthPx = 1080,
            screenHeightPx = 2340,
            rotationDegrees = 0,
            fingerprint = "b".repeat(64),
            result = LocalOcrResult("Сәлем әлем", 87, 42, 1280, 720)
        )
        assertEquals(DeviceObservationSource.LOCAL_OCR, observation.source)
        assertEquals("rus+kaz", observation.textBlocks.single().language)
        assertEquals(0.87f, observation.sourceConfidence!!)
        assertTrue(observation.validate().isEmpty())
    }

    @Test fun cameraDetectionsPreservePreviewCoordinateSpace() {
        val observation = DeviceSenseObservationFactory.fromCameraBoxes(
            sessionId = "550e8400-e29b-41d4-a716-446655440001",
            appId = "com.samuraios.app",
            foregroundPackage = "com.example.target",
            screenWidthPx = 1080,
            screenHeightPx = 2340,
            rotationDegrees = 0,
            detections = listOf(
                DeviceSenseCameraDetection(1.2f, 2.2f, 30.1f, 40.8f, "объект", 0.91f, "7")
            )
        )
        val item = observation.objects.single()
        assertEquals(CoordinateSpace.PREVIEW_PIXELS, item.coordinateSpace)
        assertEquals(listOf(1, 2, 31, 41), item.bounds)
        assertEquals("7", item.trackingId)
    }


    @Test fun speechNetworkModeIsNotMarkedLocalOnly() {
        val observation = DeviceSenseObservationFactory.fromSpeech(
            sessionId = "550e8400-e29b-41d4-a716-446655440001",
            appId = "com.samuraios.app",
            foregroundPackage = "com.samuraios.app",
            screenWidthPx = 1080,
            screenHeightPx = 2340,
            rotationDegrees = 0,
            transcript = "Открой настройки",
            language = "ru-RU",
            confidence = 0.94f,
            recognitionMode = "network"
        )
        assertFalse(observation.localOnly)
        assertEquals("speech_recognition", observation.toJson().getString("source"))
    }

    @Test fun previewCoordinateSpaceIsExplicitForCamera() {
        val observation = DeviceSenseObservationFactory.fromCameraDetections(
            sessionId = "550e8400-e29b-41d4-a716-446655440001",
            appId = "com.samuraios.app",
            foregroundPackage = "com.samuraios.app",
            screenWidthPx = 480,
            screenHeightPx = 800,
            rotationDegrees = 0,
            detections = emptyList()
        )
        assertEquals(CoordinateSpace.PREVIEW_PIXELS, observation.screenCoordinateSpace)
        assertEquals("preview_pixels", observation.toJson().getJSONObject("screen").getString("coordinate_space"))
    }


    @Test fun observationStoreKeepsLatestObservationPerSensor() {
        val store = DeviceSenseObservationStore()
        val first = observation()
        val second = first.copy(
            observationId = "550e8400-e29b-41d4-a716-446655440002",
            source = DeviceObservationSource.LOCAL_OCR
        )
        store.publish(first)
        store.publish(second)
        assertEquals(2, store.snapshot().size)
        assertEquals(first.observationId, store.latest(DeviceObservationSource.ANDROID_ACCESSIBILITY)!!.observationId)
        assertEquals(second.observationId, store.latest(DeviceObservationSource.LOCAL_OCR)!!.observationId)
    }

    @Test fun observationStoreRejectsInvalidPayloadsAndCanClear() {
        val store = DeviceSenseObservationStore()
        try {
            store.publish(observation().copy(screenWidthPx = 0))
            throw AssertionError("Expected invalid observation to be rejected")
        } catch (expected: IllegalArgumentException) {
            assertTrue(expected.message!!.contains("screen_dimensions_invalid"))
        }
        store.publish(observation())
        store.clear()
        assertTrue(store.snapshot().isEmpty())
    }


    @Test fun ocrObservationUsesSourceImageDimensionsAndCoordinateSpace() {
        val observation = DeviceSenseObservationFactory.fromOcr(
            sessionId = "550e8400-e29b-41d4-a716-446655440001",
            appId = "com.samuraios.app",
            foregroundPackage = "com.samuraios.app",
            screenWidthPx = 1280,
            screenHeightPx = 720,
            rotationDegrees = 0,
            fingerprint = null,
            result = LocalOcrResult("Қазақша мәтін", 92, 20, 1280, 720)
        )
        assertEquals(CoordinateSpace.CAMERA_IMAGE_PIXELS, observation.screenCoordinateSpace)
        assertEquals(1280, observation.screenWidthPx)
        assertEquals(720, observation.screenHeightPx)
    }


    @Test fun parsesAccessibilityBoundsSafely() {
        assertEquals(listOf(10, 20, 300, 400), DeviceSenseObservationFactory.parseAccessibilityBounds("10 20 300 400"))
        assertEquals(null, DeviceSenseObservationFactory.parseAccessibilityBounds("10 20 300"))
        assertEquals(null, DeviceSenseObservationFactory.parseAccessibilityBounds("10 x 20 300 400"))
        assertEquals(null, DeviceSenseObservationFactory.parseAccessibilityBounds("10 20 2 400"))
        assertEquals(null, DeviceSenseObservationFactory.parseAccessibilityBounds("left top right bottom"))
    }


    @Test fun freshSnapshotExcludesExpiredObservations() {
        val store = DeviceSenseObservationStore()
        val now = java.time.Instant.parse("2026-12-13T12:00:00Z").toEpochMilli()
        store.publish(observation().copy(observedAt = "2026-12-13T11:59:50Z"))
        assertTrue(store.freshSnapshot(maxAgeMs = 5_000L, nowEpochMs = now).isEmpty())

        store.publish(observation().copy(
            observationId = "550e8400-e29b-41d4-a716-446655440002",
            observedAt = "2026-12-13T11:59:58Z"
        ))
        assertEquals(1, store.freshSnapshot(maxAgeMs = 5_000L, nowEpochMs = now).size)
    }


    @Test fun ocrEnvelopeContainsFieldsRequiredByBrainAdapter() {
        val observation = DeviceSenseObservationFactory.fromOcr(
            sessionId = "550e8400-e29b-41d4-a716-446655440001",
            appId = "com.samuraios.app",
            foregroundPackage = "com.samuraios.app",
            screenWidthPx = 1280,
            screenHeightPx = 720,
            rotationDegrees = 0,
            fingerprint = null,
            result = LocalOcrResult("Тест", 90, 12, 1280, 720)
        )
        val payload = observation.toJson()
        val device = payload.getJSONObject("device")
        val screen = payload.getJSONObject("screen")
        val privacy = payload.getJSONObject("privacy")

        assertEquals("1.0", payload.getString("schema_version"))
        assertEquals("local_ocr", payload.getString("source"))
        assertEquals("android", device.getString("platform"))
        assertEquals("com.samuraios.app", device.getString("app_id"))
        assertEquals("com.samuraios.app", device.getString("foreground_package"))
        assertEquals(1280, screen.getInt("width_px"))
        assertEquals(720, screen.getInt("height_px"))
        assertTrue(privacy.getBoolean("local_only"))
        assertTrue(privacy.getBoolean("sensitive_content_redacted"))
        assertFalse(privacy.getBoolean("media_attached"))
    }


    @Test fun missingForegroundPackageFailsClosedForBrainV1() {
        val invalid = observation().copy(foregroundPackage = null)
        assertTrue(invalid.validate().contains("foreground_package_missing"))
        try {
            invalid.toJson()
            throw AssertionError("Expected missing foreground package to be rejected")
        } catch (expected: IllegalArgumentException) {
            assertTrue(expected.message!!.contains("foreground_package_missing"))
        }
    }

}
