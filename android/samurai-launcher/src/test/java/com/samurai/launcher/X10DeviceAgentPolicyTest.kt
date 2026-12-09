package com.samurai.launcher

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class X10DeviceAgentPolicyTest {
    @Test
    fun parsesRussianExactLabelCommand() {
        assertEquals("Продолжить", X10DeviceAgentPolicy.parseTapCommand("нажми кнопку Продолжить"))
        assertEquals("Продолжить", X10DeviceAgentPolicy.parseTapCommand("Самурай, нажми на кнопку «Продолжить»"))
    }

    @Test
    fun parsesEnglishExactLabelCommand() {
        assertEquals("Continue", X10DeviceAgentPolicy.parseTapCommand("click Continue"))
        assertEquals("Continue", X10DeviceAgentPolicy.parseTapCommand("tap on the Continue"))
    }

    @Test
    fun rejectsFreeFormOrOversizedInstructions() {
        assertEquals(null, X10DeviceAgentPolicy.parseTapCommand("Открой приложение и найди настройки"))
        assertEquals(null, X10DeviceAgentPolicy.parseTapCommand("нажми " + "x".repeat(130)))
    }

    @Test
    fun parsesBoundedSafeMissionTargets() {
        assertEquals(
            listOf("Settings", "Display", "Brightness"),
            X10DeviceAgentPolicy.parseMissionTargets("Settings | Display | Brightness")
        )
        assertEquals(
            listOf("Продолжить", "Далее"),
            X10DeviceAgentPolicy.parseMissionTargets("«Продолжить» | Далее")
        )
    }

    @Test
    fun parsesVoiceMissionCommandsInRussianAndEnglish() {
        assertEquals(
            listOf("Настройки", "Экран", "Яркость"),
            X10DeviceAgentPolicy.parseMissionCommand("Самурай, выполни маршрут: Настройки | Экран | Яркость")
        )
        assertEquals(
            listOf("Settings", "Display"),
            X10DeviceAgentPolicy.parseMissionCommand("run mission: Settings | Display")
        )
        assertEquals(null, X10DeviceAgentPolicy.parseMissionCommand("Открой настройки"))
    }

    @Test
    fun rejectsUnsafeAmbiguousOrOversizedMissionTargets() {
        assertEquals(null, X10DeviceAgentPolicy.parseMissionTargets(""))
        assertEquals(null, X10DeviceAgentPolicy.parseMissionTargets("A | B | C | D"))
        assertEquals(null, X10DeviceAgentPolicy.parseMissionTargets("Settings | settings"))
        assertEquals(null, X10DeviceAgentPolicy.parseMissionTargets("Settings | Оплатить"))
        assertEquals(null, X10DeviceAgentPolicy.parseMissionTargets("Settings | Пароль"))
    }

    @Test
    fun resolvesOnlyOneExactEnabledClickableControl() {
        val control = DeviceControl("Продолжить", "Button", "sample.app", true, true, "0,0,100,40")
        val result = X10DeviceAgentPolicy.resolveTarget("  ПРОДОЛЖИТЬ  ", listOf(control))
        assertTrue(result is TargetResolution.Found)
        assertEquals(control, (result as TargetResolution.Found).control)
    }

    @Test
    fun refusesMissingDisabledAndAmbiguousTargets() {
        val enabled = DeviceControl("Продолжить", "Button", "sample.app", true, true, "0,0,100,40")
        val disabled = DeviceControl("Далее", "Button", "sample.app", false, true, "0,40,100,40")
        assertTrue(X10DeviceAgentPolicy.resolveTarget("Нет", listOf(enabled)) is TargetResolution.NotFound)
        assertTrue(X10DeviceAgentPolicy.resolveTarget("Далее", listOf(disabled)) is TargetResolution.NotFound)
        assertTrue(X10DeviceAgentPolicy.resolveTarget("Продолжить", listOf(enabled, enabled)) is TargetResolution.Ambiguous)
    }

    @Test
    fun supportsEnglishTapOnThePhrase() {
        assertEquals("Continue", X10DeviceAgentPolicy.parseTapCommand("tap on the Continue"))
    }

    @Test
    fun fingerprintsIncludeAppAndVisibleControlState() {
        val control = DeviceControl("Continue", "Button", "sample.app", true, true, "0,0,100,40")
        val baseline = X10DeviceAgentPolicy.screenFingerprint("sample.app", listOf(control))
        assertEquals(baseline, X10DeviceAgentPolicy.screenFingerprint("sample.app", listOf(control)))
        assertFalse(baseline == X10DeviceAgentPolicy.screenFingerprint("other.app", listOf(control)))
        assertFalse(baseline == X10DeviceAgentPolicy.screenFingerprint("sample.app", listOf(control.copy(label = "Cancel"))))
    }

    @Test
    fun blocksHighRiskAndSensitiveTargets() {
        val labels = listOf("Оплатить", "Удалить", "Отправить", "Confirm", "Разрешить", "Accept", "Cancel", "Reset", "Log out", "OK")
        for (label in labels) {
            assertTrue(X10DeviceAgentPolicy.resolveTarget(
                label,
                listOf(DeviceControl(label, "Button", "sample.app", true, true, "0,0,100,40"))
            ) is TargetResolution.Blocked)
        }
        assertFalse(X10DeviceAgentPolicy.isHighRiskLabel("Book now"))
        assertFalse(X10DeviceAgentPolicy.containsSensitiveContent("Продолжить"))
        assertTrue(X10DeviceAgentPolicy.containsSensitiveContent("Пароль"))
        assertTrue(X10DeviceAgentPolicy.containsSensitiveContent("user@example.com"))
    }
}
