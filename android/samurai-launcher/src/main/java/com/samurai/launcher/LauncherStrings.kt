package com.samurai.launcher

internal object LauncherStrings {
    private val ru = mapOf(
        "tagline" to "ТВОЁ УСТРОЙСТВО. ТВОИ ПРАВИЛА.",
        "theme" to "СТУДИЯ ТЕМ",
        "theme_sub" to "ЦВЕТА · ОБОИ · КНОПКИ",
        "engine" to "АВТОНОМНЫЙ ДВИЖОК",
        "engine_sub" to "ЗАЩИЩЁННОЕ ПОДКЛЮЧЕНИЕ / API",
        "deck" to "КОМАНДНАЯ ПАНЕЛЬ",
        "favorites" to "ИЗБРАННОЕ",
        "favorite_hint" to "Нажми, чтобы открыть · удерживай, чтобы закрепить",
        "apps" to "МАТРИЦА ПРИЛОЖЕНИЙ",
        "search" to "ПОИСК УСТАНОВЛЕННЫХ ПРИЛОЖЕНИЙ",
        "empty_favorites" to "НЕТ ЗАКРЕПЛЁННЫХ ПРИЛОЖЕНИЙ",
        "empty_apps" to "НЕТ ДОСТУПНЫХ ПРИЛОЖЕНИЙ",
        "empty_match" to "НЕТ СОВПАДЕНИЙ",
        "pinned" to "ЗАКРЕПЛЕНО",
        "open" to "ОТКРЫТЬ  ›",
        "apps_count" to "ПРИЛОЖЕНИЙ"
    )
    private val kk = mapOf(
        "tagline" to "СЕНІҢ ҚҰРЫЛҒЫҢ. СЕНІҢ ЕРЕЖЕЛЕРІҢ.",
        "theme" to "ТАҚЫРЫП СТУДИЯСЫ",
        "theme_sub" to "ТҮСТЕР · ТҰСҚАҒАЗ · ТҮЙМЕЛЕР",
        "engine" to "АВТОНОМДЫ ҚОЗҒАЛТҚЫШ",
        "engine_sub" to "ҚАУІПСІЗ ҚОСЫЛУ / API",
        "deck" to "БАСҚАРУ ПАНЕЛІ",
        "favorites" to "ТАҢДАУЛЫЛАР",
        "favorite_hint" to "Ашу үшін бас · бекіту үшін ұстап тұр",
        "apps" to "ҚОЛДАНБАЛАР МАТРИЦАСЫ",
        "search" to "ОРНАТЫЛҒАН ҚОЛДАНБАЛАРДЫ ІЗДЕУ",
        "empty_favorites" to "БЕКІТІЛГЕН ҚОЛДАНБАЛАР ЖОҚ",
        "empty_apps" to "ҚОЛЖЕТІМДІ ҚОЛДАНБАЛАР ЖОҚ",
        "empty_match" to "СӘЙКЕСТІК ЖОҚ",
        "pinned" to "БЕКІТІЛГЕН",
        "open" to "АШУ  ›",
        "apps_count" to "ҚОЛДАНБА"
    )
    private val en = mapOf(
        "tagline" to "YOUR DEVICE. YOUR RULES.",
        "theme" to "THEME STUDIO",
        "theme_sub" to "COLORS · WALLPAPER · BUTTONS",
        "engine" to "AUTONOMOUS ENGINE",
        "engine_sub" to "SECURE CONNECTION / API",
        "deck" to "COMMAND DECK",
        "favorites" to "FAVORITES",
        "favorite_hint" to "Tap to launch · hold to pin or unpin",
        "apps" to "APP MATRIX",
        "search" to "SEARCH INSTALLED APPS",
        "empty_favorites" to "NO FAVORITES PINNED",
        "empty_apps" to "NO LAUNCHABLE APPS FOUND",
        "empty_match" to "NO MATCHING APPS",
        "pinned" to "PINNED",
        "open" to "OPEN  ›",
        "apps_count" to "APPS"
    )

    fun get(language: String, key: String): String =
        when (language) { "kk" -> kk[key]; "en" -> en[key]; else -> ru[key] } ?: en[key] ?: key
}
