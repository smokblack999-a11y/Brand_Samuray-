package com.samuraios.app

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.LinearGradient
import android.graphics.Shader
import android.view.View

/** Crisp non-3D alternative for users who prefer a conventional icon system. */
class ClassicSemanticIconView(
    context: Context,
    private val kind: DeckDepthIconView.Kind,
    accent: Int
) : View(context) {
    private val prefs = context.getSharedPreferences("samurai_launcher", Context.MODE_PRIVATE)
    private val accentColor = accent
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
        style = Paint.Style.STROKE
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val side = minOf(width, height).toFloat()
        if (side <= 0f) return
        val save = canvas.save()
        canvas.translate((width - side) / 2f, (height - side) / 2f)
        canvas.scale(side / 100f, side / 100f)

        val frameStyle = prefs.getString("icon_frame_style", "KATANA") ?: "KATANA"
        val strength = prefs.getInt("icon_frame_strength", 82).coerceIn(0, 100) / 100f
        val alpha = (70 + strength * 185).toInt().coerceIn(70, 255)
        val frameColor = when (frameStyle) {
            "SHOGUN" -> Color.rgb(230, 190, 105)
            "VOID" -> Color.rgb(145, 165, 190)
            "PRISM" -> Color.rgb(210, 115, 255)
            "AETHER" -> Color.rgb(100, 235, 225)
            "TITANIUM" -> Color.rgb(195, 215, 230)
            else -> accentColor
        }

        paint.style = Paint.Style.FILL
        paint.shader = LinearGradient(8f, 8f, 92f, 92f,
            intArrayOf(Color.rgb(20, 34, 52), Color.rgb(5, 11, 22)), null, Shader.TileMode.CLAMP)
        canvas.drawRoundRect(RectF(5f, 5f, 95f, 95f), 20f, 20f, paint)
        paint.shader = null

        paint.style = Paint.Style.STROKE
        paint.strokeWidth = 2.2f
        paint.color = Color.argb(alpha, Color.red(frameColor), Color.green(frameColor), Color.blue(frameColor))
        canvas.drawRoundRect(RectF(7f, 7f, 93f, 93f), 18f, 18f, paint)
        paint.strokeWidth = 0.9f
        paint.color = Color.argb((alpha * 0.55f).toInt(), 225, 240, 250)
        canvas.drawRoundRect(RectF(12f, 12f, 88f, 88f), 14f, 14f, paint)

        paint.color = accentColor
        paint.strokeWidth = 4.2f
        paint.style = Paint.Style.STROKE
        when (kind) {
            DeckDepthIconView.Kind.HOME -> {
                val roof = Path().apply { moveTo(25f, 48f); lineTo(50f, 26f); lineTo(75f, 48f) }
                canvas.drawPath(roof, paint)
                canvas.drawRoundRect(RectF(31f, 46f, 69f, 76f), 4f, 4f, paint)
                canvas.drawRoundRect(RectF(45f, 58f, 56f, 76f), 2f, 2f, paint)
            }
            DeckDepthIconView.Kind.ENGINE -> {
                canvas.drawCircle(50f, 50f, 23f, paint)
                canvas.drawCircle(50f, 50f, 9f, paint)
                for (a in 0 until 8) {
                    val angle = Math.toRadians(a * 45.0)
                    val x1 = 50f + kotlin.math.cos(angle).toFloat() * 26f
                    val y1 = 50f + kotlin.math.sin(angle).toFloat() * 26f
                    val x2 = 50f + kotlin.math.cos(angle).toFloat() * 34f
                    val y2 = 50f + kotlin.math.sin(angle).toFloat() * 34f
                    canvas.drawLine(x1, y1, x2, y2, paint)
                }
            }
            DeckDepthIconView.Kind.DEVICE -> {
                canvas.drawRoundRect(RectF(34f, 19f, 66f, 81f), 7f, 7f, paint)
                canvas.drawLine(40f, 29f, 60f, 29f, paint)
                canvas.drawLine(41f, 65f, 59f, 65f, paint)
                canvas.drawCircle(50f, 73f, 2f, paint)
            }
            DeckDepthIconView.Kind.TASKS -> {
                canvas.drawRoundRect(RectF(29f, 22f, 71f, 80f), 6f, 6f, paint)
                for (y in listOf(39f, 53f, 67f)) {
                    canvas.drawRoundRect(RectF(36f, y - 4f, 44f, y + 4f), 1.5f, 1.5f, paint)
                    canvas.drawLine(50f, y, 64f, y, paint)
                }
            }
            DeckDepthIconView.Kind.SHIELD -> {
                val path = Path().apply {
                    moveTo(50f, 20f); lineTo(75f, 30f); lineTo(72f, 58f)
                    lineTo(50f, 80f); lineTo(28f, 58f); lineTo(25f, 30f); close()
                }
                canvas.drawPath(path, paint)
                val tick = Path().apply { moveTo(39f, 50f); lineTo(47f, 59f); lineTo(63f, 41f) }
                canvas.drawPath(tick, paint)
            }
            DeckDepthIconView.Kind.MODULES -> {
                canvas.drawRoundRect(RectF(27f, 27f, 47f, 47f), 4f, 4f, paint)
                canvas.drawRoundRect(RectF(53f, 27f, 73f, 47f), 4f, 4f, paint)
                canvas.drawRoundRect(RectF(27f, 53f, 47f, 73f), 4f, 4f, paint)
                canvas.drawRoundRect(RectF(53f, 53f, 73f, 73f), 4f, 4f, paint)
            }
            DeckDepthIconView.Kind.LOGS -> {
                canvas.drawLine(30f, 28f, 30f, 74f, paint)
                for (y in listOf(34f, 50f, 66f)) {
                    canvas.drawCircle(30f, y, 3f, paint)
                    canvas.drawLine(42f, y, 70f, y, paint)
                }
            }
            DeckDepthIconView.Kind.PALETTE -> {
                val path = Path().apply {
                    moveTo(50f, 23f); cubicTo(28f, 23f, 20f, 40f, 23f, 56f)
                    cubicTo(26f, 75f, 45f, 80f, 58f, 74f)
                    cubicTo(65f, 70f, 61f, 63f, 68f, 59f)
                    cubicTo(77f, 54f, 82f, 48f, 77f, 39f)
                    cubicTo(72f, 29f, 62f, 23f, 50f, 23f); close()
                }
                canvas.drawPath(path, paint)
                paint.style = Paint.Style.FILL
                for ((x, y, c) in listOf(Triple(39f, 42f, 0xFFFF6B6B.toInt()), Triple(52f, 36f, 0xFF63D9FF.toInt()), Triple(64f, 43f, 0xFFB68CFF.toInt()), Triple(42f, 57f, 0xFF72E5A3.toInt()))) {
                    paint.color = c
                    canvas.drawCircle(x, y, 3.5f, paint)
                }
            }
        }
        canvas.restoreToCount(save)
    }
}
