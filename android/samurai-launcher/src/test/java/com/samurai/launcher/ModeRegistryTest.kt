package com.samurai.launcher

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class ModeRegistryTest {
    @Test
    fun registryHasUniqueVersionedProfilesAndDefaultGatekeeper() {
        assertTrue(ModeRegistry.validate().isEmpty())
        assertEquals("P20", ModeRegistry.DEFAULT_PROFILE_ID)
        assertEquals(7, ModeRegistry.profiles.size)
        assertEquals(ModeRegistry.profiles.size, ModeRegistry.profiles.map { it.id }.toSet().size)
        ModeRegistry.profiles.forEach { assertTrue(it.version.matches(Regex("[0-9]+\\.[0-9]+\\.[0-9]+"))) }
    }

    @Test
    fun everyProfileRequiresApprovalForSideEffects() {
        ModeRegistry.profiles.forEach { profile ->
            assertFalse(profile.approvalRequiredFor.isEmpty())
            assertTrue(profile.approvalRequiredFor.any {
                it in setOf("external_action", "repository_write", "all_external_side_effects",
                    "customer_contact", "crm_write", "external_data_transfer", "release", "merge",
                    "delete", "deployment", "spending", "destructive_change", "offer_send", "invoice",
                    "billing_action")
            })
        }
    }

    @Test
    fun patcherCannotClaimDirectWriteOrDeploymentCapability() {
        val patcher = ModeRegistry.get("P45")
        assertNotNull(patcher)
        assertTrue(patcher!!.capabilities.contains("propose_patch"))
        assertFalse(patcher.capabilities.contains("write_repository"))
        assertFalse(patcher.capabilities.contains("deploy"))
    }

    @Test
    fun revenueAuditDoesNotPermitCustomerContactOrCrmWrites() {
        val audit = ModeRegistry.get("P80")
        assertNotNull(audit)
        assertTrue(audit!!.capabilities.contains("analyze_lead_funnel"))
        assertTrue(audit.approvalRequiredFor.contains("customer_contact"))
        assertTrue(audit.approvalRequiredFor.contains("crm_write"))
        assertTrue(audit.systemInstruction.contains("otherwise return null"))
    }

    @Test
    fun jsonSnapshotMatchesCommittedAsset() {
        val asset = File("src/main/assets/mode-registry.v1.json").readText()
        assertEquals(compactJson(asset), compactJson(ModeRegistry.toJson()))
    }

    private fun compactJson(input: String): String {
        val output = StringBuilder()
        var inString = false
        var escaped = false
        input.forEach { ch ->
            if (inString) {
                output.append(ch)
                if (escaped) escaped = false
                else if (ch == '\\\\') escaped = true
                else if (ch == '"') inString = false
            } else {
                when {
                    ch == '"' -> { inString = true; output.append(ch) }
                    ch.isWhitespace() -> Unit
                    else -> output.append(ch)
                }
            }
        }
        return output.toString()
    }

    @Test
    fun revenueAuditUsesDedicatedSchemaWithSevenDayPilot() {
        val audit = ModeRegistry.get("P80")
        assertNotNull(audit)
        assertEquals("schemas/revenue-audit.v1.schema.json", audit!!.outputSchemaRef)
        val schema = File("src/main/assets/schemas/revenue-audit.v1.schema.json").readText()
        assertTrue(schema.contains("\"revenue_leakage\""))
        assertTrue(schema.contains("\"response_time_p90_seconds\""))
        assertTrue(schema.contains("\"minItems\": 7"))
        assertTrue(schema.contains("\"estimated_amount\""))
    }

    @Test
    fun commonOutputSchemaDefinesEvidenceAndUncertainty() {
        val schema = File("src/main/assets/schemas/agent-result.v1.schema.json").readText()
        assertTrue(schema.contains("\"assumptions\""))
        assertTrue(schema.contains("\"evidence\""))
        assertTrue(schema.contains("\"NOT_VERIFIED\""))
        assertTrue(schema.contains("\"additionalProperties\": false"))
    }
}
