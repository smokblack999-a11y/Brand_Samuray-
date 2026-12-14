package com.samurai.launcher

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

class DeviceSenseObservationBridgeTest {
    @Test
    fun accessibilityObservationMatchesAndroidAdapterEnvelope() {
        val json = DeviceSenseObservationBridge.accessibility(
            appId = "com.samurai.launcher",
            foregroundPackage = "com.example.target",
            widthPx = 1080,
            heightPx = 2400,
            fingerprint = "screen-fingerprint",
            controls = listOf(
                DeviceControl("Continue", "Button", "com.example.target", true, true, "10 20 310 80")
            ),
            truncated = false,
            observedAt = Instant.parse("2026-12-14T10:15:30Z")
        )
        val payload = JSONObject(json)
        val device = payload.getJSONObject("device")
        val screen = payload.getJSONObject("screen")
        val control = payload.getJSONArray("controls").getJSONObject(0)
        val bounds = control.getJSONArray("bounds_px")

        assertEquals("1.0", payload.getString("schema_version"))
        assertEquals("android_accessibility", payload.getString("source"))
        assertEquals("com.samurai.launcher", device.getString("app_id"))
        assertEquals("com.example.target", device.getString("foreground_package"))
        assertEquals(1080, screen.getInt("width_px"))
        assertEquals(2400, screen.getInt("height_px"))
        assertEquals("screen-fingerprint", screen.getString("fingerprint"))
        assertEquals(10, bounds.getInt(0))
        assertEquals(20, bounds.getInt(1))
        assertEquals(310, bounds.getInt(2))
        assertEquals(80, bounds.getInt(3))
        assertTrue(payload.getJSONObject("privacy").getBoolean("local_only"))
        assertTrue(payload.getJSONObject("privacy").getBoolean("sensitive_content_redacted"))
        assertFalse(payload.getJSONObject("privacy").getBoolean("media_attached"))
    }

    @Test
    fun speechObservationIsExplicitlyOnDeviceAndLocalOnly() {
        val payload = JSONObject(DeviceSenseObservationBridge.speech(
            appId = "com.samurai.launcher",
            foregroundPackage = "com.example.target",
            widthPx = 1080,
            heightPx = 2400,
            transcript = "нажми кнопку Продолжить",
            locale = "ru-RU",
            confidence = 0.91f,
            observedAt = Instant.parse("2026-12-14T10:15:30Z")
        ))
        val speech = payload.getJSONObject("speech")
        assertEquals("speech_recognition", payload.getString("source"))
        assertEquals("on_device", speech.getString("recognition_mode"))
        assertEquals("ru-RU", speech.getString("language"))
        assertEquals("нажми кнопку Продолжить", speech.getString("transcript"))
        assertEquals(0.91, speech.getDouble("confidence"), 0.001)
        assertTrue(payload.getJSONObject("privacy").getBoolean("local_only"))
    }

    @Test
    fun redactsEmailsAndLongNumericCodesFromObservationText() {
        val payload = JSONObject(DeviceSenseObservationBridge.speech(
            appId = "com.samurai.launcher",
            foregroundPackage = "com.example.target",
            widthPx = 1,
            heightPx = 1,
            transcript = "код 123456 для user@example.com",
            locale = "ru-RU"
        ))
        val transcript = payload.getJSONObject("speech").getString("transcript")
        assertFalse(transcript.contains("123456"))
        assertFalse(transcript.contains("user@example.com"))
        assertTrue(transcript.contains("[REDACTED]"))
    }

    @Test
    fun redactsEntireTranscriptWhenCredentialTermsAreDetected() {
        val sensitiveUtterances = listOf(
            "мой пароль это qwerty123",
            "PIN code is 4821",
            "OTP 654321",
            "CVV моей карты 123",
            "код подтверждения 123456",
            "my access token is abc123"
        )

        sensitiveUtterances.forEach { utterance ->
            val payload = JSONObject(DeviceSenseObservationBridge.speech(
                appId = "com.samurai.launcher",
                foregroundPackage = "com.example.target",
                widthPx = 1,
                heightPx = 1,
                transcript = utterance,
                locale = "ru-RU"
            ))
            val transcript = payload.getJSONObject("speech").getString("transcript")
            assertEquals("[REDACTED_SENSITIVE_SPEECH]", transcript)
            assertFalse(transcript.contains("qwerty123"))
            assertFalse(transcript.contains("654321"))
            assertTrue(payload.getJSONObject("privacy").getBoolean("sensitive_content_redacted"))
        }
    }

    @Test
    fun redactsFourToEightDigitSpeechCodesButKeepsOrdinaryCommands() {
        val payload = JSONObject(DeviceSenseObservationBridge.speech(
            appId = "com.samurai.launcher",
            foregroundPackage = "com.example.target",
            widthPx = 1,
            heightPx = 1,
            transcript = "нажми кнопку Продолжить код 4321",
            locale = "ru-RU"
        ))
        val transcript = payload.getJSONObject("speech").getString("transcript")
        assertTrue(transcript.startsWith("нажми кнопку Продолжить код "))
        assertFalse(transcript.contains("4321"))
        assertTrue(transcript.contains("[REDACTED]"))
    }

    @Test
    fun redactsNineOrMoreDigitSpeechSequences() {
        val payload = JSONObject(DeviceSenseObservationBridge.speech(
            appId = "com.samurai.launcher",
            foregroundPackage = "com.example.target",
            widthPx = 1,
            heightPx = 1,
            transcript = "номер 123456789012345",
            locale = "ru-RU"
        ))
        val transcript = payload.getJSONObject("speech").getString("transcript")
        assertFalse(transcript.contains("123456789012345"))
        assertTrue(transcript.contains("[REDACTED]"))
    }

    @Test
    fun malformedAccessibilityBoundsFailClosed() {
        assertTrue(runCatching { DeviceSenseObservationBridge.parseBounds("0 0 10") }.isFailure)
        assertTrue(runCatching { DeviceSenseObservationBridge.parseBounds("0 10 5 4") }.isFailure)
        assertTrue(runCatching { DeviceSenseObservationBridge.parseBounds("x 0 5 4") }.isFailure)
    }

    @Test
    fun observationFeedIsBoundedFreshAndConsumable() {
        DeviceSenseObservationFeed.clearForTests()
        try {
            val payload = DeviceSenseObservationBridge.speech(
                appId = "com.samurai.launcher",
                foregroundPackage = "com.samurai.launcher",
                widthPx = 100,
                heightPx = 200,
                transcript = "test",
                locale = "ru-RU"
            )
            DeviceSenseObservationFeed.publish(payload, nowNanos = 1_000L)
            assertNotNull(DeviceSenseObservationFeed.latestJson(nowNanos = 1_001L))
            assertEquals(1, DeviceSenseObservationFeed.drainJson(nowNanos = 1_002L).size)
            assertNull(DeviceSenseObservationFeed.latestJson(nowNanos = 1_003L))

            DeviceSenseObservationFeed.publish(payload, nowNanos = 10_000L)
            assertNull(DeviceSenseObservationFeed.latestJson(nowNanos = 8_000_010_001L))
        } finally {
            DeviceSenseObservationFeed.clearForTests()
        }
    }

    @Test
    fun observationFeedCapsRetainedItemsAtThirtyTwo() {
        DeviceSenseObservationFeed.clearForTests()
        try {
            repeat(40) { index ->
                val payload = DeviceSenseObservationBridge.speech(
                    appId = "com.samurai.launcher",
                    foregroundPackage = "com.samurai.launcher",
                    widthPx = 100,
                    heightPx = 200,
                    transcript = "utterance $index",
                    locale = "ru-RU"
                )
                DeviceSenseObservationFeed.publish(payload, nowNanos = 1_000L + index)
            }
            val retained = DeviceSenseObservationFeed.drainJson(nowNanos = 2_000L)
            assertEquals(32, retained.size)
            assertTrue(retained.first().contains("utterance 8"))
            assertTrue(retained.last().contains("utterance 39"))
        } finally {
            DeviceSenseObservationFeed.clearForTests()
        }
    }

}
