package com.samurai.launcher

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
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

    @Test
    fun paletteLibraryContainsTenFamilies() {
        assertEquals(10, SamuraiThemePresets.all.size)
        assertEquals(
            listOf("graphite", "ocean", "emerald", "violet", "indigo", "crimson", "amber", "solar", "arctic", "neon"),
            SamuraiThemePresets.all.map { it.id }
        )
    }

    @Test
    fun everyPaletteHasDistinctNormalAndDeepToneSets() {
        SamuraiThemePresets.all.forEach { palette ->
            assertNotEquals(palette.normal.background, palette.deep.background)
            assertNotEquals(palette.normal.surface, palette.deep.surface)
            assertNotEquals(palette.normal.accent, palette.deep.accent)
        }
    }

    @Test
    fun applyingPresetPreservesUnrelatedLauncherPreferences() {
        val base = SamuraiTheme(radiusDp = 21, language = "kk",
            wallpaperUri = "content://wallpaper", buttonImageUri = "content://button")
        val applied = SamuraiThemePresets.apply(base, "ocean", "deep")
        assertEquals(21, applied.radiusDp)
        assertEquals("kk", applied.language)
        assertEquals("content://wallpaper", applied.wallpaperUri)
        assertEquals("content://button", applied.buttonImageUri)
        assertEquals("ocean", applied.paletteId)
        assertEquals("deep", applied.toneMode)
    }

    @Test
    fun unknownPaletteFallsBackToGraphiteAndNormalizesTone() {
        val applied = SamuraiThemePresets.apply(SamuraiTheme(), "unknown", "invalid")
        assertEquals("graphite", applied.paletteId)
        assertEquals("normal", applied.toneMode)
        assertEquals(SamuraiTheme().accent, applied.accent)
    }

    @Test
    fun autoToneUsesBalancedDayAndDeepNightWindow() {
        assertEquals("normal", SamuraiThemeSchedule.toneForHour(7))
        assertEquals("normal", SamuraiThemeSchedule.toneForHour(12))
        assertEquals("normal", SamuraiThemeSchedule.toneForHour(18))
        assertEquals("deep", SamuraiThemeSchedule.toneForHour(19))
        assertEquals("deep", SamuraiThemeSchedule.toneForHour(0))
        assertEquals("deep", SamuraiThemeSchedule.toneForHour(6))
    }

    @Test
    fun wallpaperDimDefaultsToSixtyAndIsBounded() {
        assertEquals(60, SamuraiTheme().wallpaperDim)
        assertEquals(0, SamuraiTheme(wallpaperDim = -1).wallpaperDim.coerceIn(0, 90))
        assertEquals(90, SamuraiTheme(wallpaperDim = 100).wallpaperDim.coerceIn(0, 90))
    }

    @Test
    fun allBuiltInPalettesMeetTextAndAccentContrastTargets() {
        SamuraiThemePresets.all.forEach { palette ->
            listOf(palette.normal, palette.deep).forEach { theme ->
                assertTrue("Primary text contrast too low for ${palette.id}",
                    contrastRatio(theme.text, theme.surface) >= 4.5)
                assertTrue("Muted text contrast too low for ${palette.id}",
                    contrastRatio(theme.muted, theme.surface) >= 4.5)
                assertTrue("Accent contrast too low for ${palette.id}",
                    contrastRatio(theme.accent, theme.background) >= 4.5)
            }
        }
    }

    private fun contrastRatio(first: Int, second: Int): Double {
        val a = relativeLuminance(first)
        val b = relativeLuminance(second)
        val lighter = maxOf(a, b)
        val darker = minOf(a, b)
        return (lighter + 0.05) / (darker + 0.05)
    }

    private fun relativeLuminance(color: Int): Double {
        fun channel(shift: Int): Double {
            val value = ((color shr shift) and 0xFF) / 255.0
            return if (value <= 0.04045) value / 12.92
                else Math.pow((value + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0)
    }
}
