package com.samurai.launcher

import android.content.Context
import android.graphics.BitmapFactory
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.LayerDrawable
import android.graphics.drawable.ColorDrawable
import android.net.Uri

data class SamuraiTheme(
    val background: Int = Color.rgb(35, 38, 40),
    val surface: Int = Color.rgb(45, 49, 51),
    val raised: Int = Color.rgb(56, 60, 62),
    val accent: Int = Color.rgb(255, 106, 0),
    val accentDeep: Int = Color.rgb(177, 57, 0),
    val text: Int = Color.rgb(246, 243, 237),
    val muted: Int = Color.rgb(177, 171, 162),
    val radiusDp: Int = 14,
    val language: String = "ru",
    val wallpaperUri: String = "",
    val buttonImageUri: String = ""
)

object SamuraiThemeColors {
    fun isValidHex(raw: String): Boolean {
        val normalized = raw.trim().removePrefix("#")
        return (normalized.length == 6 || normalized.length == 8) &&
            runCatching { Color.parseColor("#$normalized") }.isSuccess
    }

    fun parseHex(raw: String, fallback: Int): Int {
        val normalized = raw.trim().removePrefix("#")
        if (normalized.length != 6 && normalized.length != 8) return fallback
        return runCatching { Color.parseColor("#$normalized") }.getOrDefault(fallback)
    }

    fun toHex(color: Int): String = String.format("#%06X", 0xFFFFFF and color)
}

class SamuraiThemeStore(context: Context) {
    private val appContext = context.applicationContext
    private val prefs = appContext.getSharedPreferences("samurai_x10_theme_v1", Context.MODE_PRIVATE)

    fun load(): SamuraiTheme = SamuraiTheme(
        background = prefs.getInt("background", Color.rgb(35, 38, 40)),
        surface = prefs.getInt("surface", Color.rgb(45, 49, 51)),
        raised = prefs.getInt("raised", Color.rgb(56, 60, 62)),
        accent = prefs.getInt("accent", Color.rgb(255, 106, 0)),
        accentDeep = prefs.getInt("accent_deep", Color.rgb(177, 57, 0)),
        text = prefs.getInt("text", Color.rgb(246, 243, 237)),
        muted = prefs.getInt("muted", Color.rgb(177, 171, 162)),
        radiusDp = prefs.getInt("radius", 14).coerceIn(4, 30),
        language = prefs.getString("language", "ru") ?: "ru",
        wallpaperUri = prefs.getString("wallpaper_uri", "") ?: "",
        buttonImageUri = prefs.getString("button_image_uri", "") ?: ""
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
            .apply()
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
        val overlay = ColorDrawable(0x99000000.toInt())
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
