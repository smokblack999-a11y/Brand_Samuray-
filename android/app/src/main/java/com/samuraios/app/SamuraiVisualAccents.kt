package com.samuraios.app

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.drawable.Drawable
import android.view.View
import kotlin.math.min

/** Custom forged frames and section sigils for the SAMURAI visual system. */
class SamuraiIconFrameDrawable(
    context: Context,
    private val accent: Int
) : Drawable() {
    private val density = context.resources.displayMetrics.density
    private val prefs = context.getSharedPreferences("samurai_launcher", Context.MODE_PRIVATE)
    private val p = Paint(Paint.ANTI_ALIAS_FLAG)
    private fun dp(v: Float) = v * density

    override fun draw(canvas: Canvas) {
        val b = bounds
        if (b.width() <= 0 || b.height() <= 0) return
        val w = b.width().toFloat()
        val h = b.height().toFloat()
        val style = prefs.getString("icon_frame_style", "KATANA") ?: "KATANA"
        val strength = prefs.getInt("icon_frame_strength", 82).coerceIn(0, 100) / 100f
        val inset = dp(1.5f)
        val r = RectF(inset, inset, w - inset, h - inset)
        val corner = min(w, h) * 0.22f
        val alpha = (70 + strength * 185).toInt().coerceIn(0, 255)
        val c = when (style) {
            "SHOGUN" -> 0xFFFFC56A.toInt()
            "VOID" -> 0xFF9D8CFF.toInt()
            "PRISM" -> 0xFF69E8FF.toInt()
            "AETHER" -> 0xFF8DFFE0.toInt()
            "TITANIUM" -> 0xFFB8CAD8.toInt()
            else -> accent
        }
        p.style = Paint.Style.FILL
        p.shader = LinearGradient(0f, 0f, w, h,
            intArrayOf(Color.argb((alpha * .20f).toInt(), c shr 16 and 255, c shr 8 and 255, c and 255),
                Color.argb((alpha * .05f).toInt(), 8, 18, 30),
                Color.argb((alpha * .30f).toInt(), c shr 16 and 255, c shr 8 and 255, c and 255)),
            null, Shader.TileMode.CLAMP)
        canvas.drawRoundRect(r, corner, corner, p)
        p.shader = null

        // Recessed outer lip and bright inner machined edge.
        p.style = Paint.Style.STROKE
        p.strokeWidth = dp(1.15f)
        p.color = Color.argb(alpha, 220, 239, 249)
        canvas.drawRoundRect(r, corner, corner, p)
        val inner = RectF(dp(3.5f), dp(3.5f), w - dp(3.5f), h - dp(3.5f))
        p.strokeWidth = dp(.8f)
        p.color = Color.argb((alpha * .62f).toInt(), Color.red(c), Color.green(c), Color.blue(c))
        canvas.drawRoundRect(inner, corner * .82f, corner * .82f, p)

        when (style) {
            "SHOGUN" -> drawCrest(canvas, w, h, c, alpha)
            "VOID" -> drawVoidCorners(canvas, w, h, c, alpha)
            "PRISM" -> drawPrismCuts(canvas, w, h, c, alpha)
            "AETHER" -> drawAether(canvas, w, h, c, alpha)
            "TITANIUM" -> drawTitanium(canvas, w, h, alpha)
            else -> drawKatana(canvas, w, h, c, alpha)
        }
    }

    private fun drawKatana(canvas: Canvas, w: Float, h: Float, c: Int, a: Int) {
        p.style = Paint.Style.STROKE
        p.strokeWidth = dp(2f)
        p.strokeCap = Paint.Cap.SQUARE
        p.color = Color.argb(a, Color.red(c), Color.green(c), Color.blue(c))
        val d = dp(9f)
        val path = Path().apply {
            moveTo(d, d * 2.2f); lineTo(d, d); lineTo(d * 2.2f, d)
            moveTo(w - d * 2.2f, d); lineTo(w - d, d); lineTo(w - d, d * 2.2f)
            moveTo(d, h - d * 2.2f); lineTo(d, h - d); lineTo(d * 2.2f, h - d)
            moveTo(w - d * 2.2f, h - d); lineTo(w - d, h - d); lineTo(w - d, h - d * 2.2f)
        }
        canvas.drawPath(path, p)
        p.strokeWidth = dp(1f)
        canvas.drawLine(w * .32f, dp(2.5f), w * .68f, dp(2.5f), p)
        canvas.drawLine(w * .32f, h - dp(2.5f), w * .68f, h - dp(2.5f), p)
    }

    private fun drawCrest(canvas: Canvas, w: Float, h: Float, c: Int, a: Int) {
        p.style = Paint.Style.FILL
        p.color = Color.argb(a, 255, 197, 106)
        val cx = w / 2f
        val top = Path().apply {
            moveTo(cx, dp(1f)); lineTo(cx + dp(4f), dp(6f)); lineTo(cx, dp(5f)); lineTo(cx - dp(4f), dp(6f)); close()
        }
        canvas.drawPath(top, p)
        p.style = Paint.Style.STROKE
        p.strokeWidth = dp(1.2f)
        p.color = Color.argb((a * .9f).toInt(), Color.red(c), Color.green(c), Color.blue(c))
        val x = dp(5f)
        canvas.drawLine(x, h * .34f, x, h * .66f, p)
        canvas.drawLine(w - x, h * .34f, w - x, h * .66f, p)
        canvas.drawLine(w * .34f, h - dp(3f), w * .66f, h - dp(3f), p)
    }

    private fun drawVoidCorners(canvas: Canvas, w: Float, h: Float, c: Int, a: Int) {
        p.style = Paint.Style.STROKE
        p.strokeWidth = dp(1.6f)
        p.color = Color.argb(a, Color.red(c), Color.green(c), Color.blue(c))
        val d = dp(7f)
        for (i in 0..3) {
            val x = if (i % 2 == 0) d else w - d
            val y = if (i < 2) d else h - d
            canvas.drawCircle(x, y, dp(2f), p)
            canvas.drawCircle(x, y, dp(4.2f), p)
        }
    }

    private fun drawPrismCuts(canvas: Canvas, w: Float, h: Float, c: Int, a: Int) {
        p.style = Paint.Style.STROKE
        p.strokeWidth = dp(2f)
        p.shader = LinearGradient(0f, 0f, w, h, intArrayOf(0xFFFF69C9.toInt(), 0xFF6CEBFF.toInt(), 0xFFB69AFF.toInt()), null, Shader.TileMode.CLAMP)
        val cut = dp(8f)
        val path = Path().apply {
            moveTo(cut, cut * 2f); lineTo(cut, cut); lineTo(cut * 2f, cut)
            moveTo(w - cut * 2f, h - cut); lineTo(w - cut, h - cut); lineTo(w - cut, h - cut * 2f)
        }
        canvas.drawPath(path, p)
        p.shader = null
    }

    private fun drawAether(canvas: Canvas, w: Float, h: Float, c: Int, a: Int) {
        p.style = Paint.Style.STROKE
        p.strokeWidth = dp(1f)
        p.color = Color.argb(a, 141, 255, 224)
        val cx = w / 2f
        val cy = h / 2f
        canvas.drawCircle(cx, cy, min(w, h) * .43f, p)
        canvas.drawCircle(cx, cy, min(w, h) * .47f, p)
        p.strokeWidth = dp(2f)
        canvas.drawArc(dp(3f), dp(3f), w - dp(3f), h - dp(3f), -90f, 76f, false, p)
        canvas.drawArc(dp(3f), dp(3f), w - dp(3f), h - dp(3f), 90f, 76f, false, p)
    }

    private fun drawTitanium(canvas: Canvas, w: Float, h: Float, a: Int) {
        p.style = Paint.Style.STROKE
        p.strokeWidth = dp(1f)
        p.color = Color.argb(a, 205, 222, 235)
        val d = dp(5f)
        for (i in 0..3) {
            val x = if (i % 2 == 0) d else w - d
            val y = if (i < 2) d else h - d
            canvas.drawCircle(x, y, dp(1.8f), p)
        }
        p.color = Color.argb((a * .7f).toInt(), 255, 255, 255)
        canvas.drawLine(w * .28f, dp(2f), w * .72f, dp(2f), p)
    }

    private fun drawPrismFallback() {}
    override fun setAlpha(alpha: Int) {}
    override fun setColorFilter(colorFilter: android.graphics.ColorFilter?) {}
    @Deprecated("Deprecated in Android")
    override fun getOpacity(): Int = android.graphics.PixelFormat.TRANSLUCENT
}

/** A custom blade-like section underline, not a generic divider. */
class SamuraiSigilUnderlineView(context: Context, private val accent: Int) : View(context) {
    private val density = resources.displayMetrics.density
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return
        val y = h * .52f
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = density * 1.4f
        paint.shader = LinearGradient(0f, y, w * .72f, y,
            intArrayOf(accent, Color.argb(110, Color.red(accent), Color.green(accent), Color.blue(accent)), 0x007FBDD8),
            null, Shader.TileMode.CLAMP)
        val blade = Path().apply {
            moveTo(0f, y + density * 2f)
            lineTo(w * .07f, y)
            lineTo(w * .70f, y)
            lineTo(w * .77f, y - density * 2f)
        }
        canvas.drawPath(blade, paint)
        paint.shader = null
        paint.style = Paint.Style.FILL
        paint.color = accent
        canvas.drawCircle(w * .035f, y + density * 2f, density * 1.7f, paint)
        val crest = Path().apply {
            moveTo(w * .80f, y - density * 3f)
            lineTo(w * .84f, y)
            lineTo(w * .80f, y + density * 3f)
            lineTo(w * .76f, y)
            close()
        }
        canvas.drawPath(crest, paint)
    }
}
