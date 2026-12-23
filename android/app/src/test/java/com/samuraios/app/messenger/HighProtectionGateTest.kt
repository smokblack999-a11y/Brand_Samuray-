package com.samuraios.app.messenger

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HighProtectionGateTest {
    @Test
    fun transmissionRequiresReviewedEnginePeerVerificationAndDurableState() {
        assertFalse(HighProtectionGate.canSend(false, true, true))
        assertFalse(HighProtectionGate.canSend(true, false, true))
        assertFalse(HighProtectionGate.canSend(true, true, false))
        assertTrue(HighProtectionGate.canSend(true, true, true))
    }
}
