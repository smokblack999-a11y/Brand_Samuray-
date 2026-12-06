package com.samurai.launcher

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.text.InputType
import android.view.ViewGroup
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.util.Locale
import java.util.concurrent.Executors

class EngineTasksActivity : Activity() {
    private val executor = Executors.newSingleThreadExecutor()
    private val connectionStore by lazy { EngineConnectionStore(this) }
    private val themeStore by lazy { SamuraiThemeStore(this) }
    private lateinit var status: TextView
    private lateinit var tasksList: LinearLayout
    private lateinit var nameInput: EditText
    private lateinit var goalInput: EditText
    private lateinit var urlInput: EditText
    private lateinit var successInput: EditText
    private lateinit var alternateInput: EditText
    private lateinit var liveConsent: CheckBox
    private lateinit var refreshButton: Button
    private lateinit var createButton: Button
    private var destroyed = false

    private val theme get() = themeStore.load()
    private fun tr(key: String) = EngineTasksStrings.get(theme.language, key)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(18), dp(18), dp(20))
            setBackgroundColor(theme.background)
        }
        val scroll = ScrollView(this).apply { isFillViewport = true }
        val content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        scroll.addView(content, ViewGroup.LayoutParams(-1, -2))

        content.addView(text("SAMURAI X10", 25f, theme.text, true))
        content.addView(text(tr("title"), 13f, theme.accent, true))
        content.addView(text(tr("intro"), 12f, theme.muted, false).apply {
            setPadding(0, dp(8), 0, dp(12))
        })

        status = text(tr("loading"), 11f, theme.accent, true)
        content.addView(status)
        refreshButton = button(tr("refresh")) { refreshTasks() }
        content.addView(refreshButton, params())
        content.addView(text("NEW TASK / DRAFT ONLY", 11f, theme.accent, true).apply {
            setPadding(0, dp(18), 0, dp(8))
        })

        nameInput = field(tr("name"), false)
        goalInput = field(tr("goal"), true)
        urlInput = field(tr("url"), false).apply { inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI }
        successInput = field(tr("success"), false)
        alternateInput = field(tr("alternate"), false)
        listOf(nameInput, goalInput, urlInput, successInput, alternateInput).forEach { content.addView(it, params()) }
        liveConsent = CheckBox(this).apply {
            text = "РАЗРЕШИТЬ КОНТЕКСТ СТРАНИЦ ДЛЯ AI · КОНТРОЛИРУЕМЫЙ ЗАПУСК"
            setTextColor(theme.text)
            textSize = 12f
            isChecked = false
        }
        content.addView(liveConsent, params())

        createButton = button(tr("create")) { createDraft() }
        content.addView(createButton, params())
        content.addView(text(tr("safety"), 10f, theme.muted, false).apply {
            setPadding(0, dp(8), 0, dp(14))
        })

        content.addView(text("TASK HISTORY", 11f, theme.accent, true).apply {
            setPadding(0, dp(12), 0, dp(8))
        })
        tasksList = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        content.addView(tasksList)
        content.addView(button(tr("connect")) {
            startActivity(Intent(this, EngineConnectionActivity::class.java))
        }, params())

        root.addView(scroll, LinearLayout.LayoutParams(-1, -1))
        setContentView(root)

        val connection = connectionStore.load()
        if (connection == null) {
            status.text = tr("no_connection")
            refreshButton.isEnabled = false
            createButton.isEnabled = false
            liveConsent.isEnabled = false
        } else {
            liveConsent.isEnabled = false
            refreshTasks()
            verifyCapabilities(connection)
        }
    }

    private fun verifyCapabilities(connection: EngineConnection) {
        status.text = "ПРОВЕРКА PLANNER / CHROMIUM RUNTIME..."
        executor.execute {
            val result = runCatching {
                EngineApiClient.verify(connection.endpoint, connection.token)
            }
            runOnUiThread {
                if (destroyed || isFinishing || isDestroyed) return@runOnUiThread
                result.onSuccess { health ->
                    val liveEnabled = canEnableLiveMode(health.plannerConfigured, health.browserReady)
                    liveConsent.isEnabled = liveEnabled
                    if (!liveEnabled) {
                        status.text = "ENGINE PREFLIGHT · PLANNER: " +
                            (if (health.plannerConfigured) "READY" else "NOT CONFIGURED") +
                            " · CHROMIUM: " +
                            (when (health.browserReady) {
                                true -> "READY"
                                false -> "NOT READY"
                                null -> "NOT CHECKED"
                            }) +
                            " · LIVE MODE BLOCKED"
                    } else {
                        status.text = status.text.toString() +
                            "\nENGINE PREFLIGHT · PLANNER + CHROMIUM READY · LIVE MODE AVAILABLE"
                    }
                }.onFailure {
                    liveConsent.isEnabled = false
                    status.text = "ENGINE PREFLIGHT FAILED · LIVE MODE BLOCKED · " +
                        (it.message ?: "unknown")
                }
            }
        }
    }

    private fun refreshTasks(showLoadingStatus: Boolean = true) {
        val connection = connectionStore.load() ?: run {
            status.text = tr("no_connection")
            return
        }
        refreshButton.isEnabled = false
        if (showLoadingStatus) status.text = tr("loading")
        executor.execute {
            val result = runCatching { EngineApiClient.listTasks(connection.endpoint, connection.token) }
            runOnUiThread {
                if (destroyed || isFinishing || isDestroyed) return@runOnUiThread
                refreshButton.isEnabled = true
                result.onSuccess { tasks ->
                    if (showLoadingStatus) status.text = "${tasks.size} TASKS · ENGINE API VERIFIED"
                    tasksList.removeAllViews()
                    if (tasks.isEmpty()) tasksList.addView(text(tr("empty"), 11f, theme.muted, false))
                    tasks.forEach { task ->
                        val card = LinearLayout(this).apply {
                            orientation = LinearLayout.VERTICAL
                            setPadding(dp(12), dp(10), dp(12), dp(10))
                            background = panel(theme.surface, theme.accentDeep)
                        }
                        card.addView(text(task.name, 14f, theme.text, true))
                        card.addView(text("ID: ${task.id}", 9f, theme.muted, false))
                        card.addView(text(String.format(Locale.ROOT, tr("status"), task.status), 10f, theme.accent, true))
                        card.addView(text(String.format(Locale.ROOT, tr("step"), task.currentStep), 9f, theme.muted, false))
                        card.setOnClickListener {
                            startActivity(Intent(this, EngineTaskDetailActivity::class.java).putExtra(EngineTaskDetailActivity.EXTRA_TASK_ID, task.id))
                        }
                        tasksList.addView(card, params())
                    }
                }.onFailure { error ->
                    status.text = String.format(Locale.ROOT, tr("failed"), error.message ?: "Unknown error")
                }
            }
        }
    }

    private fun createDraft() {
        val allowContext = liveConsent.isChecked
        if (allowContext) {
            AlertDialog.Builder(this)
                .setTitle("Согласие на передачу контекста страницы")
                .setMessage("При контролируемом запуске структура и текст открытых страниц могут отправляться настроенному AI-провайдеру для принятия решений. Не включай это для страниц с паролями, платёжными данными, медицинской или иной конфиденциальной информацией. AI-провайдер может тарифицировать запросы. Режим будет confirm_critical: критические действия требуют подтверждения. Согласие относится только к этой задаче.")
                .setNegativeButton("ОТМЕНА", null)
                .setPositiveButton("СОГЛАСЕН · СОЗДАТЬ") { _, _ -> submitDraft(allowContext = true) }
                .show()
        } else {
            submitDraft(allowContext = false)
        }
    }

    private fun submitDraft(allowContext: Boolean) {
        val connection = connectionStore.load() ?: run {
            status.text = tr("no_connection")
            return
        }
        val name = nameInput.text.toString()
        val goal = goalInput.text.toString()
        val url = urlInput.text.toString()
        val success = successInput.text.toString()
        val alternate = alternateInput.text.toString()
        createButton.isEnabled = false
        status.text = tr("loading")
        executor.execute {
            val result = runCatching {
                EngineApiClient.createDraftTask(
                    connection.endpoint, connection.token, name, goal, url, success, alternate,
                    runMode = if (allowContext) "confirm_critical" else "dry_run",
                    allowPageContextToLlm = allowContext
                )
            }
            runOnUiThread {
                if (destroyed || isFinishing || isDestroyed) return@runOnUiThread
                createButton.isEnabled = true
                result.onSuccess { task ->
                    status.text = String.format(Locale.ROOT, tr("created"), task.id)
                    nameInput.setText("")
                    goalInput.setText("")
                    liveConsent.isChecked = false
                    refreshTasks(showLoadingStatus = false)
                }.onFailure { error ->
                    status.text = String.format(Locale.ROOT, tr("failed"), error.message ?: "Unknown error")
                }
            }
        }
    }

    private fun field(hintText: String, multiline: Boolean): EditText =
        EditText(this).apply {
            hint = hintText
            setTextColor(theme.text)
            setHintTextColor(theme.muted)
            textSize = 13f
            inputType = if (multiline) InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE
                else InputType.TYPE_CLASS_TEXT
            if (multiline) minLines = 3
            setPadding(dp(12), dp(9), dp(12), dp(9))
            background = panel(theme.raised, theme.accentDeep)
        }

    private fun button(label: String, action: () -> Unit) =
        Button(this).apply {
            text = label
            isAllCaps = false
            setTextColor(theme.text)
            background = panel(theme.raised, theme.accent)
            setOnClickListener { action() }
        }

    private fun text(value: String, size: Float, color: Int, bold: Boolean) =
        TextView(this).apply {
            text = value
            textSize = size
            setTextColor(color)
            typeface = if (bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
        }

    private fun panel(fill: Int, stroke: Int) = GradientDrawable().apply {
        setColor(fill)
        cornerRadius = dp(theme.radiusDp).toFloat()
        setStroke(dp(1), stroke)
    }

    private fun params() = LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(8) }
    private fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()

    override fun onDestroy() {
        destroyed = true
        executor.shutdownNow()
        super.onDestroy()
    }
}
