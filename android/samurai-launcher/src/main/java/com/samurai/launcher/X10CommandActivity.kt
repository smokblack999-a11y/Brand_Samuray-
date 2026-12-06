package com.samurai.launcher

import android.app.Activity
import android.content.Intent
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.provider.Settings
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast

class X10CommandActivity : Activity() {
    private val themeStore by lazy { SamuraiThemeStore(this) }
    private lateinit var command: EditText
    private lateinit var results: LinearLayout
    private var targets: List<X10AppTarget> = emptyList()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val theme = themeStore.load()
        targets = loadTargets()
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(24), dp(20), dp(20))
            setBackgroundColor(theme.background)
        }
        root.addView(text("SAMURAI X10", 27f, theme.text, true))
        root.addView(text("LOCAL COMMAND / OFFLINE", 10f, theme.accent, true))
        root.addView(text("Команды выполняются на устройстве. Сетевой ИИ и API-ключ не используются.", 12f, theme.muted, false).apply {
            setPadding(0, dp(10), 0, dp(14))
        })
        command = EditText(this).apply {
            hint = "Например: открой Telegram"
            setSingleLine(true)
            setTextColor(theme.text)
            setHintTextColor(theme.muted)
            textSize = 15f
            setPadding(dp(13), dp(12), dp(13), dp(12))
            background = panel(theme.surface, theme.accentDeep, theme.radiusDp)
        }
        root.addView(command, params())
        root.addView(button("ВЫПОЛНИТЬ КОМАНДУ", theme) { executeCommand() }, params())
        root.addView(button("ПОИСК ПРИЛОЖЕНИЙ", theme) {
            command.setText("найди ")
            command.setSelection(command.text.length)
        }, params())
        results = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(results, params())
        setContentView(root)
    }

    private fun executeCommand() {
        when (val result = X10CommandRouter.resolve(command.text.toString(), targets)) {
            is X10LocalCommand.LaunchApp -> {
                val launch = packageManager.getLaunchIntentForPackage(result.target.packageName)
                if (launch == null) toast("Приложение недоступно")
                else runCatching { startActivity(launch) }.onFailure { toast("Не удалось открыть приложение") }
            }
            X10LocalCommand.OpenSettings -> runCatching {
                startActivity(Intent(Settings.ACTION_SETTINGS))
            }.onFailure { toast("Настройки недоступны") }
            is X10LocalCommand.SearchApps -> renderMatches(result.query)
            X10LocalCommand.Unknown -> {
                renderMatches(command.text.toString().trim())
                if (results.childCount == 0) toast("Команда не распознана. Попробуй: «открой Telegram» или «найди камера»")
            }
        }
    }

    private fun renderMatches(query: String) {
        results.removeAllViews()
        val matches = targets.filter {
            it.label.contains(query, ignoreCase = true) || it.packageName.contains(query, ignoreCase = true)
        }.take(30)
        if (matches.isEmpty()) {
            results.addView(text("Совпадений нет", 12f, themeStore.load().muted, false))
            return
        }
        matches.forEach { target ->
            results.addView(button(target.label, themeStore.load()) {
                packageManager.getLaunchIntentForPackage(target.packageName)?.let { startActivity(it) }
                    ?: toast("Приложение недоступно")
            }, params())
        }
    }

    private fun loadTargets(): List<X10AppTarget> {
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        return packageManager.queryIntentActivities(intent, 0).mapNotNull { info ->
            val app = info.activityInfo ?: return@mapNotNull null
            val label = info.loadLabel(packageManager)?.toString()?.trim().orEmpty()
            if (label.isBlank() || app.packageName == packageName) null else X10AppTarget(label, app.packageName)
        }.distinctBy { it.packageName }.sortedBy { it.label.lowercase() }
    }

    private fun button(title: String, theme: SamuraiTheme, action: () -> Unit) = Button(this).apply {
        text = title
        isAllCaps = false
        textSize = 12f
        setTextColor(theme.text)
        background = panel(theme.raised, theme.accent, theme.radiusDp)
        setOnClickListener { action() }
    }
    private fun text(value: String, size: Float, color: Int, bold: Boolean) = TextView(this).apply {
        text = value; textSize = size; setTextColor(color)
        typeface = if (bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
    }
    private fun panel(fill: Int, stroke: Int, radius: Int) = GradientDrawable().apply {
        setColor(fill); cornerRadius = dp(radius).toFloat(); setStroke(dp(1), stroke)
    }
    private fun params() = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
        bottomMargin = dp(9)
    }
    private fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()
    private fun toast(message: String) = Toast.makeText(this, message, Toast.LENGTH_SHORT).show()
}
