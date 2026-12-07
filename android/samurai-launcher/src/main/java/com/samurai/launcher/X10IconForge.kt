package com.samurai.launcher

import android.graphics.drawable.GradientDrawable
import android.widget.ImageView

object X10IconForge {
    fun apply(image: ImageView, theme: SamuraiTheme, style: String, density: Float) {
        image.background = GradientDrawable().apply {
            setColor(theme.raised)
            setStroke((density).toInt().coerceAtLeast(1), theme.accentDeep)
            cornerRadius = when (style) {
                "circle" -> 999f
                "square" -> 0f
                else -> 18f * density
            }
        }
        val inset = (5 * density).toInt()
        image.setPadding(inset, inset, inset, inset)
        image.clipToOutline = style != "square"
    }
}
