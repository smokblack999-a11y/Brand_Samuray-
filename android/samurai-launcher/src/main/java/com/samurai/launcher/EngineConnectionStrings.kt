package com.samurai.launcher

internal object EngineConnectionStrings {
    private val values = mapOf(
        "ru" to mapOf(
            "title" to "АВТОНОМНЫЙ ДВИЖОК / ПОДКЛЮЧЕНИЕ",
            "intro" to "Подключение к отдельному движку. Только HTTPS. Токен шифруется Android Keystore.",
            "endpoint" to "HTTPS-АДРЕС ДВИЖКА",
            "token" to "API-ТОКЕН",
            "verify" to "ПРОВЕРИТЬ HTTPS + ТОКЕН",
            "tasks" to "ОТКРЫТЬ КОНСОЛЬ ЗАДАЧ",
            "disconnect" to "ОТКЛЮЧИТЬ И УДАЛИТЬ ТОКЕН",
            "not_connected" to "НЕ ПОДКЛЮЧЕНО",
            "saved_unverified" to "КОНФИГУРАЦИЯ СОХРАНЕНА · СЕССИЯ НЕ ПРОВЕРЕНА",
            "verifying" to "ПРОВЕРКА TLS / HEALTH / AUTH...",
            "connected" to "ПОДКЛЮЧЕНО · ENGINE %1${'\nПланировщик настроен: %2$s\nЛимит действий: %3$d",
            "failed" to "ОШИБКА ПОДКЛЮЧЕНИЯ\n%1$s",
            "token_required" to "ТРЕБУЕТСЯ API-ТОКЕН",
            "details" to "Проверка вызывает GET /api/health и авторизованный GET /api/directions. Планирование и запуск задач не выполняются.",
            "cleared" to "ОТКЛЮЧЕНО · ЗАШИФРОВАННЫЕ ДАННЫЕ ОЧИЩЕНЫ",
            "yes" to "ДА",
            "no" to "НЕТ",
            "unknown_error" to "Неизвестная ошибка"
        ),
        "kk" to mapOf(
            "title" to "АВТОНОМДЫ ҚОЗҒАЛТҚЫШ / ҚОСЫЛУ",
            "intro" to "Бөлек қозғалтқышқа қосылу. Тек HTTPS. Токен Android Keystore арқылы шифрланады.",
            "endpoint" to "ҚОЗҒАЛТҚЫШТЫҢ HTTPS МЕКЕНЖАЙЫ",
            "token" to "API ТОКЕНІ",
            "verify" to "HTTPS + ТОКЕНДІ ТЕКСЕРУ",
            "tasks" to "ТАПСЫРМАЛАР КОНСОЛІН АШУ",
            "disconnect" to "АЖЫРАТУ ЖӘНЕ ТОКЕНДІ ӨШІРУ",
            "not_connected" to "ҚОСЫЛМАҒАН",
            "saved_unverified" to "БАПТАУ САҚТАЛДЫ · СЕССИЯ ТЕКСЕРІЛМЕДІ",
            "verifying" to "TLS / HEALTH / AUTH ТЕКСЕРІЛУДЕ...",
            "connected" to "ҚОСЫЛДЫ · ENGINE %1$s\nЖоспарлағыш бапталған: %2$s\nӘрекет шегі: %3$d",
            "failed" to "ҚОСЫЛУ ҚАТЕСІ\n%1$s",
            "token_required" to "API ТОКЕНІ ҚАЖЕТ",
            "details" to "Тексеру GET /api/health және авторизацияланған GET /api/directions сұрауларын орындайды. Жоспарлау мен іске қосу орындалмайды.",
            "cleared" to "АЖЫРАТЫЛДЫ · ШИФРЛАНҒАН ДЕРЕКТЕР ӨШІРІЛДІ",
            "yes" to "ИӘ",
            "no" to "ЖОҚ",
            "unknown_error" to "Белгісіз қате"
        ),
        "en" to mapOf(
            "title" to "AUTONOMOUS ENGINE / CONNECT",
            "intro" to "Connect to the separate engine. HTTPS only. Token is encrypted with Android Keystore.",
            "endpoint" to "ENGINE HTTPS ENDPOINT",
            "token" to "API TOKEN",
            "verify" to "VERIFY HTTPS + TOKEN",
            "tasks" to "OPEN TASK CONSOLE",
            "disconnect" to "DISCONNECT AND CLEAR TOKEN",
            "not_connected" to "NOT CONNECTED",
            "saved_unverified" to "SAVED CONFIGURATION · NOT VERIFIED IN THIS SESSION",
            "verifying" to "VERIFYING TLS / HEALTH / AUTH...",
            "connected" to "CONNECTED · ENGINE %1$s\nPlanner configured: %2$s\nMax actions: %3$d",
            "failed" to "CONNECTION FAILED\n%1$s",
            "token_required" to "TOKEN REQUIRED",
            "details" to "Checks GET /api/health and authenticated GET /api/directions. It does not plan or execute tasks.",
            "cleared" to "DISCONNECTED · ENCRYPTED CREDENTIALS CLEARED",
            "yes" to "YES",
            "no" to "NO",
            "unknown_error" to "Unknown error"
        )
    )

    fun get(language: String, key: String): String =
        values[language]?.get(key) ?: values["en"]?.get(key) ?: key
}
}s\nПланировщик настроен: %2${'\nЛимит действий: %3$d",
            "failed" to "ОШИБКА ПОДКЛЮЧЕНИЯ\n%1$s",
            "token_required" to "ТРЕБУЕТСЯ API-ТОКЕН",
            "details" to "Проверка вызывает GET /api/health и авторизованный GET /api/directions. Планирование и запуск задач не выполняются.",
            "cleared" to "ОТКЛЮЧЕНО · ЗАШИФРОВАННЫЕ ДАННЫЕ ОЧИЩЕНЫ",
            "yes" to "ДА",
            "no" to "НЕТ",
            "unknown_error" to "Неизвестная ошибка"
        ),
        "kk" to mapOf(
            "title" to "АВТОНОМДЫ ҚОЗҒАЛТҚЫШ / ҚОСЫЛУ",
            "intro" to "Бөлек қозғалтқышқа қосылу. Тек HTTPS. Токен Android Keystore арқылы шифрланады.",
            "endpoint" to "ҚОЗҒАЛТҚЫШТЫҢ HTTPS МЕКЕНЖАЙЫ",
            "token" to "API ТОКЕНІ",
            "verify" to "HTTPS + ТОКЕНДІ ТЕКСЕРУ",
            "tasks" to "ТАПСЫРМАЛАР КОНСОЛІН АШУ",
            "disconnect" to "АЖЫРАТУ ЖӘНЕ ТОКЕНДІ ӨШІРУ",
            "not_connected" to "ҚОСЫЛМАҒАН",
            "saved_unverified" to "БАПТАУ САҚТАЛДЫ · СЕССИЯ ТЕКСЕРІЛМЕДІ",
            "verifying" to "TLS / HEALTH / AUTH ТЕКСЕРІЛУДЕ...",
            "connected" to "ҚОСЫЛДЫ · ENGINE %1$s\nЖоспарлағыш бапталған: %2$s\nӘрекет шегі: %3$d",
            "failed" to "ҚОСЫЛУ ҚАТЕСІ\n%1$s",
            "token_required" to "API ТОКЕНІ ҚАЖЕТ",
            "details" to "Тексеру GET /api/health және авторизацияланған GET /api/directions сұрауларын орындайды. Жоспарлау мен іске қосу орындалмайды.",
            "cleared" to "АЖЫРАТЫЛДЫ · ШИФРЛАНҒАН ДЕРЕКТЕР ӨШІРІЛДІ",
            "yes" to "ИӘ",
            "no" to "ЖОҚ",
            "unknown_error" to "Белгісіз қате"
        ),
        "en" to mapOf(
            "title" to "AUTONOMOUS ENGINE / CONNECT",
            "intro" to "Connect to the separate engine. HTTPS only. Token is encrypted with Android Keystore.",
            "endpoint" to "ENGINE HTTPS ENDPOINT",
            "token" to "API TOKEN",
            "verify" to "VERIFY HTTPS + TOKEN",
            "tasks" to "OPEN TASK CONSOLE",
            "disconnect" to "DISCONNECT AND CLEAR TOKEN",
            "not_connected" to "NOT CONNECTED",
            "saved_unverified" to "SAVED CONFIGURATION · NOT VERIFIED IN THIS SESSION",
            "verifying" to "VERIFYING TLS / HEALTH / AUTH...",
            "connected" to "CONNECTED · ENGINE %1$s\nPlanner configured: %2$s\nMax actions: %3$d",
            "failed" to "CONNECTION FAILED\n%1$s",
            "token_required" to "TOKEN REQUIRED",
            "details" to "Checks GET /api/health and authenticated GET /api/directions. It does not plan or execute tasks.",
            "cleared" to "DISCONNECTED · ENCRYPTED CREDENTIALS CLEARED",
            "yes" to "YES",
            "no" to "NO",
            "unknown_error" to "Unknown error"
        )
    )

    fun get(language: String, key: String): String =
        values[language]?.get(key) ?: values["en"]?.get(key) ?: key
}
}s\nЛимит действий: %3${'",
            "failed" to "ОШИБКА ПОДКЛЮЧЕНИЯ\n%1$s",
            "token_required" to "ТРЕБУЕТСЯ API-ТОКЕН",
            "details" to "Проверка вызывает GET /api/health и авторизованный GET /api/directions. Планирование и запуск задач не выполняются.",
            "cleared" to "ОТКЛЮЧЕНО · ЗАШИФРОВАННЫЕ ДАННЫЕ ОЧИЩЕНЫ",
            "yes" to "ДА",
            "no" to "НЕТ",
            "unknown_error" to "Неизвестная ошибка"
        ),
        "kk" to mapOf(
            "title" to "АВТОНОМДЫ ҚОЗҒАЛТҚЫШ / ҚОСЫЛУ",
            "intro" to "Бөлек қозғалтқышқа қосылу. Тек HTTPS. Токен Android Keystore арқылы шифрланады.",
            "endpoint" to "ҚОЗҒАЛТҚЫШТЫҢ HTTPS МЕКЕНЖАЙЫ",
            "token" to "API ТОКЕНІ",
            "verify" to "HTTPS + ТОКЕНДІ ТЕКСЕРУ",
            "tasks" to "ТАПСЫРМАЛАР КОНСОЛІН АШУ",
            "disconnect" to "АЖЫРАТУ ЖӘНЕ ТОКЕНДІ ӨШІРУ",
            "not_connected" to "ҚОСЫЛМАҒАН",
            "saved_unverified" to "БАПТАУ САҚТАЛДЫ · СЕССИЯ ТЕКСЕРІЛМЕДІ",
            "verifying" to "TLS / HEALTH / AUTH ТЕКСЕРІЛУДЕ...",
            "connected" to "ҚОСЫЛДЫ · ENGINE %1$s\nЖоспарлағыш бапталған: %2$s\nӘрекет шегі: %3$d",
            "failed" to "ҚОСЫЛУ ҚАТЕСІ\n%1$s",
            "token_required" to "API ТОКЕНІ ҚАЖЕТ",
            "details" to "Тексеру GET /api/health және авторизацияланған GET /api/directions сұрауларын орындайды. Жоспарлау мен іске қосу орындалмайды.",
            "cleared" to "АЖЫРАТЫЛДЫ · ШИФРЛАНҒАН ДЕРЕКТЕР ӨШІРІЛДІ",
            "yes" to "ИӘ",
            "no" to "ЖОҚ",
            "unknown_error" to "Белгісіз қате"
        ),
        "en" to mapOf(
            "title" to "AUTONOMOUS ENGINE / CONNECT",
            "intro" to "Connect to the separate engine. HTTPS only. Token is encrypted with Android Keystore.",
            "endpoint" to "ENGINE HTTPS ENDPOINT",
            "token" to "API TOKEN",
            "verify" to "VERIFY HTTPS + TOKEN",
            "tasks" to "OPEN TASK CONSOLE",
            "disconnect" to "DISCONNECT AND CLEAR TOKEN",
            "not_connected" to "NOT CONNECTED",
            "saved_unverified" to "SAVED CONFIGURATION · NOT VERIFIED IN THIS SESSION",
            "verifying" to "VERIFYING TLS / HEALTH / AUTH...",
            "connected" to "CONNECTED · ENGINE %1$s\nPlanner configured: %2$s\nMax actions: %3$d",
            "failed" to "CONNECTION FAILED\n%1$s",
            "token_required" to "TOKEN REQUIRED",
            "details" to "Checks GET /api/health and authenticated GET /api/directions. It does not plan or execute tasks.",
            "cleared" to "DISCONNECTED · ENCRYPTED CREDENTIALS CLEARED",
            "yes" to "YES",
            "no" to "NO",
            "unknown_error" to "Unknown error"
        )
    )

    fun get(language: String, key: String): String =
        values[language]?.get(key) ?: values["en"]?.get(key) ?: key
}
}d",
            "failed" to "ОШИБКА ПОДКЛЮЧЕНИЯ\n%1${'",
            "token_required" to "ТРЕБУЕТСЯ API-ТОКЕН",
            "details" to "Проверка вызывает GET /api/health и авторизованный GET /api/directions. Планирование и запуск задач не выполняются.",
            "cleared" to "ОТКЛЮЧЕНО · ЗАШИФРОВАННЫЕ ДАННЫЕ ОЧИЩЕНЫ",
            "yes" to "ДА",
            "no" to "НЕТ",
            "unknown_error" to "Неизвестная ошибка"
        ),
        "kk" to mapOf(
            "title" to "АВТОНОМДЫ ҚОЗҒАЛТҚЫШ / ҚОСЫЛУ",
            "intro" to "Бөлек қозғалтқышқа қосылу. Тек HTTPS. Токен Android Keystore арқылы шифрланады.",
            "endpoint" to "ҚОЗҒАЛТҚЫШТЫҢ HTTPS МЕКЕНЖАЙЫ",
            "token" to "API ТОКЕНІ",
            "verify" to "HTTPS + ТОКЕНДІ ТЕКСЕРУ",
            "tasks" to "ТАПСЫРМАЛАР КОНСОЛІН АШУ",
            "disconnect" to "АЖЫРАТУ ЖӘНЕ ТОКЕНДІ ӨШІРУ",
            "not_connected" to "ҚОСЫЛМАҒАН",
            "saved_unverified" to "БАПТАУ САҚТАЛДЫ · СЕССИЯ ТЕКСЕРІЛМЕДІ",
            "verifying" to "TLS / HEALTH / AUTH ТЕКСЕРІЛУДЕ...",
            "connected" to "ҚОСЫЛДЫ · ENGINE %1$s\nЖоспарлағыш бапталған: %2$s\nӘрекет шегі: %3$d",
            "failed" to "ҚОСЫЛУ ҚАТЕСІ\n%1$s",
            "token_required" to "API ТОКЕНІ ҚАЖЕТ",
            "details" to "Тексеру GET /api/health және авторизацияланған GET /api/directions сұрауларын орындайды. Жоспарлау мен іске қосу орындалмайды.",
            "cleared" to "АЖЫРАТЫЛДЫ · ШИФРЛАНҒАН ДЕРЕКТЕР ӨШІРІЛДІ",
            "yes" to "ИӘ",
            "no" to "ЖОҚ",
            "unknown_error" to "Белгісіз қате"
        ),
        "en" to mapOf(
            "title" to "AUTONOMOUS ENGINE / CONNECT",
            "intro" to "Connect to the separate engine. HTTPS only. Token is encrypted with Android Keystore.",
            "endpoint" to "ENGINE HTTPS ENDPOINT",
            "token" to "API TOKEN",
            "verify" to "VERIFY HTTPS + TOKEN",
            "tasks" to "OPEN TASK CONSOLE",
            "disconnect" to "DISCONNECT AND CLEAR TOKEN",
            "not_connected" to "NOT CONNECTED",
            "saved_unverified" to "SAVED CONFIGURATION · NOT VERIFIED IN THIS SESSION",
            "verifying" to "VERIFYING TLS / HEALTH / AUTH...",
            "connected" to "CONNECTED · ENGINE %1$s\nPlanner configured: %2$s\nMax actions: %3$d",
            "failed" to "CONNECTION FAILED\n%1$s",
            "token_required" to "TOKEN REQUIRED",
            "details" to "Checks GET /api/health and authenticated GET /api/directions. It does not plan or execute tasks.",
            "cleared" to "DISCONNECTED · ENCRYPTED CREDENTIALS CLEARED",
            "yes" to "YES",
            "no" to "NO",
            "unknown_error" to "Unknown error"
        )
    )

    fun get(language: String, key: String): String =
        values[language]?.get(key) ?: values["en"]?.get(key) ?: key
}
}s",
            "token_required" to "ТРЕБУЕТСЯ API-ТОКЕН",
            "details" to "Проверка вызывает GET /api/health и авторизованный GET /api/directions. Планирование и запуск задач не выполняются.",
            "cleared" to "ОТКЛЮЧЕНО · ЗАШИФРОВАННЫЕ ДАННЫЕ ОЧИЩЕНЫ",
            "yes" to "ДА",
            "no" to "НЕТ",
            "unknown_error" to "Неизвестная ошибка"
        ),
        "kk" to mapOf(
            "title" to "АВТОНОМДЫ ҚОЗҒАЛТҚЫШ / ҚОСЫЛУ",
            "intro" to "Бөлек қозғалтқышқа қосылу. Тек HTTPS. Токен Android Keystore арқылы шифрланады.",
            "endpoint" to "ҚОЗҒАЛТҚЫШТЫҢ HTTPS МЕКЕНЖАЙЫ",
            "token" to "API ТОКЕНІ",
            "verify" to "HTTPS + ТОКЕНДІ ТЕКСЕРУ",
            "tasks" to "ТАПСЫРМАЛАР КОНСОЛІН АШУ",
            "disconnect" to "АЖЫРАТУ ЖӘНЕ ТОКЕНДІ ӨШІРУ",
            "not_connected" to "ҚОСЫЛМАҒАН",
            "saved_unverified" to "БАПТАУ САҚТАЛДЫ · СЕССИЯ ТЕКСЕРІЛМЕДІ",
            "verifying" to "TLS / HEALTH / AUTH ТЕКСЕРІЛУДЕ...",
            "connected" to "ҚОСЫЛДЫ · ENGINE %1${'\nЖоспарлағыш бапталған: %2$s\nӘрекет шегі: %3$d",
            "failed" to "ҚОСЫЛУ ҚАТЕСІ\n%1$s",
            "token_required" to "API ТОКЕНІ ҚАЖЕТ",
            "details" to "Тексеру GET /api/health және авторизацияланған GET /api/directions сұрауларын орындайды. Жоспарлау мен іске қосу орындалмайды.",
            "cleared" to "АЖЫРАТЫЛДЫ · ШИФРЛАНҒАН ДЕРЕКТЕР ӨШІРІЛДІ",
            "yes" to "ИӘ",
            "no" to "ЖОҚ",
            "unknown_error" to "Белгісіз қате"
        ),
        "en" to mapOf(
            "title" to "AUTONOMOUS ENGINE / CONNECT",
            "intro" to "Connect to the separate engine. HTTPS only. Token is encrypted with Android Keystore.",
            "endpoint" to "ENGINE HTTPS ENDPOINT",
            "token" to "API TOKEN",
            "verify" to "VERIFY HTTPS + TOKEN",
            "tasks" to "OPEN TASK CONSOLE",
            "disconnect" to "DISCONNECT AND CLEAR TOKEN",
            "not_connected" to "NOT CONNECTED",
            "saved_unverified" to "SAVED CONFIGURATION · NOT VERIFIED IN THIS SESSION",
            "verifying" to "VERIFYING TLS / HEALTH / AUTH...",
            "connected" to "CONNECTED · ENGINE %1$s\nPlanner configured: %2$s\nMax actions: %3$d",
            "failed" to "CONNECTION FAILED\n%1$s",
            "token_required" to "TOKEN REQUIRED",
            "details" to "Checks GET /api/health and authenticated GET /api/directions. It does not plan or execute tasks.",
            "cleared" to "DISCONNECTED · ENCRYPTED CREDENTIALS CLEARED",
            "yes" to "YES",
            "no" to "NO",
            "unknown_error" to "Unknown error"
        )
    )

    fun get(language: String, key: String): String =
        values[language]?.get(key) ?: values["en"]?.get(key) ?: key
}
}s\nЖоспарлағыш бапталған: %2${'\nӘрекет шегі: %3$d",
            "failed" to "ҚОСЫЛУ ҚАТЕСІ\n%1$s",
            "token_required" to "API ТОКЕНІ ҚАЖЕТ",
            "details" to "Тексеру GET /api/health және авторизацияланған GET /api/directions сұрауларын орындайды. Жоспарлау мен іске қосу орындалмайды.",
            "cleared" to "АЖЫРАТЫЛДЫ · ШИФРЛАНҒАН ДЕРЕКТЕР ӨШІРІЛДІ",
            "yes" to "ИӘ",
            "no" to "ЖОҚ",
            "unknown_error" to "Белгісіз қате"
        ),
        "en" to mapOf(
            "title" to "AUTONOMOUS ENGINE / CONNECT",
            "intro" to "Connect to the separate engine. HTTPS only. Token is encrypted with Android Keystore.",
            "endpoint" to "ENGINE HTTPS ENDPOINT",
            "token" to "API TOKEN",
            "verify" to "VERIFY HTTPS + TOKEN",
            "tasks" to "OPEN TASK CONSOLE",
            "disconnect" to "DISCONNECT AND CLEAR TOKEN",
            "not_connected" to "NOT CONNECTED",
            "saved_unverified" to "SAVED CONFIGURATION · NOT VERIFIED IN THIS SESSION",
            "verifying" to "VERIFYING TLS / HEALTH / AUTH...",
            "connected" to "CONNECTED · ENGINE %1$s\nPlanner configured: %2$s\nMax actions: %3$d",
            "failed" to "CONNECTION FAILED\n%1$s",
            "token_required" to "TOKEN REQUIRED",
            "details" to "Checks GET /api/health and authenticated GET /api/directions. It does not plan or execute tasks.",
            "cleared" to "DISCONNECTED · ENCRYPTED CREDENTIALS CLEARED",
            "yes" to "YES",
            "no" to "NO",
            "unknown_error" to "Unknown error"
        )
    )

    fun get(language: String, key: String): String =
        values[language]?.get(key) ?: values["en"]?.get(key) ?: key
}
}s\nӘрекет шегі: %3${'",
            "failed" to "ҚОСЫЛУ ҚАТЕСІ\n%1$s",
            "token_required" to "API ТОКЕНІ ҚАЖЕТ",
            "details" to "Тексеру GET /api/health және авторизацияланған GET /api/directions сұрауларын орындайды. Жоспарлау мен іске қосу орындалмайды.",
            "cleared" to "АЖЫРАТЫЛДЫ · ШИФРЛАНҒАН ДЕРЕКТЕР ӨШІРІЛДІ",
            "yes" to "ИӘ",
            "no" to "ЖОҚ",
            "unknown_error" to "Белгісіз қате"
        ),
        "en" to mapOf(
            "title" to "AUTONOMOUS ENGINE / CONNECT",
            "intro" to "Connect to the separate engine. HTTPS only. Token is encrypted with Android Keystore.",
            "endpoint" to "ENGINE HTTPS ENDPOINT",
            "token" to "API TOKEN",
            "verify" to "VERIFY HTTPS + TOKEN",
            "tasks" to "OPEN TASK CONSOLE",
            "disconnect" to "DISCONNECT AND CLEAR TOKEN",
            "not_connected" to "NOT CONNECTED",
            "saved_unverified" to "SAVED CONFIGURATION · NOT VERIFIED IN THIS SESSION",
            "verifying" to "VERIFYING TLS / HEALTH / AUTH...",
            "connected" to "CONNECTED · ENGINE %1$s\nPlanner configured: %2$s\nMax actions: %3$d",
            "failed" to "CONNECTION FAILED\n%1$s",
            "token_required" to "TOKEN REQUIRED",
            "details" to "Checks GET /api/health and authenticated GET /api/directions. It does not plan or execute tasks.",
            "cleared" to "DISCONNECTED · ENCRYPTED CREDENTIALS CLEARED",
            "yes" to "YES",
            "no" to "NO",
            "unknown_error" to "Unknown error"
        )
    )

    fun get(language: String, key: String): String =
        values[language]?.get(key) ?: values["en"]?.get(key) ?: key
}
}d",
            "failed" to "ҚОСЫЛУ ҚАТЕСІ\n%1${'",
            "token_required" to "API ТОКЕНІ ҚАЖЕТ",
            "details" to "Тексеру GET /api/health және авторизацияланған GET /api/directions сұрауларын орындайды. Жоспарлау мен іске қосу орындалмайды.",
            "cleared" to "АЖЫРАТЫЛДЫ · ШИФРЛАНҒАН ДЕРЕКТЕР ӨШІРІЛДІ",
            "yes" to "ИӘ",
            "no" to "ЖОҚ",
            "unknown_error" to "Белгісіз қате"
        ),
        "en" to mapOf(
            "title" to "AUTONOMOUS ENGINE / CONNECT",
            "intro" to "Connect to the separate engine. HTTPS only. Token is encrypted with Android Keystore.",
            "endpoint" to "ENGINE HTTPS ENDPOINT",
            "token" to "API TOKEN",
            "verify" to "VERIFY HTTPS + TOKEN",
            "tasks" to "OPEN TASK CONSOLE",
            "disconnect" to "DISCONNECT AND CLEAR TOKEN",
            "not_connected" to "NOT CONNECTED",
            "saved_unverified" to "SAVED CONFIGURATION · NOT VERIFIED IN THIS SESSION",
            "verifying" to "VERIFYING TLS / HEALTH / AUTH...",
            "connected" to "CONNECTED · ENGINE %1$s\nPlanner configured: %2$s\nMax actions: %3$d",
            "failed" to "CONNECTION FAILED\n%1$s",
            "token_required" to "TOKEN REQUIRED",
            "details" to "Checks GET /api/health and authenticated GET /api/directions. It does not plan or execute tasks.",
            "cleared" to "DISCONNECTED · ENCRYPTED CREDENTIALS CLEARED",
            "yes" to "YES",
            "no" to "NO",
            "unknown_error" to "Unknown error"
        )
    )

    fun get(language: String, key: String): String =
        values[language]?.get(key) ?: values["en"]?.get(key) ?: key
}
}s",
            "token_required" to "API ТОКЕНІ ҚАЖЕТ",
            "details" to "Тексеру GET /api/health және авторизацияланған GET /api/directions сұрауларын орындайды. Жоспарлау мен іске қосу орындалмайды.",
            "cleared" to "АЖЫРАТЫЛДЫ · ШИФРЛАНҒАН ДЕРЕКТЕР ӨШІРІЛДІ",
            "yes" to "ИӘ",
            "no" to "ЖОҚ",
            "unknown_error" to "Белгісіз қате"
        ),
        "en" to mapOf(
            "title" to "AUTONOMOUS ENGINE / CONNECT",
            "intro" to "Connect to the separate engine. HTTPS only. Token is encrypted with Android Keystore.",
            "endpoint" to "ENGINE HTTPS ENDPOINT",
            "token" to "API TOKEN",
            "verify" to "VERIFY HTTPS + TOKEN",
            "tasks" to "OPEN TASK CONSOLE",
            "disconnect" to "DISCONNECT AND CLEAR TOKEN",
            "not_connected" to "NOT CONNECTED",
            "saved_unverified" to "SAVED CONFIGURATION · NOT VERIFIED IN THIS SESSION",
            "verifying" to "VERIFYING TLS / HEALTH / AUTH...",
            "connected" to "CONNECTED · ENGINE %1${'\nPlanner configured: %2$s\nMax actions: %3$d",
            "failed" to "CONNECTION FAILED\n%1$s",
            "token_required" to "TOKEN REQUIRED",
            "details" to "Checks GET /api/health and authenticated GET /api/directions. It does not plan or execute tasks.",
            "cleared" to "DISCONNECTED · ENCRYPTED CREDENTIALS CLEARED",
            "yes" to "YES",
            "no" to "NO",
            "unknown_error" to "Unknown error"
        )
    )

    fun get(language: String, key: String): String =
        values[language]?.get(key) ?: values["en"]?.get(key) ?: key
}
}s\nPlanner configured: %2${'\nMax actions: %3$d",
            "failed" to "CONNECTION FAILED\n%1$s",
            "token_required" to "TOKEN REQUIRED",
            "details" to "Checks GET /api/health and authenticated GET /api/directions. It does not plan or execute tasks.",
            "cleared" to "DISCONNECTED · ENCRYPTED CREDENTIALS CLEARED",
            "yes" to "YES",
            "no" to "NO",
            "unknown_error" to "Unknown error"
        )
    )

    fun get(language: String, key: String): String =
        values[language]?.get(key) ?: values["en"]?.get(key) ?: key
}
}s\nMax actions: %3${'",
            "failed" to "CONNECTION FAILED\n%1$s",
            "token_required" to "TOKEN REQUIRED",
            "details" to "Checks GET /api/health and authenticated GET /api/directions. It does not plan or execute tasks.",
            "cleared" to "DISCONNECTED · ENCRYPTED CREDENTIALS CLEARED",
            "yes" to "YES",
            "no" to "NO",
            "unknown_error" to "Unknown error"
        )
    )

    fun get(language: String, key: String): String =
        values[language]?.get(key) ?: values["en"]?.get(key) ?: key
}
}d",
            "failed" to "CONNECTION FAILED\n%1${'",
            "token_required" to "TOKEN REQUIRED",
            "details" to "Checks GET /api/health and authenticated GET /api/directions. It does not plan or execute tasks.",
            "cleared" to "DISCONNECTED · ENCRYPTED CREDENTIALS CLEARED",
            "yes" to "YES",
            "no" to "NO",
            "unknown_error" to "Unknown error"
        )
    )

    fun get(language: String, key: String): String =
        values[language]?.get(key) ?: values["en"]?.get(key) ?: key
}
}s",
            "token_required" to "TOKEN REQUIRED",
            "details" to "Checks GET /api/health and authenticated GET /api/directions. It does not plan or execute tasks.",
            "cleared" to "DISCONNECTED · ENCRYPTED CREDENTIALS CLEARED",
            "yes" to "YES",
            "no" to "NO",
            "unknown_error" to "Unknown error"
        )
    )

    fun get(language: String, key: String): String =
        values[language]?.get(key) ?: values["en"]?.get(key) ?: key
}
