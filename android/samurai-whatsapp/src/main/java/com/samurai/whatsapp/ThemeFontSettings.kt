package com.samurai.whatsapp

import android.content.Context

internal enum class SamuraiTheme(val id: String) {
    OBSIDIAN("obsidian"),
    CRIMSON("crimson"),
    ARCTIC("arctic");

    companion object {
        fun fromId(id: String): SamuraiTheme = values().firstOrNull { it.id == id } ?: OBSIDIAN
    }
}

internal data class ThemePalette(
    val background: Int,
    val surface: Int,
    val accent: Int,
    val text: Int,
    val muted: Int
)

internal object ThemeFontSettings {
    private const val PREFS = "samurai_theme_font_v1"
    private const val THEME_KEY = "theme"
    private const val FONT_SCALE_KEY = "font_scale"

    fun theme(context: Context): SamuraiTheme =
        SamuraiTheme.fromId(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(THEME_KEY, SamuraiTheme.OBSIDIAN.id) ?: SamuraiTheme.OBSIDIAN.id)

    fun setTheme(context: Context, theme: SamuraiTheme) {
        check(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(THEME_KEY, theme.id).commit()) {
            "Could not save theme setting"
        }
    }

    fun fontScale(context: Context): Float =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getFloat(FONT_SCALE_KEY, 1.0f).coerceIn(0.85f, 1.3f)

    fun setFontScale(context: Context, scale: Float) {
        require(scale in 0.85f..1.3f) { "Font scale must be between 0.85 and 1.3" }
        check(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putFloat(FONT_SCALE_KEY, scale).commit()) {
            "Could not save font scale"
        }
    }

    fun palette(context: Context): ThemePalette = when (theme(context)) {
        SamuraiTheme.OBSIDIAN -> ThemePalette(0xFF080D13.toInt(), 0xFF101923.toInt(), 0xFF00E68A.toInt(), 0xFFE3EAF0.toInt(), 0xFF9AA8B5.toInt())
        SamuraiTheme.CRIMSON -> ThemePalette(0xFF10080A.toInt(), 0xFF211116.toInt(), 0xFFFF3858.toInt(), 0xFFFFE8ED.toInt(), 0xFFB99CA4.toInt())
        SamuraiTheme.ARCTIC -> ThemePalette(0xFF07111A.toInt(), 0xFF102333.toInt(), 0xFF56C8FF.toInt(), 0xFFE6F5FF.toInt(), 0xFF9BB9CB.toInt())
    }

    internal fun clearForTest(context: Context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().commit()
    }
}
