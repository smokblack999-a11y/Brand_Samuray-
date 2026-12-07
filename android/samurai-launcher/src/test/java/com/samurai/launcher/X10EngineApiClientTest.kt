package com.samurai.launcher

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class X10EngineApiClientTest {
    @Test fun validatesHttpsRootEndpoint() {
        assertEquals("https://core.example", X10EngineApiClient.validateEndpoint(" https://core.example/ "))
    }

    @Test(expected = IllegalArgumentException::class)
    fun rejectsHttpEndpoint() {
        X10EngineApiClient.validateEndpoint("http://core.example")
    }

    @Test(expected = IllegalArgumentException::class)
    fun rejectsEndpointWithPath() {
        X10EngineApiClient.validateEndpoint("https://core.example/api")
    }

    @Test fun parsesActualEngineHealthContract() {
        val health = X10EngineApiClient.parseHealth(
            """{"ok":true,"engine":"SAMURAI X10","runtime":"x10-engine-runtime/v1","autonomy":"BOUNDED","planner":"OFFLINE_RULES","tools":["core.health"],"storage":{"persistent":true,"multiProcessSafe":true}}"""
        )
        assertEquals("SAMURAI X10", health.engine)
        assertEquals("OFFLINE_RULES", health.planner)
        assertEquals(listOf("core.health"), health.tools)
        assertTrue(health.storagePersistent)
        assertTrue(health.storageMultiProcessSafe)
    }

    @Test fun parsesTaskStateContract() {
        val task = X10EngineApiClient.parseTask(
            JSONObject("""{"id":"123e4567-e89b-12d3-a456-426614174000","goal":"status","state":"QUEUED","planner":null,"result":null}""")
        )
        assertEquals("QUEUED", task.state)
        assertEquals("status", task.goal)
        assertEquals("", task.resultCode)
    }

    @Test(expected = IllegalArgumentException::class)
    fun rejectsUnsafeTaskId() {
        X10EngineApiClient.validateTaskId("../secrets")
    }
}
