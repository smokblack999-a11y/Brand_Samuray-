package com.samuraios.app

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.view.View
import kotlin.math.max

/** Subtle animated scanline and corner-energy overlay for the main command cover. */
class ForgeAmbientView(context: Context, private val accent: Int) : View(context) {
    private val prefs = context.getSharedPreferences("samurai_launcher", Context.MODE_PRIVATE)
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private var phase = 0f

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return
        val enabled = prefs.getBoolean("forge_motion", true)
        val profile = prefs.getString("forge_profile", "BALANCED") ?: "BALANCED"
        val alpha = if (profile == "PERFORMANCE") 42 else 72
        val y = (phase % 1f) * h

        // Moving, low-opacity scan beam.
        paint.style = Paint.Style.FILL
        paint.color = (alpha shl 24) or (accent and 0x00FFFFFF)
        canvas.drawRect(0f, y, w, y + max(1f, h * 0.012f), paint)

        // Technical corner brackets; avoid covering the title or controls.
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = max(1.2f, resources.displayMetrics.density * 1.3f)
        paint.color = (155 shl 24) or (accent and 0x00FFFFFF)
        val inset = resources.displayMetrics.density * 12f
        val arm = resources.displayMetrics.density * 18f
        val path = Path().apply {
            moveTo(inset, inset + arm); lineTo(inset, inset); lineTo(inset + arm, inset)
            moveTo(w - inset - arm, inset); lineTo(w - inset, inset); lineTo(w - inset, inset + arm)
            moveTo(inset, h - inset - arm); lineTo(inset, h - inset); lineTo(inset + arm, h - inset)
            moveTo(w - inset - arm, h - inset); lineTo(w - inset, h - inset); lineTo(w - inset, h - inset - arm)
        }
        canvas.drawPath(path, paint)

        if (enabled && isAttachedToWindow) {
            val step = when (profile) { "QUALITY" -> 0.012f; "PERFORMANCE" -> 0.004f; else -> 0.008f }
            phase = (phase + step) % 1f
            postInvalidateDelayed(if (profile == "QUALITY") 32L else if (profile == "PERFORMANCE") 85L else 50L)
        }
    }
}
