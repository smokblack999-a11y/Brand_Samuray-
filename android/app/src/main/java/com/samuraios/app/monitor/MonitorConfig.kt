package com.samuraios.app.monitor
import android.content.Context
import android.util.Base64

object MonitorConfig {
    private const val PREFS = "samurai_telegram_monitor_v1"
    fun isEnabled(context: Context): Boolean = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("enabled", false)
    fun selectedChatTitle(context: Context): String? = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("selected_chat_title", null)?.trim()?.takeIf { it.isNotEmpty() }
    fun configure(context: Context, enabled: Boolean, chatTitle: String) {
        require(chatTitle.isNotBlank()) { "Укажи название личного чата" }
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putBoolean("enabled", enabled).putString("selected_chat_title", chatTitle.trim()).apply()
    }
    fun saveCoreApiKey(context: Context, apiKey: String) {
        require(apiKey.isNotBlank()) { "Core API key is empty" }
        val encrypted = MonitorCrypto.encrypt(apiKey.trim().toByteArray(Charsets.UTF_8))
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString("core_api_key_enc", Base64.encodeToString(encrypted, Base64.NO_WRAP)).apply()
    }
    fun coreApiKey(context: Context): String? = runCatching {
        val encoded = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("core_api_key_enc", null) ?: return null
        String(MonitorCrypto.decrypt(Base64.decode(encoded, Base64.NO_WRAP)), Charsets.UTF_8)
    }.getOrNull()
}
