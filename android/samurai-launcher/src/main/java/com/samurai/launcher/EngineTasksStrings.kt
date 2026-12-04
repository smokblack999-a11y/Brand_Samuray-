package com.samurai.launcher

internal object EngineTasksStrings {
    private val values = mapOf(
        "ru" to mapOf(
            "title" to "КОНСОЛЬ ОПЕРАЦИЙ",
            "intro" to "Просмотр задач движка и создание черновиков. Здесь нет автоматического планирования или запуска.",
            "refresh" to "ОБНОВИТЬ СПИСОК",
            "create" to "СОЗДАТЬ ЧЕРНОВИК",
            "name" to "Название задачи",
            "goal" to "Что должен сделать движок? (10–5000 символов)",
            "url" to "Стартовый HTTPS URL",
            "success" to "Критерий A: часть URL успешного результата",
            "alternate" to "Критерий B: текст альтернативного результата",
            "empty" to "ЗАДАЧ ПОКА НЕТ",
            "loading" to "ЗАГРУЗКА ЗАДАЧ...",
            "created" to "ЧЕРНОВИК СОЗДАН · %1${'",
            "failed" to "ОШИБКА · %1$s",
            "no_connection" to "СНАЧАЛА ПОДКЛЮЧИ ENGINE",
            "connect" to "НАСТРОИТЬ ПОДКЛЮЧЕНИЕ",
            "safety" to "Новые задачи создаются только со статусом draft и run_mode=dry_run. Кнопок Plan / Run здесь нет.",
            "step" to "ШАГОВ: %1$d",
            "status" to "СТАТУС: %1$s"
        ),
        "kk" to mapOf(
            "title" to "ОПЕРАЦИЯЛАР КОНСОЛІ",
            "intro" to "Қозғалтқыш тапсырмаларын көру және нобай жасау. Мұнда автоматты жоспарлау немесе іске қосу жоқ.",
            "refresh" to "ТІЗІМДІ ЖАҢАРТУ",
            "create" to "НОБАЙ ЖАСАУ",
            "name" to "Тапсырма атауы",
            "goal" to "Қозғалтқыш не істеуі керек? (10–5000 таңба)",
            "url" to "Бастапқы HTTPS URL",
            "success" to "A шарты: сәтті нәтиже URL бөлімі",
            "alternate" to "B шарты: балама нәтиже мәтіні",
            "empty" to "ӘЗІРГЕ ТАПСЫРМАЛАР ЖОҚ",
            "loading" to "ТАПСЫРМАЛАР ЖҮКТЕЛУДЕ...",
            "created" to "НОБАЙ ЖАСАЛДЫ · %1$s",
            "failed" to "ҚАТЕ · %1$s",
            "no_connection" to "АЛДЫМЕН ENGINE ҚОС",
            "connect" to "ҚОСЫЛУДЫ БАПТАУ",
            "safety" to "Жаңа тапсырмалар тек draft және run_mode=dry_run күйінде жасалады. Plan / Run батырмалары жоқ.",
            "step" to "ҚАДАМДАР: %1$d",
            "status" to "КҮЙІ: %1$s"
        ),
        "en" to mapOf(
            "title" to "OPERATIONS CONSOLE",
            "intro" to "View engine tasks and create drafts. No automatic planning or execution is performed here.",
            "refresh" to "REFRESH TASKS",
            "create" to "CREATE DRAFT",
            "name" to "Task name",
            "goal" to "What should the engine do? (10–5000 characters)",
            "url" to "Starting HTTPS URL",
            "success" to "Outcome A: success URL substring",
            "alternate" to "Outcome B: alternate result text",
            "empty" to "NO TASKS YET",
            "loading" to "LOADING TASKS...",
            "created" to "DRAFT CREATED · %1$s",
            "failed" to "ERROR · %1$s",
            "no_connection" to "CONNECT ENGINE FIRST",
            "connect" to "OPEN CONNECTION SETTINGS",
            "safety" to "New tasks are created as draft with run_mode=dry_run. No Plan / Run controls are exposed here.",
            "step" to "STEPS: %1$d",
            "status" to "STATUS: %1$s"
        )
    )

    fun get(language: String, key: String): String =
        values[language]?.get(key) ?: values["en"]?.get(key) ?: key
}
}s",
            "failed" to "ОШИБКА · %1${'",
            "no_connection" to "СНАЧАЛА ПОДКЛЮЧИ ENGINE",
            "connect" to "НАСТРОИТЬ ПОДКЛЮЧЕНИЕ",
            "safety" to "Новые задачи создаются только со статусом draft и run_mode=dry_run. Кнопок Plan / Run здесь нет.",
            "step" to "ШАГОВ: %1$d",
            "status" to "СТАТУС: %1$s"
        ),
        "kk" to mapOf(
            "title" to "ОПЕРАЦИЯЛАР КОНСОЛІ",
            "intro" to "Қозғалтқыш тапсырмаларын көру және нобай жасау. Мұнда автоматты жоспарлау немесе іске қосу жоқ.",
            "refresh" to "ТІЗІМДІ ЖАҢАРТУ",
            "create" to "НОБАЙ ЖАСАУ",
            "name" to "Тапсырма атауы",
            "goal" to "Қозғалтқыш не істеуі керек? (10–5000 таңба)",
            "url" to "Бастапқы HTTPS URL",
            "success" to "A шарты: сәтті нәтиже URL бөлімі",
            "alternate" to "B шарты: балама нәтиже мәтіні",
            "empty" to "ӘЗІРГЕ ТАПСЫРМАЛАР ЖОҚ",
            "loading" to "ТАПСЫРМАЛАР ЖҮКТЕЛУДЕ...",
            "created" to "НОБАЙ ЖАСАЛДЫ · %1$s",
            "failed" to "ҚАТЕ · %1$s",
            "no_connection" to "АЛДЫМЕН ENGINE ҚОС",
            "connect" to "ҚОСЫЛУДЫ БАПТАУ",
            "safety" to "Жаңа тапсырмалар тек draft және run_mode=dry_run күйінде жасалады. Plan / Run батырмалары жоқ.",
            "step" to "ҚАДАМДАР: %1$d",
            "status" to "КҮЙІ: %1$s"
        ),
        "en" to mapOf(
            "title" to "OPERATIONS CONSOLE",
            "intro" to "View engine tasks and create drafts. No automatic planning or execution is performed here.",
            "refresh" to "REFRESH TASKS",
            "create" to "CREATE DRAFT",
            "name" to "Task name",
            "goal" to "What should the engine do? (10–5000 characters)",
            "url" to "Starting HTTPS URL",
            "success" to "Outcome A: success URL substring",
            "alternate" to "Outcome B: alternate result text",
            "empty" to "NO TASKS YET",
            "loading" to "LOADING TASKS...",
            "created" to "DRAFT CREATED · %1$s",
            "failed" to "ERROR · %1$s",
            "no_connection" to "CONNECT ENGINE FIRST",
            "connect" to "OPEN CONNECTION SETTINGS",
            "safety" to "New tasks are created as draft with run_mode=dry_run. No Plan / Run controls are exposed here.",
            "step" to "STEPS: %1$d",
            "status" to "STATUS: %1$s"
        )
    )

    fun get(language: String, key: String): String =
        values[language]?.get(key) ?: values["en"]?.get(key) ?: key
}
}s",
            "no_connection" to "СНАЧАЛА ПОДКЛЮЧИ ENGINE",
            "connect" to "НАСТРОИТЬ ПОДКЛЮЧЕНИЕ",
            "safety" to "Новые задачи создаются только со статусом draft и run_mode=dry_run. Кнопок Plan / Run здесь нет.",
            "step" to "ШАГОВ: %1${'",
            "status" to "СТАТУС: %1$s"
        ),
        "kk" to mapOf(
            "title" to "ОПЕРАЦИЯЛАР КОНСОЛІ",
            "intro" to "Қозғалтқыш тапсырмаларын көру және нобай жасау. Мұнда автоматты жоспарлау немесе іске қосу жоқ.",
            "refresh" to "ТІЗІМДІ ЖАҢАРТУ",
            "create" to "НОБАЙ ЖАСАУ",
            "name" to "Тапсырма атауы",
            "goal" to "Қозғалтқыш не істеуі керек? (10–5000 таңба)",
            "url" to "Бастапқы HTTPS URL",
            "success" to "A шарты: сәтті нәтиже URL бөлімі",
            "alternate" to "B шарты: балама нәтиже мәтіні",
            "empty" to "ӘЗІРГЕ ТАПСЫРМАЛАР ЖОҚ",
            "loading" to "ТАПСЫРМАЛАР ЖҮКТЕЛУДЕ...",
            "created" to "НОБАЙ ЖАСАЛДЫ · %1$s",
            "failed" to "ҚАТЕ · %1$s",
            "no_connection" to "АЛДЫМЕН ENGINE ҚОС",
            "connect" to "ҚОСЫЛУДЫ БАПТАУ",
            "safety" to "Жаңа тапсырмалар тек draft және run_mode=dry_run күйінде жасалады. Plan / Run батырмалары жоқ.",
            "step" to "ҚАДАМДАР: %1$d",
            "status" to "КҮЙІ: %1$s"
        ),
        "en" to mapOf(
            "title" to "OPERATIONS CONSOLE",
            "intro" to "View engine tasks and create drafts. No automatic planning or execution is performed here.",
            "refresh" to "REFRESH TASKS",
            "create" to "CREATE DRAFT",
            "name" to "Task name",
            "goal" to "What should the engine do? (10–5000 characters)",
            "url" to "Starting HTTPS URL",
            "success" to "Outcome A: success URL substring",
            "alternate" to "Outcome B: alternate result text",
            "empty" to "NO TASKS YET",
            "loading" to "LOADING TASKS...",
            "created" to "DRAFT CREATED · %1$s",
            "failed" to "ERROR · %1$s",
            "no_connection" to "CONNECT ENGINE FIRST",
            "connect" to "OPEN CONNECTION SETTINGS",
            "safety" to "New tasks are created as draft with run_mode=dry_run. No Plan / Run controls are exposed here.",
            "step" to "STEPS: %1$d",
            "status" to "STATUS: %1$s"
        )
    )

    fun get(language: String, key: String): String =
        values[language]?.get(key) ?: values["en"]?.get(key) ?: key
}
}d",
            "status" to "СТАТУС: %1${'"
        ),
        "kk" to mapOf(
            "title" to "ОПЕРАЦИЯЛАР КОНСОЛІ",
            "intro" to "Қозғалтқыш тапсырмаларын көру және нобай жасау. Мұнда автоматты жоспарлау немесе іске қосу жоқ.",
            "refresh" to "ТІЗІМДІ ЖАҢАРТУ",
            "create" to "НОБАЙ ЖАСАУ",
            "name" to "Тапсырма атауы",
            "goal" to "Қозғалтқыш не істеуі керек? (10–5000 таңба)",
            "url" to "Бастапқы HTTPS URL",
            "success" to "A шарты: сәтті нәтиже URL бөлімі",
            "alternate" to "B шарты: балама нәтиже мәтіні",
            "empty" to "ӘЗІРГЕ ТАПСЫРМАЛАР ЖОҚ",
            "loading" to "ТАПСЫРМАЛАР ЖҮКТЕЛУДЕ...",
            "created" to "НОБАЙ ЖАСАЛДЫ · %1$s",
            "failed" to "ҚАТЕ · %1$s",
            "no_connection" to "АЛДЫМЕН ENGINE ҚОС",
            "connect" to "ҚОСЫЛУДЫ БАПТАУ",
            "safety" to "Жаңа тапсырмалар тек draft және run_mode=dry_run күйінде жасалады. Plan / Run батырмалары жоқ.",
            "step" to "ҚАДАМДАР: %1$d",
            "status" to "КҮЙІ: %1$s"
        ),
        "en" to mapOf(
            "title" to "OPERATIONS CONSOLE",
            "intro" to "View engine tasks and create drafts. No automatic planning or execution is performed here.",
            "refresh" to "REFRESH TASKS",
            "create" to "CREATE DRAFT",
            "name" to "Task name",
            "goal" to "What should the engine do? (10–5000 characters)",
            "url" to "Starting HTTPS URL",
            "success" to "Outcome A: success URL substring",
            "alternate" to "Outcome B: alternate result text",
            "empty" to "NO TASKS YET",
            "loading" to "LOADING TASKS...",
            "created" to "DRAFT CREATED · %1$s",
            "failed" to "ERROR · %1$s",
            "no_connection" to "CONNECT ENGINE FIRST",
            "connect" to "OPEN CONNECTION SETTINGS",
            "safety" to "New tasks are created as draft with run_mode=dry_run. No Plan / Run controls are exposed here.",
            "step" to "STEPS: %1$d",
            "status" to "STATUS: %1$s"
        )
    )

    fun get(language: String, key: String): String =
        values[language]?.get(key) ?: values["en"]?.get(key) ?: key
}
}s"
        ),
        "kk" to mapOf(
            "title" to "ОПЕРАЦИЯЛАР КОНСОЛІ",
            "intro" to "Қозғалтқыш тапсырмаларын көру және нобай жасау. Мұнда автоматты жоспарлау немесе іске қосу жоқ.",
            "refresh" to "ТІЗІМДІ ЖАҢАРТУ",
            "create" to "НОБАЙ ЖАСАУ",
            "name" to "Тапсырма атауы",
            "goal" to "Қозғалтқыш не істеуі керек? (10–5000 таңба)",
            "url" to "Бастапқы HTTPS URL",
            "success" to "A шарты: сәтті нәтиже URL бөлімі",
            "alternate" to "B шарты: балама нәтиже мәтіні",
            "empty" to "ӘЗІРГЕ ТАПСЫРМАЛАР ЖОҚ",
            "loading" to "ТАПСЫРМАЛАР ЖҮКТЕЛУДЕ...",
            "created" to "НОБАЙ ЖАСАЛДЫ · %1${'",
            "failed" to "ҚАТЕ · %1$s",
            "no_connection" to "АЛДЫМЕН ENGINE ҚОС",
            "connect" to "ҚОСЫЛУДЫ БАПТАУ",
            "safety" to "Жаңа тапсырмалар тек draft және run_mode=dry_run күйінде жасалады. Plan / Run батырмалары жоқ.",
            "step" to "ҚАДАМДАР: %1$d",
            "status" to "КҮЙІ: %1$s"
        ),
        "en" to mapOf(
            "title" to "OPERATIONS CONSOLE",
            "intro" to "View engine tasks and create drafts. No automatic planning or execution is performed here.",
            "refresh" to "REFRESH TASKS",
            "create" to "CREATE DRAFT",
            "name" to "Task name",
            "goal" to "What should the engine do? (10–5000 characters)",
            "url" to "Starting HTTPS URL",
            "success" to "Outcome A: success URL substring",
            "alternate" to "Outcome B: alternate result text",
            "empty" to "NO TASKS YET",
            "loading" to "LOADING TASKS...",
            "created" to "DRAFT CREATED · %1$s",
            "failed" to "ERROR · %1$s",
            "no_connection" to "CONNECT ENGINE FIRST",
            "connect" to "OPEN CONNECTION SETTINGS",
            "safety" to "New tasks are created as draft with run_mode=dry_run. No Plan / Run controls are exposed here.",
            "step" to "STEPS: %1$d",
            "status" to "STATUS: %1$s"
        )
    )

    fun get(language: String, key: String): String =
        values[language]?.get(key) ?: values["en"]?.get(key) ?: key
}
}s",
            "failed" to "ҚАТЕ · %1${'",
            "no_connection" to "АЛДЫМЕН ENGINE ҚОС",
            "connect" to "ҚОСЫЛУДЫ БАПТАУ",
            "safety" to "Жаңа тапсырмалар тек draft және run_mode=dry_run күйінде жасалады. Plan / Run батырмалары жоқ.",
            "step" to "ҚАДАМДАР: %1$d",
            "status" to "КҮЙІ: %1$s"
        ),
        "en" to mapOf(
            "title" to "OPERATIONS CONSOLE",
            "intro" to "View engine tasks and create drafts. No automatic planning or execution is performed here.",
            "refresh" to "REFRESH TASKS",
            "create" to "CREATE DRAFT",
            "name" to "Task name",
            "goal" to "What should the engine do? (10–5000 characters)",
            "url" to "Starting HTTPS URL",
            "success" to "Outcome A: success URL substring",
            "alternate" to "Outcome B: alternate result text",
            "empty" to "NO TASKS YET",
            "loading" to "LOADING TASKS...",
            "created" to "DRAFT CREATED · %1$s",
            "failed" to "ERROR · %1$s",
            "no_connection" to "CONNECT ENGINE FIRST",
            "connect" to "OPEN CONNECTION SETTINGS",
            "safety" to "New tasks are created as draft with run_mode=dry_run. No Plan / Run controls are exposed here.",
            "step" to "STEPS: %1$d",
            "status" to "STATUS: %1$s"
        )
    )

    fun get(language: String, key: String): String =
        values[language]?.get(key) ?: values["en"]?.get(key) ?: key
}
}s",
            "no_connection" to "АЛДЫМЕН ENGINE ҚОС",
            "connect" to "ҚОСЫЛУДЫ БАПТАУ",
            "safety" to "Жаңа тапсырмалар тек draft және run_mode=dry_run күйінде жасалады. Plan / Run батырмалары жоқ.",
            "step" to "ҚАДАМДАР: %1${'",
            "status" to "КҮЙІ: %1$s"
        ),
        "en" to mapOf(
            "title" to "OPERATIONS CONSOLE",
            "intro" to "View engine tasks and create drafts. No automatic planning or execution is performed here.",
            "refresh" to "REFRESH TASKS",
            "create" to "CREATE DRAFT",
            "name" to "Task name",
            "goal" to "What should the engine do? (10–5000 characters)",
            "url" to "Starting HTTPS URL",
            "success" to "Outcome A: success URL substring",
            "alternate" to "Outcome B: alternate result text",
            "empty" to "NO TASKS YET",
            "loading" to "LOADING TASKS...",
            "created" to "DRAFT CREATED · %1$s",
            "failed" to "ERROR · %1$s",
            "no_connection" to "CONNECT ENGINE FIRST",
            "connect" to "OPEN CONNECTION SETTINGS",
            "safety" to "New tasks are created as draft with run_mode=dry_run. No Plan / Run controls are exposed here.",
            "step" to "STEPS: %1$d",
            "status" to "STATUS: %1$s"
        )
    )

    fun get(language: String, key: String): String =
        values[language]?.get(key) ?: values["en"]?.get(key) ?: key
}
}d",
            "status" to "КҮЙІ: %1${'"
        ),
        "en" to mapOf(
            "title" to "OPERATIONS CONSOLE",
            "intro" to "View engine tasks and create drafts. No automatic planning or execution is performed here.",
            "refresh" to "REFRESH TASKS",
            "create" to "CREATE DRAFT",
            "name" to "Task name",
            "goal" to "What should the engine do? (10–5000 characters)",
            "url" to "Starting HTTPS URL",
            "success" to "Outcome A: success URL substring",
            "alternate" to "Outcome B: alternate result text",
            "empty" to "NO TASKS YET",
            "loading" to "LOADING TASKS...",
            "created" to "DRAFT CREATED · %1$s",
            "failed" to "ERROR · %1$s",
            "no_connection" to "CONNECT ENGINE FIRST",
            "connect" to "OPEN CONNECTION SETTINGS",
            "safety" to "New tasks are created as draft with run_mode=dry_run. No Plan / Run controls are exposed here.",
            "step" to "STEPS: %1$d",
            "status" to "STATUS: %1$s"
        )
    )

    fun get(language: String, key: String): String =
        values[language]?.get(key) ?: values["en"]?.get(key) ?: key
}
}s"
        ),
        "en" to mapOf(
            "title" to "OPERATIONS CONSOLE",
            "intro" to "View engine tasks and create drafts. No automatic planning or execution is performed here.",
            "refresh" to "REFRESH TASKS",
            "create" to "CREATE DRAFT",
            "name" to "Task name",
            "goal" to "What should the engine do? (10–5000 characters)",
            "url" to "Starting HTTPS URL",
            "success" to "Outcome A: success URL substring",
            "alternate" to "Outcome B: alternate result text",
            "empty" to "NO TASKS YET",
            "loading" to "LOADING TASKS...",
            "created" to "DRAFT CREATED · %1${'",
            "failed" to "ERROR · %1$s",
            "no_connection" to "CONNECT ENGINE FIRST",
            "connect" to "OPEN CONNECTION SETTINGS",
            "safety" to "New tasks are created as draft with run_mode=dry_run. No Plan / Run controls are exposed here.",
            "step" to "STEPS: %1$d",
            "status" to "STATUS: %1$s"
        )
    )

    fun get(language: String, key: String): String =
        values[language]?.get(key) ?: values["en"]?.get(key) ?: key
}
}s",
            "failed" to "ERROR · %1${'",
            "no_connection" to "CONNECT ENGINE FIRST",
            "connect" to "OPEN CONNECTION SETTINGS",
            "safety" to "New tasks are created as draft with run_mode=dry_run. No Plan / Run controls are exposed here.",
            "step" to "STEPS: %1$d",
            "status" to "STATUS: %1$s"
        )
    )

    fun get(language: String, key: String): String =
        values[language]?.get(key) ?: values["en"]?.get(key) ?: key
}
}s",
            "no_connection" to "CONNECT ENGINE FIRST",
            "connect" to "OPEN CONNECTION SETTINGS",
            "safety" to "New tasks are created as draft with run_mode=dry_run. No Plan / Run controls are exposed here.",
            "step" to "STEPS: %1${'",
            "status" to "STATUS: %1$s"
        )
    )

    fun get(language: String, key: String): String =
        values[language]?.get(key) ?: values["en"]?.get(key) ?: key
}
}d",
            "status" to "STATUS: %1${'"
        )
    )

    fun get(language: String, key: String): String =
        values[language]?.get(key) ?: values["en"]?.get(key) ?: key
}
}s"
        )
    )

    fun get(language: String, key: String): String =
        values[language]?.get(key) ?: values["en"]?.get(key) ?: key
}
