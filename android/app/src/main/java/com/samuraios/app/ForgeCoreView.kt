package com.samuraios.app

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.view.View
import kotlin.math.cos
import kotlin.math.sin

/**
 * Lightweight cinematic reactor for the SAMURAI X home command deck.
 * Uses Canvas primitives and bounded frame pacing; no external assets or GPU loop.
 */
class ForgeCoreView(context: Context, private val themeAccent: Int) : View(context) {
    private val prefs = context.getSharedPreferences("samurai_launcher", Context.MODE_PRIVATE)
    private val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
    }
    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val linePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
    }
    private var phase = 0f
    private val bounds = RectF()
    private val accent: Int
        get() = if (prefs.getString("theme", "OBSIDIAN") == "CUSTOM") {
            runCatching { Color.parseColor(prefs.getString("custom_accent", "#41BEFF")) }.getOrDefault(themeAccent)
        } else themeAccent

    private fun profile() = prefs.getString("forge_profile", "BALANCED") ?: "BALANCED"

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return
        val cx = w * 0.5f
        val cy = h * 0.5f
        val scale = minOf(w, h) * 0.43f
        val color = accent
        val quality = profile()
        val motion = prefs.getBoolean("forge_motion", true)
        val speed = when (quality) { "QUALITY" -> 1.25f; "PERFORMANCE" -> 0.55f; else -> 0.85f }
        val particleCount = when (quality) { "QUALITY" -> 22; "PERFORMANCE" -> 7; else -> 13 }

        canvas.save()
        canvas.translate(cx, cy)

        // Ambient halo and dark metallic base.
        fillPaint.shader = RadialGradient(0f, 0f, scale * 1.18f,
            intArrayOf(withAlpha(color, 62), withAlpha(color, 13), Color.TRANSPARENT),
            floatArrayOf(0f, 0.56f, 1f), Shader.TileMode.CLAMP)
        canvas.drawCircle(0f, 0f, scale * 1.18f, fillPaint)
        fillPaint.shader = null
        fillPaint.color = Color.rgb(10, 19, 31)
        canvas.drawCircle(0f, 0f, scale * 0.70f, fillPaint)
        fillPaint.color = Color.rgb(26, 43, 59)
        canvas.drawCircle(0f, 0f, scale * 0.60f, fillPaint)

        // Layered orbital rails.
        val rotation = phase
        for (i in 0..2) {
            val radius = scale * (0.78f + i * 0.115f)
            ringPaint.strokeWidth = scale * (if (i == 1) 0.035f else 0.018f)
            ringPaint.color = when (i) { 1 -> withAlpha(color, 210); else -> 0x887F9EB8.toInt() }
            bounds.set(-radius, -radius * (0.55f + i * 0.08f), radius, radius * (0.55f + i * 0.08f))
            canvas.save()
            canvas.rotate(rotation * (if (i == 1) -1.4f else 0.55f) + i * 31f)
            canvas.drawArc(bounds, 18f + i * 37f, 292f - i * 25f, false, ringPaint)
            canvas.restore()
        }

        // Segmented energy ring.
        ringPaint.strokeWidth = scale * 0.055f
        ringPaint.color = withAlpha(color, 225)
        bounds.set(-scale * 0.73f, -scale * 0.73f, scale * 0.73f, scale * 0.73f)
        canvas.drawArc(bounds, rotation * 1.7f, 78f, false, ringPaint)
        canvas.drawArc(bounds, 180f - rotation * 1.1f, 54f, false, ringPaint)

        // Orbiting particles are deterministic and cheap to render.
        fillPaint.color = Color.WHITE
        for (i in 0 until particleCount) {
            val angle = (i * 137.5f + rotation * (if (i % 2 == 0) 1f else -0.7f)) * Math.PI / 180.0
            val radius = scale * (0.83f + (i % 4) * 0.075f)
            val x = cos(angle).toFloat() * radius
            val y = sin(angle).toFloat() * radius * 0.62f
            fillPaint.color = if (i % 3 == 0) Color.WHITE else withAlpha(color, 185)
            canvas.drawCircle(x, y, scale * (if (i % 5 == 0) 0.025f else 0.012f), fillPaint)
        }

        // Central faceted reactor.
        fillPaint.shader = RadialGradient(-scale * 0.13f, -scale * 0.18f, scale * 0.55f,
            intArrayOf(Color.rgb(230, 249, 255), color, Color.rgb(8, 25, 42)),
            floatArrayOf(0f, 0.24f, 1f), Shader.TileMode.CLAMP)
        canvas.drawCircle(0f, 0f, scale * 0.48f, fillPaint)
        fillPaint.shader = null
        val hex = Path()
        for (i in 0..5) {
            val a = (i * 60f - 30f + rotation * 0.22f) * Math.PI / 180.0
            val x = cos(a).toFloat() * scale * 0.34f
            val y = sin(a).toFloat() * scale * 0.34f
            if (i == 0) hex.moveTo(x, y) else hex.lineTo(x, y)
        }
        hex.close()
        fillPaint.color = Color.rgb(8, 21, 34)
        canvas.drawPath(hex, fillPaint)
        linePaint.color = withAlpha(color, 245)
        linePaint.strokeWidth = scale * 0.025f
        canvas.drawPath(hex, linePaint)
        fillPaint.shader = RadialGradient(0f, 0f, scale * 0.23f,
            intArrayOf(Color.WHITE, color, withAlpha(color, 0)), null, Shader.TileMode.CLAMP)
        canvas.drawCircle(0f, 0f, scale * 0.23f, fillPaint)
        fillPaint.shader = null

        // Fine calibration marks around the perimeter.
        linePaint.color = 0x887F9EB8.toInt()
        linePaint.strokeWidth = scale * 0.012f
        for (i in 0 until 48) {
            val a = i * Math.PI / 24.0
            val inner = scale * if (i % 4 == 0) 1.00f else 1.045f
            val outer = scale * 1.09f
            canvas.drawLine(cos(a).toFloat() * inner, sin(a).toFloat() * inner,
                cos(a).toFloat() * outer, sin(a).toFloat() * outer, linePaint)
        }
        canvas.restore()

        if (motion && isAttachedToWindow) {
            phase = (phase + speed) % 360f
            postInvalidateDelayed(when (quality) { "QUALITY" -> 25L; "PERFORMANCE" -> 70L; else -> 40L })
        }
    }

    private fun withAlpha(color: Int, alpha: Int): Int =
        (color and 0x00FFFFFF) or (alpha.coerceIn(0, 255) shl 24)
}
