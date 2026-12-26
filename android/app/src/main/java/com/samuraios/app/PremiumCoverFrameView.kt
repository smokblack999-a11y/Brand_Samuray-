package com.samuraios.app

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Shader
import android.view.View

/**
 * Decorative machined-metal frame for the main COMMAND DECK cover.
 * Weight controls the physical rim depth; the centre remains transparent.
 */
class PremiumCoverFrameView(
    context: Context,
    private val style: String,
    weight: Int,
    private val accent: Int
) : View(context) {
    private val density = resources.displayMetrics.density
    private val rim = (5f + weight.coerceIn(1, 6) * 1.65f) * density

    init {
        setLayerType(LAYER_TYPE_SOFTWARE, null)
        isClickable = false
        isFocusable = false
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    private fun dp(v: Float) = v * density

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return
        val inset = dp(1.5f)
        val outer = RectF(inset, inset, w - inset, h - inset)
        val inner = RectF(rim, rim, w - rim, h - rim)
        val radius = dp(24f)
        val innerRadius = (radius - rim * 0.72f).coerceAtLeast(dp(7f))

        val ring = Path().apply {
            fillType = Path.FillType.EVEN_ODD
            addRoundRect(outer, radius, radius, Path.Direction.CW)
            addRoundRect(inner, innerRadius, innerRadius, Path.Direction.CCW)
        }

        val palette = when (this@PremiumCoverFrameView.style) {
            "AURORA" -> intArrayOf(0xFF062D39.toInt(), 0xFF27E9D2.toInt(), 0xFF8BFFF4.toInt(), 0xFF087A9C.toInt(), 0xFF061B31.toInt())
            "CORNER" -> intArrayOf(0xFF101F31.toInt(), 0xFF7BCBEB.toInt(), 0xFFE6F7FF.toInt(), 0xFF315B7C.toInt(), 0xFF101B2B.toInt())
            "ROYAL" -> intArrayOf(0xFF493018.toInt(), 0xFFFFD98A.toInt(), 0xFFFFF1C8.toInt(), 0xFFB87528.toInt(), 0xFF38200F.toInt())
            else -> intArrayOf(0xFF182A3A.toInt(), 0xFFDCEAF3.toInt(), 0xFF6D8DA6.toInt(), 0xFF253D53.toInt(), 0xFF0B1521.toInt())
        }
        val band = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            shader = LinearGradient(0f, 0f, w, h, palette, null, Shader.TileMode.CLAMP)
            style = Paint.Style.FILL
            setShadowLayer(dp(8f), dp(1f), dp(4f), 0xCC000000.toInt())
        }
        canvas.drawPath(ring, band)

        val topEdge = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = dp(1.2f)
            shader = LinearGradient(0f, 0f, w, h, 0xF2FFFFFF.toInt(), 0x227FFFFF, Shader.TileMode.CLAMP)
        }
        canvas.drawRoundRect(outer, radius, radius, topEdge)

        val innerEdge = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = dp(1.1f)
            color = if (this@PremiumCoverFrameView.style == "ROYAL") 0xCCFFE7B0.toInt() else 0xCCBFEFFF.toInt()
        }
        canvas.drawRoundRect(inner, innerRadius, innerRadius, innerEdge)

        // Four machined corner plates create the raised exoskeleton effect.
        val platePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            shader = LinearGradient(0f, 0f, dp(30f), dp(30f), palette[2], palette[0], Shader.TileMode.CLAMP)
            setShadowLayer(dp(4f), dp(1f), dp(2f), 0x99000000.toInt())
        }
        val plate = dp(17f + rim * 0.35f)
        val cornerInset = dp(4f)
        val corners = listOf(
            floatArrayOf(cornerInset, cornerInset, 1f, 1f),
            floatArrayOf(w - cornerInset, cornerInset, -1f, 1f),
            floatArrayOf(cornerInset, h - cornerInset, 1f, -1f),
            floatArrayOf(w - cornerInset, h - cornerInset, -1f, -1f)
        )
        corners.forEach { c ->
            val x = c[0]; val y = c[1]; val sx = c[2]; val sy = c[3]
            val p = Path().apply {
                moveTo(x, y + sy * plate)
                lineTo(x + sx * plate * 0.68f, y + sy * plate)
                lineTo(x + sx * plate, y + sy * plate * 0.68f)
                lineTo(x + sx * plate, y)
                lineTo(x + sx * plate * 0.35f, y + sy * plate * 0.35f)
                close()
            }
            canvas.drawPath(p, platePaint)
            canvas.drawPath(p, Paint(Paint.ANTI_ALIAS_FLAG).apply {
                style = Paint.Style.STROKE
                strokeWidth = dp(1f)
                color = 0xBFFFFFFF.toInt()
            })
            // Recessed fastener and a short engraved seam.
            val cx = x + sx * dp(6f)
            val cy = y + sy * dp(6f)
            canvas.drawCircle(cx, cy, dp(2.2f), Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFF101923.toInt() })
            canvas.drawCircle(cx - dp(0.6f), cy - dp(0.6f), dp(0.8f), Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xCCFFFFFF.toInt() })
            val seam = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = 0xAAFFFFFF.toInt()
                strokeWidth = dp(1f)
            }
            canvas.drawLine(x + sx * dp(11f), y + sy * dp(4f), x + sx * dp(4f), y + sy * dp(11f), seam)
        }

        // Accent rails sit inside the metal body and follow the selected theme.
        val rail = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = dp(1f)
            color = when (this@PremiumCoverFrameView.style) {
                "AURORA" -> 0xCC7CFFF2.toInt()
                "ROYAL" -> 0xDFFFF0C8.toInt()
                "CORNER" -> accent
                else -> accent
            }
            setShadowLayer(dp(4f), 0f, 0f, color)
        }
        val railInset = (rim * 0.56f).coerceAtLeast(dp(4f))
        val railRect = RectF(railInset, railInset, w - railInset, h - railInset)
        canvas.drawRoundRect(railRect, (innerRadius + dp(4f)).coerceAtLeast(dp(8f)), (innerRadius + dp(4f)).coerceAtLeast(dp(8f)), rail)

        // Small engraved centre marks make the long rails look machined, not like plain bars.
        val tick = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = 0x99FFFFFF.toInt()
            strokeWidth = dp(1f)
        }
        val mid = w / 2f
        canvas.drawLine(mid - dp(8f), dp(2f), mid + dp(8f), dp(2f), tick)
        canvas.drawLine(mid - dp(8f), h - dp(2f), mid + dp(8f), h - dp(2f), tick)
    }
}