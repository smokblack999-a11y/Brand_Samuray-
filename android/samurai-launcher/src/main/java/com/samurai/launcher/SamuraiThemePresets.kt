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
        Palette("indigo", "Indigo", SamuraiTheme(background = 0xFF1B2040.toInt(),
            surface = 0xFF252D55.toInt(), raised = 0xFF344174.toInt(),
            accent = 0xFF8495FF.toInt(), accentDeep = 0xFF4A5BC4.toInt(),
            text = 0xFFF4F5FF.toInt(), muted = 0xFFB8C0E8.toInt()),
            SamuraiTheme(background = 0xFF090F27.toInt(), surface = 0xFF121C3B.toInt(),
                raised = 0xFF1D2A52.toInt(), accent = 0xFFA2ADFF.toInt(),
                accentDeep = 0xFF5268E8.toInt(), text = 0xFFF8F8FF.toInt(),
                muted = 0xFFB3BDEB.toInt())),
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
                muted = 0xFFD7C095.toInt())),
        Palette("solar", "Solar", SamuraiTheme(background = 0xFF24190B.toInt(),
            surface = 0xFF34240E.toInt(), raised = 0xFF4A3212.toInt(),
            accent = 0xFFFFD166.toInt(), accentDeep = 0xFFB87816.toInt(),
            text = 0xFFFFF8E8.toInt(), muted = 0xFFD5C39D.toInt()),
            SamuraiTheme(background = 0xFF170F05.toInt(), surface = 0xFF291A08.toInt(),
                raised = 0xFF3D290D.toInt(), accent = 0xFFFFDF82.toInt(),
                accentDeep = 0xFFD18B22.toInt(), text = 0xFFFFFAEF.toInt(),
                muted = 0xFFD8C69F.toInt())),
        Palette("arctic", "Arctic", SamuraiTheme(background = 0xFF101E2A.toInt(),
            surface = 0xFF192D3D.toInt(), raised = 0xFF25445A.toInt(),
            accent = 0xFF79D7FF.toInt(), accentDeep = 0xFF237FA8.toInt(),
            text = 0xFFF2FAFF.toInt(), muted = 0xFFB7CFDD.toInt()),
            SamuraiTheme(background = 0xFF091521.toInt(), surface = 0xFF112538.toInt(),
                raised = 0xFF1B3A52.toInt(), accent = 0xFF91E1FF.toInt(),
                accentDeep = 0xFF2A91BB.toInt(), text = 0xFFF6FCFF.toInt(),
                muted = 0xFFBED6E3.toInt())),
        Palette("neon", "Neon", SamuraiTheme(background = 0xFF130F1C.toInt(),
            surface = 0xFF21182F.toInt(), raised = 0xFF352348.toInt(),
            accent = 0xFFA6FF4D.toInt(), accentDeep = 0xFF65A91C.toInt(),
            text = 0xFFFAF7FF.toInt(), muted = 0xFFC8BDD9.toInt()),
            SamuraiTheme(background = 0xFF0B0812.toInt(), surface = 0xFF181124.toInt(),
                raised = 0xFF291A3C.toInt(), accent = 0xFFB7FF69.toInt(),
                accentDeep = 0xFF6EA923.toInt(), text = 0xFFFFFCFF.toInt(),
                muted = 0xFFCBBFE0.toInt()))    )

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
