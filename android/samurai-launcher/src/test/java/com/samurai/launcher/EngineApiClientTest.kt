package com.samurai.launcher

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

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
}
