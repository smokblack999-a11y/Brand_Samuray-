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
import kotlin.math.cos
import kotlin.math.sin

/**
 * Semantic dimensional icon renderer.
 * Each command-deck symbol has its own silhouette and inset details.
 * This is a software-rendered 2.5D treatment, not a mesh-based 3D renderer.
 */
class DeckDepthIconView(context: Context, private val kind: Kind) : View(context) {
    enum class Kind { HOME, ENGINE, DEVICE, TASKS, SHIELD, MODULES, LOGS, PALETTE }

    private val pack = context.getSharedPreferences("samurai_launcher", Context.MODE_PRIVATE)
        .getString("icon_pack", "NEON") ?: "NEON"

    private val accent: Int = when (pack) {
        "SAMURAI" -> when (kind) {
            Kind.ENGINE -> Color.rgb(255, 111, 61)
            Kind.DEVICE -> Color.rgb(255, 190, 74)
            Kind.SHIELD -> Color.rgb(255, 79, 91)
            Kind.PALETTE -> Color.rgb(255, 120, 190)
            else -> Color.rgb(255, 75, 64)
        }
        "MINIMAL" -> when (kind) {
            Kind.ENGINE -> Color.rgb(128, 190, 220)
            Kind.DEVICE -> Color.rgb(170, 190, 210)
            Kind.SHIELD -> Color.rgb(150, 205, 190)
            Kind.PALETTE -> Color.rgb(195, 175, 220)
            else -> Color.rgb(190, 207, 222)
        }
        "MONO" -> Color.rgb(220, 225, 232)
        else -> when (kind) {
            Kind.HOME -> Color.rgb(255, 190, 76)
            Kind.ENGINE -> Color.rgb(58, 224, 204)
            Kind.DEVICE -> Color.rgb(85, 165, 255)
            Kind.TASKS -> Color.rgb(111, 226, 142)
            Kind.SHIELD -> Color.rgb(91, 164, 255)
            Kind.MODULES -> Color.rgb(180, 126, 255)
            Kind.LOGS -> Color.rgb(255, 166, 83)
            Kind.PALETTE -> Color.rgb(255, 102, 190)
        }
    }

    init {
        setLayerType(LAYER_TYPE_SOFTWARE, null)
        contentDescription = kind.name.lowercase()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val side = minOf(width, height).toFloat()
        if (side <= 0f) return
        val save = canvas.save()
        val scale = side / 100f
        canvas.translate((width - side) / 2f, (height - side) / 2f)
        canvas.scale(scale, scale)

        val silhouette = Path()
        when (kind) {
            Kind.HOME -> {
                silhouette.moveTo(12f, 45f); silhouette.lineTo(50f, 13f)
                silhouette.lineTo(88f, 45f); silhouette.lineTo(79f, 55f)
                silhouette.lineTo(72f, 49f); silhouette.lineTo(72f, 86f)
                silhouette.lineTo(28f, 86f); silhouette.lineTo(28f, 49f)
                silhouette.lineTo(21f, 55f); silhouette.close()
            }
            Kind.ENGINE -> {
                silhouette.addCircle(50f, 50f, 29f, Path.Direction.CW)
                for (i in 0 until 12) {
                    val a = Math.toRadians(i * 30.0)
                    val x = 50f + cos(a).toFloat() * 37f
                    val y = 50f + sin(a).toFloat() * 37f
                    canvas.drawRoundRect(x - 5f, y - 5f, x + 5f, y + 5f, 2.5f, 2.5f, metalPaint())
                }
            }
            Kind.DEVICE -> roundedPath(silhouette, 27f, 8f, 73f, 92f, 11f)
            Kind.TASKS, Kind.LOGS -> {
                silhouette.moveTo(22f, 12f); silhouette.lineTo(68f, 12f)
                silhouette.lineTo(82f, 26f); silhouette.lineTo(82f, 88f)
                silhouette.lineTo(22f, 88f); silhouette.close()
            }
            Kind.SHIELD -> {
                silhouette.moveTo(50f, 9f); silhouette.lineTo(83f, 22f)
                silhouette.lineTo(79f, 58f); silhouette.quadTo(73f, 79f, 50f, 91f)
                silhouette.quadTo(27f, 79f, 21f, 58f); silhouette.lineTo(17f, 22f)
                silhouette.close()
            }
            Kind.MODULES -> {
                roundedPath(silhouette, 14f, 17f, 52f, 55f, 8f)
                roundedPath(silhouette, 48f, 45f, 86f, 83f, 8f)
            }
            Kind.PALETTE -> {
                silhouette.moveTo(50f, 10f)
                silhouette.cubicTo(22f, 10f, 8f, 31f, 13f, 57f)
                silhouette.cubicTo(17f, 82f, 39f, 93f, 61f, 84f)
                silhouette.cubicTo(74f, 79f, 68f, 69f, 61f, 64f)
                silhouette.cubicTo(53f, 58f, 63f, 53f, 75f, 56f)
                silhouette.cubicTo(94f, 59f, 92f, 31f, 73f, 18f)
                silhouette.close()
            }
        }

        drawExtrudedShape(canvas, silhouette)
        drawSemanticDetails(canvas)
        drawPackFinish(canvas)
        canvas.restoreToCount(save)
    }

    private fun roundedPath(path: Path, l: Float, t: Float, r: Float, b: Float, radius: Float) {
        path.addRoundRect(RectF(l, t, r, b), radius, radius, Path.Direction.CW)
    }

    private fun drawExtrudedShape(canvas: Canvas, path: Path) {
        // Deep, perspective-like side wall: stacked shaded slices create real edge thickness.
        val depth = if (pack == "MINIMAL") 7 else 11
        for (layer in depth downTo 1) {
            val offset = layer * 0.72f
            val sidePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                shader = LinearGradient(
                    8f, 8f + offset, 88f, 94f + offset,
                    intArrayOf(0xFF263B50.toInt(), 0xFF0B1726.toInt(), 0xFF02060D.toInt()),
                    floatArrayOf(0f, 0.48f, 1f), Shader.TileMode.CLAMP
                )
                style = Paint.Style.FILL
            }
            canvas.save()
            canvas.translate(offset * 0.30f, offset)
            canvas.drawPath(path, sidePaint)
            canvas.restore()
        }

        // Ambient occlusion and a soft contact shadow under the icon.
        val shadow = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = 0x99000000.toInt()
            setShadowLayer(10f, 2f, 8f, 0xDD000000.toInt())
        }
        canvas.drawPath(path, shadow)

        // Dark metal undercut, then the machined outer bevel.
        canvas.drawPath(path, Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = 0xFF050B13.toInt()
            style = Paint.Style.STROKE
            strokeWidth = 7f
            strokeJoin = Paint.Join.ROUND
        })
        canvas.drawPath(path, Paint(Paint.ANTI_ALIAS_FLAG).apply {
            shader = LinearGradient(
                15f, 7f, 80f, 95f,
                intArrayOf(0xFFFFFFFF.toInt(), accent, 0xFF34485C.toInt(), 0xFF080F19.toInt()),
                floatArrayOf(0f, 0.24f, 0.68f, 1f), Shader.TileMode.CLAMP
            )
        })

        // Bevel catches the upper-left key light; lower-right edge stays dark.
        canvas.drawPath(path, Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 4.2f
            strokeJoin = Paint.Join.ROUND
            shader = LinearGradient(10f, 4f, 84f, 92f,
                intArrayOf(0xFFF8FDFF.toInt(), 0xBFFFFFFF.toInt(), 0x553D536A, 0xFF08111D.toInt()),
                floatArrayOf(0f, 0.22f, 0.72f, 1f), Shader.TileMode.CLAMP)
        })
        canvas.drawPath(path, Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 1.25f
            strokeJoin = Paint.Join.ROUND
            color = 0xBFFFFFFF.toInt()
        })

        // Brushed-metal top face with a restrained specular band.
        canvas.drawPath(path, metalPaint())
        canvas.drawPath(path, Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 1.4f
            strokeJoin = Paint.Join.ROUND
            shader = LinearGradient(8f, 5f, 72f, 62f,
                intArrayOf(0xF2FFFFFF.toInt(), 0x66FFFFFF, 0x00FFFFFF),
                floatArrayOf(0f, 0.38f, 1f), Shader.TileMode.CLAMP)
        })

        // Narrow hot highlight on the top edge and cool reflected light at the base.
        val rim = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 0.9f
            color = 0x88FFFFFF.toInt()
        }
        canvas.save()
        canvas.translate(-1.1f, -1.4f)
        canvas.drawPath(path, rim)
        canvas.restore()
        canvas.drawPath(path, Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 1.1f
            color = (accent and 0x00FFFFFF) or 0x55000000
        })
    }

    private fun drawSemanticDetails(canvas: Canvas) {
        val dark = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            shader = LinearGradient(0f, 20f, 0f, 88f, 0xFF142A40.toInt(), 0xFF030A14.toInt(), Shader.TileMode.CLAMP)
        }
        val light = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = 0xFFEAF7FF.toInt()
            setShadowLayer(5f, 0f, 0f, accent)
        }
        val line = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = 0xCCFFFFFF.toInt()
            strokeWidth = 3f
            strokeCap = Paint.Cap.ROUND
            style = Paint.Style.STROKE
        }
        when (kind) {
            Kind.HOME -> {
                canvas.drawRoundRect(39f, 48f, 61f, 86f, 3f, 3f, dark)
                canvas.drawRoundRect(42f, 52f, 58f, 84f, 2f, 2f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFF31516C.toInt() })
                canvas.drawCircle(55f, 69f, 1.6f, light)
                canvas.drawRoundRect(29f, 37f, 39f, 47f, 2f, 2f, light)
                canvas.drawRoundRect(61f, 37f, 71f, 47f, 2f, 2f, light)
            }
            Kind.ENGINE -> {
                canvas.drawCircle(50f, 50f, 22f, Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    shader = LinearGradient(27f, 28f, 72f, 72f, intArrayOf(0xFFE9F7FF.toInt(), accent, 0xFF172B43.toInt()), null, Shader.TileMode.CLAMP)
                })
                canvas.drawCircle(50f, 50f, 15f, dark)
                canvas.drawCircle(50f, 50f, 8f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = accent; setShadowLayer(8f, 0f, 0f, accent) })
                canvas.drawCircle(50f, 50f, 3f, light)
                for (i in 0 until 8) {
                    val a = Math.toRadians(i * 45.0)
                    val x1 = 50f + cos(a).toFloat() * 18f
                    val y1 = 50f + sin(a).toFloat() * 18f
                    val x2 = 50f + cos(a).toFloat() * 24f
                    val y2 = 50f + sin(a).toFloat() * 24f
                    canvas.drawLine(x1, y1, x2, y2, line)
                }
            }
            Kind.DEVICE -> {
                canvas.drawRoundRect(33f, 17f, 67f, 78f, 5f, 5f, dark)
                canvas.drawRoundRect(36f, 21f, 64f, 72f, 3f, 3f, Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    shader = LinearGradient(36f, 21f, 64f, 72f, 0xFF183D5A.toInt(), 0xFF06101E.toInt(), Shader.TileMode.CLAMP)
                })
                canvas.drawLine(40f, 29f, 60f, 29f, Paint(line).apply { strokeWidth = 1.5f; color = accent })
                canvas.drawRoundRect(40f, 38f, 60f, 41f, 1.5f, 1.5f, light)
                canvas.drawRoundRect(40f, 46f, 56f, 49f, 1.5f, 1.5f, light)
                canvas.drawRoundRect(40f, 54f, 59f, 57f, 1.5f, 1.5f, light)
                canvas.drawCircle(50f, 83f, 2.2f, light)
                canvas.drawCircle(50f, 12f, 2f, light)
            }
            Kind.TASKS -> {
                canvas.drawRoundRect(31f, 24f, 39f, 32f, 1.5f, 1.5f, light)
                canvas.drawRoundRect(31f, 43f, 39f, 51f, 1.5f, 1.5f, light)
                canvas.drawRoundRect(31f, 62f, 39f, 70f, 1.5f, 1.5f, light)
                for (y in listOf(28f, 47f, 66f)) {
                    canvas.drawRoundRect(46f, y - 2f, 71f, y + 2f, 2f, 2f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFE8F3FC.toInt() })
                }
                canvas.drawLine(33f, 28f, 35f, 30f, Paint(line).apply { strokeWidth = 1.6f })
                canvas.drawLine(35f, 30f, 38f, 25f, Paint(line).apply { strokeWidth = 1.6f })
            }
            Kind.SHIELD -> {
                val inner = Path().apply {
                    moveTo(50f, 20f); lineTo(72f, 28f); lineTo(69f, 55f)
                    quadTo(64f, 70f, 50f, 79f); quadTo(36f, 70f, 31f, 55f); lineTo(28f, 28f); close()
                }
                canvas.drawPath(inner, Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    shader = LinearGradient(30f, 20f, 70f, 80f, intArrayOf(0xFFF0FAFF.toInt(), accent, 0xFF17334F.toInt()), null, Shader.TileMode.CLAMP)
                })
                canvas.drawLine(40f, 49f, 47f, 57f, Paint(line).apply { strokeWidth = 5f; color = 0xFF082137.toInt() })
                canvas.drawLine(47f, 57f, 62f, 39f, Paint(line).apply { strokeWidth = 5f; color = 0xFF082137.toInt() })
                canvas.drawLine(40f, 47f, 47f, 55f, Paint(line).apply { strokeWidth = 2.4f; color = Color.WHITE })
                canvas.drawLine(47f, 55f, 62f, 37f, Paint(line).apply { strokeWidth = 2.4f; color = Color.WHITE })
            }
            Kind.MODULES -> {
                for ((x, y) in listOf(25f to 29f, 59f to 57f)) {
                    canvas.drawRoundRect(x, y, x + 22f, y + 22f, 4f, 4f, dark)
                    canvas.drawRoundRect(x + 3f, y + 3f, x + 19f, y + 19f, 3f, 3f, Paint(Paint.ANTI_ALIAS_FLAG).apply {
                        shader = LinearGradient(x, y, x + 20f, y + 20f, intArrayOf(0xFFFFFFFF.toInt(), accent, 0xFF17283E.toInt()), null, Shader.TileMode.CLAMP)
                    })
                    canvas.drawCircle(x + 11f, y + 11f, 3f, light)
                }
                canvas.drawLine(47f, 40f, 59f, 52f, Paint(line).apply { strokeWidth = 2.5f; color = accent })
            }
            Kind.LOGS -> {
                val ys = listOf(29f, 43f, 57f, 71f)
                ys.forEachIndexed { index, y ->
                    canvas.drawCircle(32f, y, 2.4f, light)
                    canvas.drawRoundRect(40f, y - 1.8f, 70f - index * 4f, y + 1.8f, 1.8f, 1.8f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = if (index == 0) accent else 0xFFE4F0FA.toInt() })
                }
                canvas.drawLine(28f, 18f, 72f, 18f, Paint(line).apply { strokeWidth = 1.2f; color = accent })
            }
            Kind.PALETTE -> {
                val dots = listOf(34f to 36f, 51f to 27f, 68f to 39f, 34f to 58f)
                val colors = listOf(0xFFFF5B50.toInt(), 0xFFF6C64B.toInt(), 0xFF5EDC9B.toInt(), 0xFF52BFFF.toInt())
                dots.forEachIndexed { index, point ->
                    canvas.drawCircle(point.first + 1f, point.second + 2f, 6.2f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0x99000000.toInt() })
                    canvas.drawCircle(point.first, point.second, 5.6f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = colors[index] })
                    canvas.drawArc(RectF(point.first - 4f, point.second - 4f, point.first + 4f, point.second + 4f), 205f, 115f, false, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; style = Paint.Style.STROKE; strokeWidth = 1.2f })
                }
            }
        }
    }

    private fun drawPackFinish(canvas: Canvas) {
        when (pack) {
            "SAMURAI" -> {
                val mark = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = 0xFFFF6A55.toInt(); style = Paint.Style.STROKE
                    strokeWidth = 3.5f; strokeCap = Paint.Cap.ROUND
                    setShadowLayer(4f, 0f, 1f, 0xCCFF3B30.toInt())
                }
                canvas.drawLine(69f, 14f, 84f, 29f, mark)
                canvas.drawLine(65f, 18f, 80f, 33f, mark)
                canvas.drawCircle(81f, 17f, 3f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFFFD5C9.toInt() })
            }
            "MINIMAL" -> canvas.drawCircle(50f, 50f, 45f, Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = 0xBFFFFFFF.toInt(); style = Paint.Style.STROKE; strokeWidth = 1f
            })
            "MONO" -> {
                canvas.drawCircle(50f, 50f, 42f, Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = 0x99FFFFFF.toInt(); style = Paint.Style.STROKE; strokeWidth = 1.4f
                })
                canvas.drawCircle(50f, 50f, 38f, Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = 0x557F8B99; style = Paint.Style.STROKE; strokeWidth = 1f
                })
            }
            else -> canvas.drawCircle(50f, 50f, 46f, Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = 0x8842E8FF.toInt(); style = Paint.Style.STROKE; strokeWidth = 1.5f
                setShadowLayer(7f, 0f, 0f, 0xFF20CFFF.toInt())
            })
        }
    }

    private fun metalPaint() = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        val shadowTone = when (kind) {
            Kind.HOME -> 0xFF70451D.toInt()
            Kind.ENGINE -> 0xFF145B5C.toInt()
            Kind.DEVICE -> 0xFF173F78.toInt()
            Kind.TASKS -> 0xFF205A38.toInt()
            Kind.SHIELD -> 0xFF203F79.toInt()
            Kind.MODULES -> 0xFF4B2879.toInt()
            Kind.LOGS -> 0xFF74401F.toInt()
            Kind.PALETTE -> 0xFF70234F.toInt()
        }
        val colors = when (pack) {
            "SAMURAI" -> intArrayOf(0xFFFFF0E2.toInt(), accent, 0xFF8B1E27.toInt(), 0xFF210B16.toInt())
            "MINIMAL" -> intArrayOf(0xFFFFFFFF.toInt(), accent, 0xFF647789.toInt(), 0xFF172330.toInt())
            "MONO" -> intArrayOf(0xFFFFFFFF.toInt(), accent, 0xFF737B86.toInt(), 0xFF171B22.toInt())
            else -> intArrayOf(0xFFFFFFFF.toInt(), accent, shadowTone, 0xFF07101F.toInt())
        }
        shader = LinearGradient(12f, 8f, 86f, 94f, colors, null, Shader.TileMode.CLAMP)
    }
}