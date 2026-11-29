package com.samurai.whatsapp

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ThemeFontSettingsTest {
    private val context: Context
        get() = ApplicationProvider.getApplicationContext()

    @Before
    fun setUp() = ThemeFontSettings.clearForTest(context)

    @After
    fun tearDown() = ThemeFontSettings.clearForTest(context)

    @Test
    fun defaultsToObsidianAndStandardFontScale() {
        assertEquals(SamuraiTheme.OBSIDIAN, ThemeFontSettings.theme(context))
        assertEquals(1.0f, ThemeFontSettings.fontScale(context), 0.001f)
    }

    @Test
    fun themeSelectionPersists() {
        ThemeFontSettings.setTheme(context, SamuraiTheme.CRIMSON)
        assertEquals(SamuraiTheme.CRIMSON, ThemeFontSettings.theme(context))
        assertEquals(0xFFFF3858.toInt(), ThemeFontSettings.palette(context).accent)
    }

    @Test
    fun fontScalePersistsWithinSupportedBounds() {
        ThemeFontSettings.setFontScale(context, 1.2f)
        assertEquals(1.2f, ThemeFontSettings.fontScale(context), 0.001f)
    }

    @Test
    fun rejectsUnsupportedFontScales() {
        assertTrue(runCatching { ThemeFontSettings.setFontScale(context, 1.5f) }.isFailure)
        assertTrue(runCatching { ThemeFontSettings.setFontScale(context, 0.5f) }.isFailure)
    }

    @Test
    fun themePaletteIsNotEmpty() {
        for (theme in SamuraiTheme.values()) {
            ThemeFontSettings.setTheme(context, theme)
            val palette = ThemeFontSettings.palette(context)
            assertTrue(palette.accent != palette.background)
            assertTrue(palette.text != palette.background)
        }
    }
}
