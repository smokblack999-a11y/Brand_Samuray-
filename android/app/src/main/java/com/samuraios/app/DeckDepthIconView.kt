package com.samuraios.app

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.LinearGradient
import android.graphics.Shader
import android.graphics.Color
import android.view.View

/**
 * Procedural dimensional icon artwork for the command deck.
 * Uses layered extrusion, bevel highlights and cast shadows; it is 2.5D,
 * not a mesh-based real-time 3D renderer.
 */
class DeckDepthIconView(context: Context, private val kind: Kind) : View(context) {
    private val iconPack = context.getSharedPreferences("samurai_launcher", Context.MODE_PRIVATE)
        .getString("icon_pack", "NEON") ?: "NEON"
    enum class Kind { HOME, ENGINE, DEVICE, TASKS, SHIELD, MODULES, LOGS, PALETTE }

    private val body = Paint(Paint.ANTI_ALIAS_FLAG)
    private val edge = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 2.2f }
    private val shadow = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0x99000000.toInt(); setShadowLayer(9f, 2f, 6f, 0xAA000000.toInt()) }
    private val accent = when (iconPack) {
        "SAMURAI" -> Color.rgb(255, 75, 64)
        "MINIMAL" -> Color.rgb(190, 207, 222)
        "MONO" -> Color.rgb(220, 225, 232)
        else -> Color.rgb(66, 220, 205)
    }

    init { setLayerType(LAYER_TYPE_SOFTWARE, null); contentDescription = kind.name.lowercase() }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val side = minOf(width, height).toFloat()
        if (side <= 0f) return
        val s = side / 100f
        val save = canvas.save()
        canvas.translate((width - side) / 2f, (height - side) / 2f)
        canvas.scale(s, s)
        val p = Path()
        when (kind) {
            Kind.HOME -> {
                p.moveTo(14f,46f); p.lineTo(50f,15f); p.lineTo(86f,46f); p.lineTo(78f,54f); p.lineTo(72f,48f); p.lineTo(72f,84f); p.lineTo(28f,84f); p.lineTo(28f,48f); p.lineTo(22f,54f); p.close()
            }
            Kind.ENGINE -> {
                p.addCircle(50f,50f,28f,Path.Direction.CW)
                for (a in 0..7) {
                    val angle = Math.toRadians(a * 45.0)
                    val x = 50f + kotlin.math.cos(angle).toFloat() * 37f
                    val y = 50f + kotlin.math.sin(angle).toFloat() * 37f
                    canvas.drawRoundRect(x-6f,y-6f,x+6f,y+6f,3f,3f,shadow)
                    canvas.drawRoundRect(x-6f,y-6f,x+6f,y+6f,3f,3f,metalPaint())
                }
            }
            Kind.DEVICE -> {
                canvas.drawRoundRect(25f,10f,75f,90f,12f,12f,shadow)
                canvas.drawRoundRect(25f,10f,75f,90f,12f,12f,metalPaint())
                canvas.drawRoundRect(31f,20f,69f,76f,5f,5f,innerPaint())
                canvas.drawCircle(50f,83f,2.5f,highlightPaint())
            }
            Kind.TASKS, Kind.LOGS -> {
                p.moveTo(24f,15f); p.lineTo(70f,15f); p.lineTo(82f,27f); p.lineTo(82f,85f); p.lineTo(24f,85f); p.close()
                canvas.drawPath(p,shadow)
                canvas.drawLine(70f,15f,70f,27f,edge.apply { color=0xFFB9F7F2.toInt() })
                canvas.drawLine(70f,27f,82f,27f,edge)
                for (y in listOf(42f,55f,68f)) {
                    canvas.drawCircle(37f,y,3f,highlightPaint())
                    canvas.drawRoundRect(46f,y-2f,70f,y+2f,2f,2f,innerPaint())
                }
            }
            Kind.SHIELD -> {
                p.moveTo(50f,10f); p.lineTo(82f,22f); p.lineTo(78f,58f); p.quadTo(72f,78f,50f,90f); p.quadTo(28f,78f,22f,58f); p.lineTo(18f,22f); p.close()
            }
            Kind.MODULES -> {
                val r = RectF(20f,20f,54f,54f); canvas.drawRoundRect(r,7f,7f,shadow)
                canvas.drawRoundRect(r,7f,7f,metalPaint())
                canvas.drawRoundRect(46f,46f,80f,80f,7f,7f,shadow)
                canvas.drawRoundRect(46f,46f,80f,80f,7f,7f,metalPaint())
            }
            Kind.PALETTE -> {
                p.moveTo(50f,12f); p.cubicTo(20f,12f,10f,34f,14f,58f); p.cubicTo(18f,83f,43f,91f,64f,82f); p.cubicTo(72f,78f,68f,69f,62f,65f); p.cubicTo(56f,60f,62f,55f,73f,56f); p.cubicTo(92f,57f,91f,30f,72f,19f); p.close()
                canvas.drawCircle(35f,38f,5f,highlightPaint())
                canvas.drawCircle(52f,28f,5f,highlightPaint())
                canvas.drawCircle(70f,39f,5f,highlightPaint())
            }
        }
        if (kind == Kind.ENGINE) {
            canvas.drawCircle(50f,50f,18f,metalPaint())
            canvas.drawCircle(50f,50f,9f,innerPaint())
            canvas.drawCircle(50f,50f,4f,highlightPaint())
        } else {
            canvas.drawPath(p, shadow)
            canvas.drawPath(p, metalPaint())
            canvas.drawPath(p, edge.apply { color=0xFFB8FFF5.toInt(); strokeWidth=2.0f })
            val bevel = Path(p)
            canvas.save()
            canvas.translate(-3f,-4f)
            canvas.drawPath(bevel, Paint(Paint.ANTI_ALIAS_FLAG).apply {
                style=Paint.Style.STROKE; strokeWidth=1.3f; color=0x99FFFFFF.toInt()
            })
            canvas.restore()
        }
        drawPackSignature(canvas)
        canvas.restoreToCount(save)
    }

    /**
     * Each pack has its own visual signature layered over the semantic silhouette.
     * These are distinct 2D/2.5D treatments, not separate 3D meshes.
     */
    private fun drawPackSignature(canvas: Canvas) {
        when (iconPack) {
            "SAMURAI" -> {
                val mark = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = 0xFFFF6A55.toInt()
                    style = Paint.Style.STROKE
                    strokeWidth = 4.2f
                    strokeCap = Paint.Cap.ROUND
                    setShadowLayer(5f, 0f, 1f, 0xCCFF3B30.toInt())
                }
                canvas.drawLine(66f, 18f, 82f, 34f, mark)
                canvas.drawLine(62f, 22f, 78f, 38f, mark)
                canvas.drawCircle(79f, 20f, 4f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFFFD5C9.toInt() })
            }
            "MINIMAL" -> {
                val outline = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = 0xBFFFFFFF.toInt()
                    style = Paint.Style.STROKE
                    strokeWidth = 1.1f
                }
                canvas.drawCircle(50f, 50f, 43f, outline)
            }
            "MONO" -> {
                val outline = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = 0x99FFFFFF.toInt()
                    style = Paint.Style.STROKE
                    strokeWidth = 1.5f
                }
                canvas.drawCircle(50f, 50f, 40f, outline)
                canvas.drawCircle(50f, 50f, 35f, Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = 0x557F8B99
                    style = Paint.Style.STROKE
                    strokeWidth = 1f
                })
            }
            else -> {
                val glow = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = 0xAA42E8FF.toInt()
                    style = Paint.Style.STROKE
                    strokeWidth = 1.8f
                    setShadowLayer(8f, 0f, 0f, 0xFF20CFFF.toInt())
                }
                canvas.drawCircle(50f, 50f, 45f, glow)
            }
        }
    }

    private fun metalPaint() = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        val colors = when (iconPack) {
            "SAMURAI" -> intArrayOf(0xFFFFE8D8.toInt(), accent, 0xFF8B1E27.toInt(), 0xFF210B16.toInt())
            "MINIMAL" -> intArrayOf(0xFFFFFFFF.toInt(), accent, 0xFF647789.toInt(), 0xFF172330.toInt())
            "MONO" -> intArrayOf(0xFFFFFFFF.toInt(), accent, 0xFF737B86.toInt(), 0xFF171B22.toInt())
            else -> intArrayOf(0xFFF0FFFF.toInt(), accent, 0xFF176A78.toInt(), 0xFF071B2C.toInt())
        }
        shader = LinearGradient(18f,12f,82f,88f,colors,null,Shader.TileMode.CLAMP)
    }
    private fun innerPaint() = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        shader = LinearGradient(0f,15f,0f,85f,0xFF102C43.toInt(),0xFF030B18.toInt(),Shader.TileMode.CLAMP)
    }
    private fun highlightPaint() = Paint(Paint.ANTI_ALIAS_FLAG).apply { color=0xFFE9FFFF.toInt(); setShadowLayer(7f,0f,0f,accent) }
}
