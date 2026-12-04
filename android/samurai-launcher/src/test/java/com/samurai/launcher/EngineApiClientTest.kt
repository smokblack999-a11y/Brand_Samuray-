package com.samurai.launcher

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
