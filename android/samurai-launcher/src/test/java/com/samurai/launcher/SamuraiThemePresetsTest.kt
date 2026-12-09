package com.samurai.launcher

import org.junit.Assert.*
import org.junit.Test

class SamuraiThemePresetsTest {
    @Test fun exposesTenFamiliesWithNormalAndDeepVariants() {
        assertEquals(10, SamuraiThemePresets.all.size)
        assertTrue(SamuraiThemePresets.all.all { it.normal.background != it.deep.background })
    }

    @Test fun deepIndigoUsesDistinctDarkBlueSurfacesAndCoolAccent() {
        val palette = SamuraiThemePresets.all.first { it.id == "indigo" }
        assertEquals(0xFF090F27.toInt(), palette.deep.background)
        assertEquals(0xFFA2ADFF.toInt(), palette.deep.accent)
        assertNotEquals(palette.normal.surface, palette.deep.surface)
    }
}
