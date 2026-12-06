package com.samurai.launcher

/**
 * Built-in X10 palette library. Each family has two deliberately tuned tone sets:
 * NORMAL is balanced; DEEP uses denser surfaces and stronger accent separation.
 */
internal object SamuraiThemePresets {
    data class Palette(val id: String, val name: String, val normal: SamuraiTheme, val deep: SamuraiTheme)

    val all: List<Palette> = listOf(
        Palette("graphite", "Graphite", SamuraiTheme(),
            SamuraiTheme(background = 0xFF101416.toInt(), surface = 0xFF171D20.toInt(),
                raised = 0xFF222B2F.toInt(), accent = 0xFFFF7A1A.toInt(),
                accentDeep = 0xFFC34B0B.toInt(), text = 0xFFFFF7EF.toInt(),
                muted = 0xFFABB7B8.toInt())),
        Palette("ocean", "Ocean", SamuraiTheme(background = 0xFF17242B.toInt(),
            surface = 0xFF20343F.toInt(), raised = 0xFF2A4654.toInt(),
            accent = 0xFF36B8D8.toInt(), accentDeep = 0xFF167D9A.toInt(),
            text = 0xFFF1FAFC.toInt(), muted = 0xFFAEC5CE.toInt()),
            SamuraiTheme(background = 0xFF07151E.toInt(), surface = 0xFF0D2431.toInt(),
                raised = 0xFF143647.toInt(), accent = 0xFF21D4F3.toInt(),
                accentDeep = 0xFF087F9D.toInt(), text = 0xFFF2FCFF.toInt(),
                muted = 0xFFA0C7D3.toInt())),
        Palette("emerald", "Emerald", SamuraiTheme(background = 0xFF17251F.toInt(),
            surface = 0xFF22372D.toInt(), raised = 0xFF2E483B.toInt(),
            accent = 0xFF55C98A.toInt(), accentDeep = 0xFF258252.toInt(),
            text = 0xFFF3FBF5.toInt(), muted = 0xFFB4C9BB.toInt()),
            SamuraiTheme(background = 0xFF081A13.toInt(), surface = 0xFF10271C.toInt(),
                raised = 0xFF193A29.toInt(), accent = 0xFF6BE6A4.toInt(),
                accentDeep = 0xFF1D965B.toInt(), text = 0xFFF1FFF6.toInt(),
                muted = 0xFFA5D0B7.toInt())),
        Palette("violet", "Violet", SamuraiTheme(background = 0xFF211D2B.toInt(),
            surface = 0xFF30283F.toInt(), raised = 0xFF403452.toInt(),
            accent = 0xFFB69AFF.toInt(), accentDeep = 0xFF7755BD.toInt(),
            text = 0xFFF8F4FF.toInt(), muted = 0xFFC2B8D2.toInt()),
            SamuraiTheme(background = 0xFF120D20.toInt(), surface = 0xFF1D1532.toInt(),
                raised = 0xFF2B1F49.toInt(), accent = 0xFFC7A7FF.toInt(),
                accentDeep = 0xFF8055D6.toInt(), text = 0xFFFCF9FF.toInt(),
                muted = 0xFFB9A9D9.toInt())),
        Palette("crimson", "Crimson", SamuraiTheme(background = 0xFF2A1D20.toInt(),
            surface = 0xFF3A272C.toInt(), raised = 0xFF503239.toInt(),
            accent = 0xFFFF7185.toInt(), accentDeep = 0xFFB63D55.toInt(),
            text = 0xFFFFF3F4.toInt(), muted = 0xFFD0B4B9.toInt()),
            SamuraiTheme(background = 0xFF1B0B10.toInt(), surface = 0xFF2A1119.toInt(),
                raised = 0xFF3D1823.toInt(), accent = 0xFFFF7894.toInt(),
                accentDeep = 0xFFCA3157.toInt(), text = 0xFFFFF7F8.toInt(),
                muted = 0xFFD7AAB5.toInt())),
        Palette("amber", "Amber", SamuraiTheme(background = 0xFF292318.toInt(),
            surface = 0xFF3A301F.toInt(), raised = 0xFF4D3D25.toInt(),
            accent = 0xFFFFC45C.toInt(), accentDeep = 0xFFB87919.toInt(),
            text = 0xFFFFF8E9.toInt(), muted = 0xFFD2C3A4.toInt()),
            SamuraiTheme(background = 0xFF191204.toInt(), surface = 0xFF291D08.toInt(),
                raised = 0xFF3D2A0D.toInt(), accent = 0xFFFFD16F.toInt(),
                accentDeep = 0xFFD18A1A.toInt(), text = 0xFFFFFAEF.toInt(),
                muted = 0xFFD7C095.toInt()))
    )

    fun indexOf(id: String): Int = all.indexOfFirst { it.id == id }.takeIf { it >= 0 } ?: 0

    fun apply(base: SamuraiTheme, paletteId: String, toneMode: String): SamuraiTheme {
        val palette = all.firstOrNull { it.id == paletteId } ?: all.first()
        val colors = if (toneMode == "deep") palette.deep else palette.normal
        return base.copy(
            background = colors.background,
            surface = colors.surface,
            raised = colors.raised,
            accent = colors.accent,
            accentDeep = colors.accentDeep,
            text = colors.text,
            muted = colors.muted,
            paletteId = palette.id,
            toneMode = if (toneMode == "deep") "deep" else "normal"
        )
    }
}
