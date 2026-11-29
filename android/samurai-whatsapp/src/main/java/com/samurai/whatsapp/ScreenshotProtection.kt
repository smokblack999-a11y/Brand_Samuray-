package com.samurai.whatsapp

import android.content.Context

/** User-controlled screenshot/recents protection preference, independent of App Lock. */
internal object ScreenshotProtection {
    private const val PREFS = "samurai_screenshot_protection_v1"
    private const val KEY_ENABLED = "enabled"

    fun isEnabled(context: Context): Boolean =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_ENABLED, false)

    fun setEnabled(context: Context, enabled: Boolean) {
        check(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit().putBoolean(KEY_ENABLED, enabled).commit()) {
            "Could not save screenshot protection setting"
        }
    }

    internal fun clearForTest(context: Context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().commit()
    }
}
