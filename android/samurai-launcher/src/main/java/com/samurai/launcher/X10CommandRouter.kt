package com.samurai.launcher

import java.util.Locale

data class X10AppTarget(val label: String, val packageName: String)
sealed class X10LocalCommand {
    data class LaunchApp(val target: X10AppTarget) : X10LocalCommand()
    object OpenSettings : X10LocalCommand()
    data class SearchApps(val query: String) : X10LocalCommand()
    object Unknown : X10LocalCommand()
}

/** Deterministic offline parser; no network, account, or API key. */
object X10CommandRouter {
    fun resolve(input: String, apps: List<X10AppTarget>): X10LocalCommand {
        val raw = input.trim()
        if (raw.isBlank()) return X10LocalCommand.Unknown
        val normalized = raw.lowercase(Locale.ROOT)
        if (normalized in setOf("настройки", "открой настройки", "открой системные настройки", "settings", "open settings")) {
            return X10LocalCommand.OpenSettings
        }
        val searchPrefix = listOf("найди ", "поиск ", "search ").firstOrNull { normalized.startsWith(it) }
        if (searchPrefix != null) {
            val query = raw.substring(searchPrefix.length).trim()
            return if (query.isBlank()) X10LocalCommand.Unknown else X10LocalCommand.SearchApps(query)
        }
        val launchPrefixes = listOf("открой ", "запусти ", "открыть ", "open ", "launch ")
        val target = launchPrefixes.firstOrNull { normalized.startsWith(it) }
            ?.let { raw.substring(it.length).trim() }?.takeIf { it.isNotBlank() } ?: raw
        val needle = when (target.lowercase(Locale.ROOT)) {
            "телеграм", "телега" -> "telegram"
            else -> target.lowercase(Locale.ROOT)
        }
        val match = apps.firstOrNull {
            it.label.lowercase(Locale.ROOT) == needle || it.packageName.lowercase(Locale.ROOT) == needle
        } ?: apps.firstOrNull {
            it.label.lowercase(Locale.ROOT).contains(needle) || it.packageName.lowercase(Locale.ROOT).contains(needle)
        }
        return match?.let { X10LocalCommand.LaunchApp(it) } ?: X10LocalCommand.Unknown
    }
}
