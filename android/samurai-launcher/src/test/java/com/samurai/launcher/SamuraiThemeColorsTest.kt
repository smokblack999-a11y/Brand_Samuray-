package com.samurai.launcher

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class SamuraiThemeColorsTest {
    @Test
    fun parsesSixDigitHexColor() {
        assertEquals(0xFFFF6A00.toInt(), SamuraiThemeColors.parseHex("#FF6A00", 0))
    }

    @Test
    fun parsesEightDigitArgbColor() {
        assertEquals(0x80445566.toInt(), SamuraiThemeColors.parseHex("#80445566", 0))
    }

    @Test
    fun invalidColorReturnsFallbackWithoutCrashing() {
        assertEquals(0xFF010203.toInt(), SamuraiThemeColors.parseHex("not-a-color", 0xFF010203.toInt()))
    }

    @Test
    fun exportsColorAsSixDigitHex() {
        assertEquals("#FF6A00", SamuraiThemeColors.toHex(0xFFFF6A00.toInt()))
    }

    @Test
    fun defaultPaletteIsGraphiteAndToxicOrange() {
        val theme = SamuraiTheme()
        assertNotEquals(theme.background, theme.surface)
        assertEquals("#FF6A00", SamuraiThemeColors.toHex(theme.accent))
        assertEquals("#B13900", SamuraiThemeColors.toHex(theme.accentDeep))
    }
}
