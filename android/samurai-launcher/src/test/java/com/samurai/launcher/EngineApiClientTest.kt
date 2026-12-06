package com.samurai.launcher

import org.json.JSONObject

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.IOException

class EngineApiClientTest {
    @Test
    fun acceptsTlsBaseEndpoint() {
        assertEquals("https://engine.example", EngineApiClient.validateEndpoint(" https://engine.example/ "))
    }

    @Test
    fun rejectsCleartextHttp() {
        assertThrows(IllegalArgumentException::class.java) {
            EngineApiClient.validateEndpoint("http://engine.example")
        }
    }

    @Test
    fun rejectsApiPathInBaseEndpoint() {
        assertThrows(IllegalArgumentException::class.java) {
            EngineApiClient.validateEndpoint("https://engine.example/api")
        }
    }

    @Test
    fun rejectsCredentialsInEndpoint() {
        assertThrows(IllegalArgumentException::class.java) {
            EngineApiClient.validateEndpoint("https://user:pass@engine.example")
        }
    }

    @Test
    fun rejectsQueryAndFragment() {
        assertThrows(IllegalArgumentException::class.java) {
            EngineApiClient.validateEndpoint("https://engine.example?token=abc")
        }
        assertThrows(IllegalArgumentException::class.java) {
            EngineApiClient.validateEndpoint("https://engine.example#fragment")
        }
    }

    @Test
    fun acceptsHttpsTaskStartUrl() {
        assertEquals(
            "https://example.com/start",
            EngineApiClient.validateTaskStartUrl(" https://example.com/start ")
        )
    }

    @Test
    fun rejectsHttpTaskStartUrl() {
        assertThrows(IllegalArgumentException::class.java) {
            EngineApiClient.validateTaskStartUrl("http://example.com/start")
        }
    }

    @Test
    fun rejectsTaskStartUrlWithCredentialsOrFragment() {
        assertThrows(IllegalArgumentException::class.java) {
            EngineApiClient.validateTaskStartUrl("https://user:pass@example.com/start")
        }
        assertThrows(IllegalArgumentException::class.java) {
            EngineApiClient.validateTaskStartUrl("https://example.com/start#token")
        }
    }

    @Test
    fun liveModeRequiresPlannerAndRealChromiumReadiness() {
        assertEquals(true, canEnableLiveMode(true, true))
        assertEquals(false, canEnableLiveMode(false, true))
        assertEquals(false, canEnableLiveMode(true, false))
        assertEquals(false, canEnableLiveMode(true, null))
    }

    @Test
    fun browserDiagnosticsParseReadyRuntime() {
        val status = parseEngineRuntimeStatus(JSONObject("""{"browser":{"available":true,"version":"Chromium 131"}}"""))
        assertEquals(true, status.browserReady)
        assertEquals("Chromium 131", status.browserVersion)
    }

    @Test
    fun browserDiagnosticsParseUnavailableRuntime() {
        val status = parseEngineRuntimeStatus(JSONObject("""{"browser":{"available":false,"error":"BrowserTypeLaunchError"}}"""))
        assertEquals(false, status.browserReady)
        assertEquals("UNAVAILABLE", status.browserVersion)
    }

    @Test
    fun missingBrowserDiagnosticsRemainUnknownForOlderEngine() {
        val status = parseEngineRuntimeStatus(null)
        assertEquals(null, status.browserReady)
        assertEquals("NOT CHECKED", status.browserVersion)
    }

    @Test
    fun dryRunDoesNotRequirePageContextConsent() {
        EngineApiClient.validateExecutionConsent("dry_run", false)
    }

    @Test
    fun controlledExecutionRequiresExplicitPageContextConsent() {
        EngineApiClient.validateExecutionConsent("confirm_critical", true)
    }

    @Test
    fun controlledExecutionWithoutConsentIsRejected() {
        assertThrows(IllegalArgumentException::class.java) {
            EngineApiClient.validateExecutionConsent("confirm_critical", false)
        }
    }

    @Test
    fun launcherRejectsUnattendedSafeAutonomousMode() {
        assertThrows(IllegalArgumentException::class.java) {
            EngineApiClient.validateExecutionConsent("safe_autonomous", true)
        }
    }

    @Test
    fun acceptsSafeTaskIdForReadOnlyDetailRoutes() {
        assertEquals("task_123-abc", EngineApiClient.validateTaskId("task_123-abc"))
    }

    @Test
    fun rejectsTaskIdsThatCouldAlterApiPath() {
        listOf("../other", "id?x=1", "id/approve", "", "x".repeat(65)).forEach { value ->
            assertThrows(IllegalArgumentException::class.java) {
                EngineApiClient.validateTaskId(value)
            }
        }
    }

    @Test
    fun readsResponseAtExactByteLimit() {
        val body = "12345678"
        assertEquals(body, EngineApiClient.readBoundedResponse(ByteArrayInputStream(body.toByteArray()), 8))
    }

    @Test
    fun rejectsResponseAboveByteLimit() {
        val body = "123456789"
        assertThrows(IOException::class.java) {
            EngineApiClient.readBoundedResponse(ByteArrayInputStream(body.toByteArray()), 8)
        }
    }

    @Test
    fun nullResponseStreamIsEmpty() {
        assertEquals("", EngineApiClient.readBoundedResponse(null, 8))
    }

    @Test
    fun rejectsNonPositiveResponseLimit() {
        assertThrows(IllegalArgumentException::class.java) {
            EngineApiClient.readBoundedResponse(ByteArrayInputStream(byteArrayOf(1)), 0)
        }
    }
}
