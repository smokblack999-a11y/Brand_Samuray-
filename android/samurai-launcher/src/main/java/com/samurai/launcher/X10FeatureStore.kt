package com.samurai.launcher

import android.content.Context

class X10FeatureStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("samurai_x10_features_v1", Context.MODE_PRIVATE)
    fun liveCoreEnabled() = prefs.getBoolean("live_core_enabled", false)
    fun setLiveCoreEnabled(enabled: Boolean) { prefs.edit().putBoolean("live_core_enabled", enabled).apply() }
    fun iconStyle() = prefs.getString("icon_style", "squircle") ?: "squircle"
    fun setIconStyle(style: String) {
        prefs.edit().putString("icon_style", if (style in setOf("squircle", "circle", "square")) style else "squircle").apply()
    }
    fun compactHud() = prefs.getBoolean("compact_hud", false)
    fun setCompactHud(enabled: Boolean) { prefs.edit().putBoolean("compact_hud", enabled).apply() }
}
