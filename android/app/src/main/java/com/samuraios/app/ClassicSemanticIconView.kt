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
import kotlin.math.min

/**
 * Clean, consistent 2D semantic icon set.
 * No OpenGL surface, animation loop, or per-icon rendering mode.
 */
class ClassicSemanticIconView(
    context: Context,
    private val kind: DeckDepthIconView.Kind,
    packOverride: String? = null,
    private val frameAccent: Int = 0xFF5AD7F2.toInt()
) : View(context) {
    private val prefs = context.getSharedPreferences("samurai_launcher", Context.MODE_PRIVATE)
    private val pack = packOverride ?: (prefs.getString("icon_pack", "NEON") ?: "NEON")
    private val density = resources.displayMetrics.density
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }

    private fun accent(): Int = when (pack) {
        "SAMURAI" -> when (kind) {
            DeckDepthIconView.Kind.ENGINE -> Color.rgb(255,111,61)
            DeckDepthIconView.Kind.DEVICE -> Color.rgb(255,190,74)
            DeckDepthIconView.Kind.SHIELD -> Color.rgb(255,79,91)
            DeckDepthIconView.Kind.PALETTE -> Color.rgb(255,120,190)
            else -> Color.rgb(255,90,75)
        }
        "MINIMAL" -> 0xFFB9CAD8.toInt()
        "MONO" -> 0xFFE0E6ED.toInt()
        else -> when (kind) {
            DeckDepthIconView.Kind.HOME -> 0xFFFFC45C.toInt()
            DeckDepthIconView.Kind.ENGINE -> 0xFF42DCCB.toInt()
            DeckDepthIconView.Kind.DEVICE -> 0xFF65AFFF.toInt()
            DeckDepthIconView.Kind.TASKS -> 0xFF75DE91.toInt()
            DeckDepthIconView.Kind.SHIELD -> 0xFF6AA8FF.toInt()
            DeckDepthIconView.Kind.MODULES -> 0xFFB28AFF.toInt()
            DeckDepthIconView.Kind.LOGS -> 0xFFFFAA61.toInt()
            DeckDepthIconView.Kind.PALETTE -> 0xFFFF75BE.toInt()
        }
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val side = min(width, height).toFloat()
        if (side <= 0f) return
        val save = canvas.save()
        canvas.translate((width - side) / 2f, (height - side) / 2f)
        canvas.scale(side / 100f, side / 100f)
        val color = accent()
        val frame = RectF(5f, 5f, 95f, 95f)
        paint.style = Paint.Style.FILL
        paint.shader = LinearGradient(8f, 6f, 92f, 94f,
            intArrayOf(0xFF26384C.toInt(), 0xFF111D2C.toInt(), 0xFF0A121E.toInt()),
            null, Shader.TileMode.CLAMP)
        canvas.drawRoundRect(frame, 23f, 23f, paint)
        paint.shader = null
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = 2.2f
        paint.color = 0x665E829D
        canvas.drawRoundRect(frame, 23f, 23f, paint)
        paint.strokeWidth = 2.6f
        paint.color = color
        canvas.drawRoundRect(RectF(10f, 10f, 90f, 90f), 19f, 19f, paint)
        paint.style = Paint.Style.FILL
        paint.color = color
        paint.alpha = 28
        canvas.drawCircle(50f, 49f, 29f, paint)
        paint.alpha = 255
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = 5.2f
        paint.color = color
        when (kind) {
            DeckDepthIconView.Kind.HOME -> drawHome(canvas)
            DeckDepthIconView.Kind.ENGINE -> drawEngine(canvas)
            DeckDepthIconView.Kind.DEVICE -> drawDevice(canvas)
            DeckDepthIconView.Kind.TASKS -> drawTasks(canvas)
            DeckDepthIconView.Kind.SHIELD -> drawShield(canvas)
            DeckDepthIconView.Kind.MODULES -> drawModules(canvas)
            DeckDepthIconView.Kind.LOGS -> drawLogs(canvas)
            DeckDepthIconView.Kind.PALETTE -> drawPalette(canvas)
        }
        canvas.restoreToCount(save)
    }

    private fun drawHome(c: Canvas) {
        val p = Path().apply { moveTo(24f,48f); lineTo(50f,26f); lineTo(76f,48f); lineTo(70f,48f); lineTo(70f,74f); lineTo(54f,74f); lineTo(54f,57f); lineTo(44f,57f); lineTo(44f,74f); lineTo(30f,74f); lineTo(30f,48f); close() }
        paint.style = Paint.Style.STROKE; c.drawPath(p, paint)
    }
    private fun drawEngine(c: Canvas) {
        c.drawCircle(50f, 50f, 13f, paint)
        for (i in 0 until 8) {
            c.save(); c.rotate(i * 45f, 50f, 50f)
            paint.style = Paint.Style.STROKE
            c.drawRoundRect(RectF(44f, 21f, 56f, 34f), 3f, 3f, paint)
            c.restore()
        }
        c.drawCircle(50f, 50f, 4f, paint)
    }
    private fun drawDevice(c: Canvas) {
        c.drawRoundRect(RectF(34f, 18f, 66f, 82f), 7f, 7f, paint)
        c.drawLine(43f, 26f, 57f, 26f, paint)
        c.drawCircle(50f, 73f, 2.5f, paint)
    }
    private fun drawTasks(c: Canvas) {
        c.drawRoundRect(RectF(29f, 22f, 71f, 79f), 7f, 7f, paint)
        c.drawRoundRect(RectF(41f, 17f, 59f, 27f), 4f, 4f, paint)
        for (y in listOf(41f, 54f, 67f)) {
            c.drawLine(39f, y, 43f, y + 4f, paint)
            c.drawLine(43f, y + 4f, 49f, y - 3f, paint)
            c.drawLine(54f, y, 63f, y, paint)
        }
    }
    private fun drawShield(c: Canvas) {
        val p = Path().apply { moveTo(50f,19f); lineTo(75f,29f); lineTo(72f,56f); lineTo(62f,72f); lineTo(50f,81f); lineTo(38f,72f); lineTo(28f,56f); lineTo(25f,29f); close() }
        c.drawPath(p, paint)
        c.drawLine(39f,50f,47f,59f,paint); c.drawLine(47f,59f,63f,40f,paint)
    }
    private fun drawModules(c: Canvas) {
        val p1=Path().apply{moveTo(50f,22f);lineTo(70f,33f);lineTo(50f,44f);lineTo(30f,33f);close()}
        val p2=Path().apply{moveTo(30f,40f);lineTo(48f,50f);lineTo(48f,73f);lineTo(30f,62f);close()}
        val p3=Path().apply{moveTo(70f,40f);lineTo(52f,50f);lineTo(52f,73f);lineTo(70f,62f);close()}
        c.drawPath(p1,paint);c.drawPath(p2,paint);c.drawPath(p3,paint)
    }
    private fun drawLogs(c: Canvas) {
        c.drawLine(27f,75f,75f,75f,paint);c.drawLine(27f,75f,27f,26f,paint)
        c.drawRoundRect(RectF(36f,54f,45f,74f),3f,3f,paint)
        c.drawRoundRect(RectF(49f,42f,58f,74f),3f,3f,paint)
        c.drawRoundRect(RectF(62f,29f,71f,74f),3f,3f,paint)
    }
    private fun drawPalette(c: Canvas) {
        val p=Path().apply{moveTo(50f,23f);cubicTo(29f,23f,22f,37f,22f,51f);cubicTo(22f,70f,36f,79f,51f,79f);cubicTo(57f,79f,58f,73f,55f,68f);cubicTo(51f,61f,58f,58f,66f,58f);cubicTo(78f,58f,79f,47f,74f,38f);cubicTo(69f,28f,59f,23f,50f,23f);close()}
        c.drawPath(p,paint)
        paint.style=Paint.Style.FILL
        for ((x,y,col) in listOf(Triple(38f,43f,0xFFFFC45C.toInt()),Triple(50f,36f,0xFF65AFFF.toInt()),Triple(63f,42f,0xFFB28AFF.toInt()),Triple(39f,58f,0xFF75DE91.toInt()))) {
            paint.color=col;c.drawCircle(x,y,3.2f,paint)
        }
        paint.color=accent();paint.style=Paint.Style.STROKE
    }

    fun onPause() { }
    fun onResume() { invalidate() }
}
