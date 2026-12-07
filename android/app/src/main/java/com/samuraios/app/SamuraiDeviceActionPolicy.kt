package com.samuraios.app

object SamuraiDeviceActionPolicy {
    private val packagePattern = Regex("^[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z][A-Za-z0-9_]*)+$")

    fun validPackageName(value: String): Boolean =
        value.length in 3..255 && packagePattern.matches(value)

    fun validTextInput(value: String): Boolean =
        value.isNotEmpty() && value.length <= 2048 && '\u0000' !in value

    fun validSwipe(
        x1: Float, y1: Float, x2: Float, y2: Float,
        width: Int, height: Int, durationMs: Long
    ): Boolean {
        if (width <= 0 || height <= 0 || durationMs !in 120..1200) return false
        val coords = listOf(x1, y1, x2, y2)
        if (coords.any { !it.isFinite() }) return false
        return coords.all { it >= 0f } &&
            x1 < width && x2 < width && y1 < height && y2 < height &&
            kotlin.math.hypot((x2 - x1).toDouble(), (y2 - y1).toDouble()) >= 24.0
    }
}
