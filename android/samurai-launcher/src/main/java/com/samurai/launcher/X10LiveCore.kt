package com.samurai.launcher

import android.animation.ValueAnimator
import android.graphics.drawable.GradientDrawable
import android.view.View

class X10LiveCore(private val target: View) {
    private var animator: ValueAnimator? = null
    fun start(theme: SamuraiTheme, enabled: Boolean, powerSave: Boolean) {
        stop()
        if (!enabled || powerSave || !ValueAnimator.areAnimatorsEnabled()) {
            target.setBackgroundColor(theme.background)
            return
        }
        val from = theme.background
        val to = blend(theme.background, theme.accent, 0.13f)
        animator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 6200L
            repeatCount = ValueAnimator.INFINITE
            repeatMode = ValueAnimator.REVERSE
            addUpdateListener { animation ->
                val color = blend(from, to, animation.animatedValue as Float)
                target.background = GradientDrawable(
                    GradientDrawable.Orientation.TL_BR, intArrayOf(color, theme.surface, from)
                )
            }
            start()
        }
    }
    fun stop() { animator?.cancel(); animator = null }
    private fun blend(first: Int, second: Int, amount: Float): Int {
        val a = amount.coerceIn(0f, 1f)
        fun channel(shift: Int): Int {
            val x = (first ushr shift) and 0xFF
            val y = (second ushr shift) and 0xFF
            return (x + (y - x) * a).toInt().coerceIn(0, 255)
        }
        return (first and -0x1000000) or (channel(16) shl 16) or (channel(8) shl 8) or channel(0)
    }
}
