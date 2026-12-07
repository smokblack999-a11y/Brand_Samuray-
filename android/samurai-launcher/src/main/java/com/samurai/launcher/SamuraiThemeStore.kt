package com.samurai.launcher

import android.content.Context
import android.graphics.BitmapFactory
import android.graphics.Bitmap
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.LayerDrawable
import android.graphics.drawable.ColorDrawable
import android.net.Uri
import org.json.JSONObject

data class SamuraiTheme(
    val background: Int = 0xFF232628.toInt(),
    val surface: Int = 0xFF2D3133.toInt(),
    val raised: Int = 0xFF383C3E.toInt(),
    val accent: Int = 0xFFFF6A00.toInt(),
    val accentDeep: Int = 0xFFB13900.toInt(),
    val text: Int = 0xFFF6F3ED.toInt(),
    val muted: Int = 0xFFB1ABA2.toInt(),
    val radiusDp: Int = 14,
    val language: String = "ru",
    val wallpaperUri: String = "",
    val buttonImageUri: String = "",
    val paletteId: String = "graphite",
    val toneMode: String = "normal",
    val wallpaperDim: Int = 60
)

object SamuraiThemeColors {
    fun isValidHex(raw: String): Boolean {
        val normalized = raw.trim().removePrefix("#")
        return normalized.matches(Regex("^(?:[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$"))
    }

    fun parseHex(raw: String, fallback: Int): Int {
        val normalized = raw.trim().removePrefix("#")
        if (!normalized.matches(Regex("^(?:[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$"))) return fallback
        val argb = if (normalized.length == 6) "FF$normalized" else normalized
        return argb.toLongOrNull(16)?.toInt() ?: fallback
    }

    fun toHex(color: Int): String = String.format("#%06X", 0xFFFFFF and color)
}

class SamuraiThemeStore(context: Context) {
    private val appContext = context.applicationContext
    private val prefs = appContext.getSharedPreferences("samurai_x10_theme_v1", Context.MODE_PRIVATE)

    fun load(): SamuraiTheme = SamuraiTheme(
        background = prefs.getInt("background", 0xFF232628.toInt()),
        surface = prefs.getInt("surface", 0xFF2D3133.toInt()),
        raised = prefs.getInt("raised", 0xFF383C3E.toInt()),
        accent = prefs.getInt("accent", 0xFFFF6A00.toInt()),
        accentDeep = prefs.getInt("accent_deep", 0xFFB13900.toInt()),
        text = prefs.getInt("text", 0xFFF6F3ED.toInt()),
        muted = prefs.getInt("muted", 0xFFB1ABA2.toInt()),
        radiusDp = prefs.getInt("radius", 14).coerceIn(4, 30),
        language = prefs.getString("language", "ru") ?: "ru",
        wallpaperUri = prefs.getString("wallpaper_uri", "") ?: "",
        buttonImageUri = prefs.getString("button_image_uri", "") ?: "",
        paletteId = prefs.getString("palette_id", "graphite") ?: "graphite",
        toneMode = prefs.getString("tone_mode", "normal") ?: "normal",
        wallpaperDim = prefs.getInt("wallpaper_dim", 60).coerceIn(0, 90)
    )

    fun save(theme: SamuraiTheme) {
        prefs.edit()
            .putInt("background", theme.background)
            .putInt("surface", theme.surface)
            .putInt("raised", theme.raised)
            .putInt("accent", theme.accent)
            .putInt("accent_deep", theme.accentDeep)
            .putInt("text", theme.text)
            .putInt("muted", theme.muted)
            .putInt("radius", theme.radiusDp.coerceIn(4, 30))
            .putString("language", theme.language)
            .putString("wallpaper_uri", theme.wallpaperUri)
            .putString("button_image_uri", theme.buttonImageUri)
            .putString("palette_id", theme.paletteId)
            .putString("tone_mode", if (theme.toneMode == "deep") "deep" else "normal")
            .putInt("wallpaper_dim", theme.wallpaperDim.coerceIn(0, 90))
            .apply()
    }

    fun autoToneEnabled(): Boolean = prefs.getBoolean("auto_tone", false)

    fun setAutoToneEnabled(enabled: Boolean) {
        prefs.edit().putBoolean("auto_tone", enabled).apply()
    }

    fun loadForDisplay(hour: Int = java.util.Calendar.getInstance().get(java.util.Calendar.HOUR_OF_DAY)): SamuraiTheme {
        val base = load()
        if (!autoToneEnabled()) return base
        return SamuraiThemePresets.apply(base, base.paletteId, SamuraiThemeSchedule.toneForHour(hour))
    }

    fun saveProfile(slot: Int, name: String, theme: SamuraiTheme): Boolean {
        if (slot !in 1..5) return false
        val safeName = name.trim().take(24)
        if (safeName.isBlank()) return false
        val data = JSONObject().apply {
            put("name", safeName)
            put("background", theme.background); put("surface", theme.surface)
            put("raised", theme.raised); put("accent", theme.accent)
            put("accentDeep", theme.accentDeep); put("text", theme.text)
            put("muted", theme.muted); put("radiusDp", theme.radiusDp)
            put("language", theme.language); put("wallpaperUri", theme.wallpaperUri)
            put("buttonImageUri", theme.buttonImageUri); put("paletteId", theme.paletteId)
            put("toneMode", theme.toneMode); put("wallpaperDim", theme.wallpaperDim)
        }
        prefs.edit().putString("profile_$slot", data.toString()).apply()
        return true
    }

    fun loadProfile(slot: Int): Pair<String, SamuraiTheme>? {
        if (slot !in 1..5) return null
        val raw = prefs.getString("profile_$slot", null) ?: return null
        return runCatching {
            val data = JSONObject(raw)
            val saved = SamuraiTheme(
                background = data.optInt("background", 0xFF232628.toInt()),
                surface = data.optInt("surface", 0xFF2D3133.toInt()),
                raised = data.optInt("raised", 0xFF383C3E.toInt()),
                accent = data.optInt("accent", 0xFFFF6A00.toInt()),
                accentDeep = data.optInt("accentDeep", 0xFFB13900.toInt()),
                text = data.optInt("text", 0xFFF6F3ED.toInt()),
                muted = data.optInt("muted", 0xFFB1ABA2.toInt()),
                radiusDp = data.optInt("radiusDp", 14).coerceIn(4, 30),
                language = data.optString("language", "ru"),
                wallpaperUri = data.optString("wallpaperUri", ""),
                buttonImageUri = data.optString("buttonImageUri", ""),
                paletteId = data.optString("paletteId", "graphite"),
                toneMode = if (data.optString("toneMode") == "deep") "deep" else "normal",
                wallpaperDim = data.optInt("wallpaperDim", 60).coerceIn(0, 90)
            )
            data.optString("name", "Profile") to saved
        }.getOrNull()
    }

    fun deleteProfile(slot: Int): Boolean {
        if (slot !in 1..5 || !prefs.contains("profile_$slot")) return false
        return prefs.edit().remove("profile_$slot").commit()
    }

    fun saveButtonImage(buttonId: String, uri: String) {
        val safeId = buttonId.lowercase().filter { it.isLetterOrDigit() || it == '_' }
        prefs.edit().putString("button_image_$safeId", uri).apply()
    }

    fun clearButtonImages() {
        val editor = prefs.edit()
        prefs.all.keys.filter { it.startsWith("button_image_") }.forEach(editor::remove)
        editor.apply()
    }

    fun buttonBackground(context: Context, theme: SamuraiTheme, buttonId: String = "all"): Drawable {
        val fallback = GradientDrawable().apply {
            setColor(theme.raised)
            cornerRadius = dp(context, theme.radiusDp).toFloat()
            setStroke(dp(context, 1), theme.accentDeep)
        }
        val safeId = buttonId.lowercase().filter { it.isLetterOrDigit() || it == '_' }
        val imageUri = prefs.getString("button_image_$safeId", null)?.takeIf { it.isNotBlank() }
            ?: theme.buttonImageUri
        if (imageUri.isBlank()) return fallback
        val image = decodeSampled(context, imageUri) ?: return fallback
        val bitmap = BitmapDrawable(context.resources, image).apply {
            gravity = android.view.Gravity.FILL
        }
        val tint = GradientDrawable().apply {
            setColor(0x66212629)
            cornerRadius = dp(context, theme.radiusDp).toFloat()
            setStroke(dp(context, 1), theme.accent)
        }
        return LayerDrawable(arrayOf(bitmap, tint)).apply {
            setLayerInset(1, 0, 0, 0, 0)
        }
    }

    fun wallpaper(context: Context, theme: SamuraiTheme): Drawable? {
        if (theme.wallpaperUri.isBlank()) return null
        val image = decodeSampled(context, theme.wallpaperUri) ?: return null
        val bitmap = BitmapDrawable(context.resources, image).apply {
            gravity = android.view.Gravity.FILL
        }
        val alpha = (theme.wallpaperDim.coerceIn(0, 90) * 255 / 100) shl 24
        val overlay = ColorDrawable(alpha)
        return LayerDrawable(arrayOf(bitmap, overlay))
    }

    private fun decodeSampled(context: Context, rawUri: String): Bitmap? = runCatching {
        val uri = Uri.parse(rawUri)
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        context.contentResolver.openInputStream(uri)?.use {
            BitmapFactory.decodeStream(it, null, bounds)
        }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return@runCatching null
        val largest = maxOf(bounds.outWidth, bounds.outHeight)
        val sample = Integer.highestOneBit(maxOf(1, largest / 2048)).coerceAtLeast(1)
        val options = BitmapFactory.Options().apply { inSampleSize = sample }
        context.contentResolver.openInputStream(uri)?.use {
            BitmapFactory.decodeStream(it, null, options)
        }
    }.getOrNull()

    private fun dp(context: Context, value: Int): Int =
        (value * context.resources.displayMetrics.density).toInt()
}

internal object SamuraiThemeSchedule {
    fun toneForHour(hour: Int): String = if (hour in 7..18) "normal" else "deep"
}
