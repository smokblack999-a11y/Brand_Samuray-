package com.samurai.launcher

import java.util.Locale
import java.security.MessageDigest

data class DeviceControl(
    val label: String,
    val role: String,
    val packageName: String,
    val enabled: Boolean,
    val clickable: Boolean,
    val bounds: String
)

data class DeviceScreenObservation(
    val packageName: String,
    val controls: List<DeviceControl>,
    val truncated: Boolean,
    val fingerprint: String
)

sealed class TargetResolution {
    data class Found(val control: DeviceControl) : TargetResolution()
    data class Ambiguous(val count: Int) : TargetResolution()
    data object NotFound : TargetResolution()
    data class Blocked(val reason: String) : TargetResolution()
}

internal object X10DeviceAgentPolicy {
    private val tapPrefix = Regex(
        """^(?:(?:samurai|самурай)[\s,;:]*)?(?:нажми(?:\s+(?:на\s+)?кнопку)?|кликни(?:\s+(?:по\s+)?кнопке)?|tap|click)(?:\s+(?:on\s+the|on|the))?\s+(.+)$""",
        RegexOption.IGNORE_CASE
    )

    private val highRiskTerms = listOf(
        "оплат", "платёж", "платеж", "куп", "покуп", "удал", "стереть", "очист",
        "отправ", "посыл", "транзакц", "перевод", "соглас", "подтверд", "разреш",
        "подпис", "заказать", "pay", "payment", "buy", "purchase", "delete", "remove",
        "clear", "send", "submit", "transfer", "approve", "confirm", "subscribe",
        "checkout", "publish", "share", "install", "uninstall", "allow", "grant",
        "accept", "agree", "cancel", "reset", "logout", "log out", "sign out",
        "принять", "отмен", "сброс", "выйти", "выход"
    )
    private val highRiskExactLabels = setOf("ok", "yes", "да")

    private val sensitiveTerms = listOf(
        "парол", "password", "passcode", "otp", "одноразов", "смс-код", "код подтверж",
        "cvv", "cvc", "card number", "номер карты", "секрет"
    )

    private val emailPattern = Regex("""(?i)\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b""")
    private val longCodePattern = Regex("""(?<!\d)\d{6,}(?!\d)""")

    fun parseTapCommand(transcript: String): String? {
        if (transcript.length > 500) return null
        val rawTarget = tapPrefix.matchEntire(transcript.trim())?.groupValues?.getOrNull(1)
            ?.trim()
            ?.trimEnd('.', '!', '?')
            ?: return null
        val target = rawTarget
            .removeSurrounding("«", "»")
            .removeSurrounding("“", "”")
            .removeSurrounding("\"")
            .removeSurrounding("'")
            .trim()
        if (target.isBlank() || target.length > 120) return null
        return target
    }

    private val missionPrefix = Regex(
        """^(?:(?:samurai|самурай)[\\s,;:]*)?(?:выполни|запусти|сделай|run|execute)\\s+(?:миссию|маршрут|mission|route)\\s*[:,-]?\\s*(.+)$""",
        RegexOption.IGNORE_CASE
    )

    fun parseMissionCommand(transcript: String): List<String>? {
        if (transcript.length > 500) return null
        val route = missionPrefix.matchEntire(transcript.trim())?.groupValues?.getOrNull(1) ?: return null
        return parseMissionTargets(route)
    }

    fun parseMissionTargets(raw: String): List<String>? {
        if (raw.length > 500) return null
        val targets = raw.split('|', '\n')
            .map { it.trim().removeSurrounding("«", "»").removeSurrounding("\"").trim() }
            .filter { it.isNotEmpty() }
        if (targets.isEmpty() || targets.size > 3) return null
        if (targets.any { it.length > 120 || isHighRiskLabel(it) || containsSensitiveContent(it) }) return null
        if (targets.map { normalize(it) }.toSet().size != targets.size) return null
        return targets
    }

    fun normalize(value: String): String =
        value.trim().lowercase(Locale.ROOT).replace(Regex("""\s+"""), " ")

    fun screenFingerprint(packageName: String, controls: List<DeviceControl>): String {
        val payload = buildString {
            append(packageName)
            append('\n')
            controls.forEach { control ->
                append(control.label).append('|')
                append(control.role).append('|')
                append(control.enabled).append('|')
                append(control.clickable).append('|')
                append(control.bounds).append('\n')
            }
        }
        return MessageDigest.getInstance("SHA-256")
            .digest(payload.toByteArray(Charsets.UTF_8))
            .joinToString("") { byte -> "%02x".format(byte.toInt() and 0xff) }
    }

    fun isHighRiskLabel(label: String): Boolean {
        val value = normalize(label)
        return value in highRiskExactLabels || highRiskTerms.any { value.contains(it) }
    }

    fun containsSensitiveContent(label: String): Boolean {
        val value = normalize(label)
        return sensitiveTerms.any { value.contains(it) } ||
            emailPattern.containsMatchIn(value) ||
            longCodePattern.containsMatchIn(value)
    }

    fun resolveTarget(target: String, controls: List<DeviceControl>): TargetResolution {
        if (target.isBlank() || target.length > 120) {
            return TargetResolution.Blocked("TARGET_INVALID")
        }
        if (isHighRiskLabel(target)) {
            return TargetResolution.Blocked("HIGH_RISK_ACTION_REQUIRES_MANUAL_OPERATION")
        }
        if (containsSensitiveContent(target)) {
            return TargetResolution.Blocked("SENSITIVE_TARGET_BLOCKED")
        }

        val expected = normalize(target)
        val matches = controls.filter {
            it.clickable &&
                it.enabled &&
                !containsSensitiveContent(it.label) &&
                normalize(it.label) == expected
        }

        return when (matches.size) {
            0 -> TargetResolution.NotFound
            1 -> TargetResolution.Found(matches.single())
            else -> TargetResolution.Ambiguous(matches.size)
        }
    }
}
