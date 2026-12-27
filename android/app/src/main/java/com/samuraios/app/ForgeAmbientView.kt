package com.samuraios.app

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.Shader
import android.view.View
import kotlin.math.max

/** Cinematic HUD layer for the SAMURAI X command cover. */
class ForgeAmbientView(context: Context, private val accent: Int) : View(context) {
    private val prefs = context.getSharedPreferences("samurai_launcher", Context.MODE_PRIVATE)
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private var phase = 0f
    private val density = resources.displayMetrics.density

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return

        val enabled = prefs.getBoolean("forge_motion", true)
        val profile = prefs.getString("forge_profile", "BALANCED") ?: "BALANCED"
        val lowPower = profile == "PERFORMANCE"
        val t = phase
        val edge = max(1.2f, density * 1.25f)

        // Soft reactor bloom in the upper-right corner.
        paint.style = Paint.Style.FILL
        paint.shader = RadialGradient(w * 0.88f, h * 0.12f, h * 0.9f,
            intArrayOf(((if (lowPower) 25 else 42) shl 24) or (accent and 0x00FFFFFF),
                0x00000000), null, Shader.TileMode.CLAMP)
        canvas.drawRect(0f, 0f, w, h, paint)
        paint.shader = null

        // Offset technical grid, intentionally faint.
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = density * 0.55f
        paint.color = 0x1E9CC7D8
        val step = 24f * density
        var x = (t * step * 2f) % step
        while (x < w) {
            canvas.drawLine(x, 0f, x, h, paint)
            x += step
        }
        var yGrid = (t * step * 1.4f) % step
        while (yGrid < h) {
            canvas.drawLine(0f, yGrid, w, yGrid, paint)
            yGrid += step
        }

        // Moving scan beam with a restrained luminous core.
        val beamY = (t * 1.35f % 1f) * h
        paint.style = Paint.Style.FILL
        paint.color = ((if (lowPower) 28 else 46) shl 24) or (accent and 0x00FFFFFF)
        canvas.drawRect(0f, beamY, w, beamY + max(1f, h * 0.018f), paint)
        paint.color = ((if (lowPower) 42 else 78) shl 24) or (accent and 0x00FFFFFF)
        canvas.drawRect(0f, beamY, w, beamY + max(1f, h * 0.003f), paint)

        // Precision corner brackets and short calibration teeth.
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = edge
        paint.strokeCap = Paint.Cap.SQUARE
        paint.color = 0xAAFFFFFF.toInt()
        val inset = 12f * density
        val arm = 19f * density
        val path = Path().apply {
            moveTo(inset, inset + arm); lineTo(inset, inset); lineTo(inset + arm, inset)
            moveTo(w - inset - arm, inset); lineTo(w - inset, inset); lineTo(w - inset, inset + arm)
            moveTo(inset, h - inset - arm); lineTo(inset, h - inset); lineTo(inset + arm, h - inset)
            moveTo(w - inset - arm, h - inset); lineTo(w - inset, h - inset); lineTo(w - inset, h - inset - arm)
        }
        canvas.drawPath(path, paint)
        paint.strokeWidth = density
        paint.color = ((if (lowPower) 55 else 85) shl 24) or (accent and 0x00FFFFFF)
        for (i in 0..8) {
            val tickX = inset + i * ((w - inset * 2f) / 8f)
            canvas.drawLine(tickX, inset, tickX, inset + if (i % 2 == 0) 5f * density else 2f * density, paint)
        }

        // A partial targeting reticle, kept clear of the hero text area.
        val cx = w - 38f * density
        val cy = h - 34f * density
        val radius = 16f * density
        paint.color = ((if (lowPower) 48 else 88) shl 24) or (accent and 0x00FFFFFF)
        paint.strokeWidth = density
        canvas.drawCircle(cx, cy, radius, paint)
        canvas.drawArc(cx - radius - 5f * density, cy - radius - 5f * density,
            cx + radius + 5f * density, cy + radius + 5f * density,
            -35f + t * 300f, 72f, false, paint)
        canvas.drawLine(cx - 4f * density, cy, cx + 4f * density, cy, paint)
        canvas.drawLine(cx, cy - 4f * density, cx, cy + 4f * density, paint)

        if (enabled && isAttachedToWindow) {
            val stepPhase = when (profile) {
                "QUALITY" -> 0.012f
                "PERFORMANCE" -> 0.004f
                else -> 0.008f
            }
            phase = (phase + stepPhase) % 1f
            postInvalidateDelayed(when (profile) {
                "QUALITY" -> 32L
                "PERFORMANCE" -> 85L
                else -> 50L
            })
        }
    }
}
