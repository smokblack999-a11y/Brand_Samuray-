package com.samuraios.app.monitor
import android.content.Context
object MonitorConfig {
    private const val PREFS = "samurai_telegram_monitor_v1"
    fun isEnabled(context: Context): Boolean = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("enabled", false)
    fun selectedChatTitle(context: Context): String? = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("selected_chat_title", null)?.trim()?.takeIf { it.isNotEmpty() }
    fun configure(context: Context, enabled: Boolean, chatTitle: String) {
        require(chatTitle.isNotBlank()) { "Укажи название личного чата" }
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putBoolean("enabled", enabled).putString("selected_chat_title", chatTitle.trim()).apply()
    }
}
