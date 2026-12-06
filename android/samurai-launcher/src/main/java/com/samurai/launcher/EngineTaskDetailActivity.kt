package com.samurai.launcher

import android.app.Activity
import android.app.AlertDialog
import android.os.Bundle
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.Button
import android.widget.ScrollView
import android.widget.TextView
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors

class EngineTaskDetailActivity : Activity() {
    private val executor = Executors.newSingleThreadExecutor()
    private val connectionStore by lazy { EngineConnectionStore(this) }
    private val themeStore by lazy { SamuraiThemeStore(this) }
    private val theme get() = themeStore.load()
    private lateinit var content: LinearLayout
    private lateinit var status: TextView
    private lateinit var actions: LinearLayout
    private var destroyed = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(18), dp(18), dp(20))
            setBackgroundColor(theme.background)
        }
        val scroll = ScrollView(this).apply { isFillViewport = true }
        content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        scroll.addView(content, ViewGroup.LayoutParams(-1, -2))
        content.addView(text("SAMURAI X10 · TASK DETAIL", 19f, theme.accent, true))
        status = text("ЗАГРУЗКА ДАННЫХ...", 11f, theme.muted, true)
        content.addView(status)
        actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        content.addView(actions)
        root.addView(scroll, LinearLayout.LayoutParams(-1, -1))
        setContentView(root)

        val taskId = intent.getStringExtra(EXTRA_TASK_ID).orEmpty()
        if (taskId.isBlank()) {
            status.text = "ОШИБКА: ID задачи не передан"
            return
        }
        val connection = connectionStore.load()
        if (connection == null) {
            status.text = "ENGINE НЕ ПОДКЛЮЧЁН"
            return
        }
        loadTask(connection, taskId)
    }

    private fun loadTask(connection: EngineConnection, taskId: String) {
        executor.execute {
            val taskResult = runCatching { EngineApiClient.getTaskDetail(connection.endpoint, connection.token, taskId) }
            val eventsResult = runCatching { EngineApiClient.getTaskEvents(connection.endpoint, connection.token, taskId) }
            runOnUiThread {
                if (destroyed || isFinishing || isDestroyed) return@runOnUiThread
                content.removeViews(3, content.childCount - 3)
                taskResult.onSuccess { task ->
                    status.text = "TASK DATA · API READ"
                    renderTask(task, connection, taskId)
                }.onFailure { error ->
                    status.text = "НЕ УДАЛОСЬ ЗАГРУЗИТЬ ЗАДАЧУ: ${error.message ?: "unknown"}"
                    renderActions(null, connection, taskId)
                }
                eventsResult.onSuccess { renderEvents(it) }
                    .onFailure { section("EVENTS", "Недоступно: ${it.message ?: "unknown"}") }
            }
        }
    }

    private fun renderActions(task: JSONObject?, connection: EngineConnection, taskId: String) {
        actions.removeAllViews()
        fun addAction(label: String, call: (() -> Unit)?) {
            val button = Button(this).apply {
                text = label
                isEnabled = call != null
                setOnClickListener { call?.invoke() }
            }
            actions.addView(button, LinearLayout.LayoutParams(0, -2, 1f).apply {
                marginEnd = dp(5)
            })
        }
        val state = task?.optString("status").orEmpty()
        val mode = task?.optString("run_mode").orEmpty()
        addAction("ОБНОВИТЬ") { loadTask(connection, taskId) }
        if (state == "draft" || state == "failed") {
            addAction("СФОРМИРОВАТЬ ПЛАН") {
                AlertDialog.Builder(this)
                    .setTitle("Сформировать план через AI?")
                    .setMessage("Описание задачи будет отправлено настроенному AI-провайдеру для построения плана. Провайдер может взимать плату. Браузерный запуск этим действием НЕ начинается. Продолжать только если тариф и лимит расходов провайдера проверены.")
                    .setNegativeButton("ОТМЕНА", null)
                    .setPositiveButton("ПОДТВЕРЖДАЮ") { _, _ ->
                        performAction("AI СТРОИТ ПЛАН...", connection, taskId) {
                            EngineApiClient.createPlan(connection.endpoint, connection.token, taskId)
                        }
                    }
                    .show()
            }
        } else if (state == "planned" && mode == "dry_run") {
            addAction("DRY RUN") {
                AlertDialog.Builder(this)
                    .setTitle("Запустить безопасный прогон?")
                    .setMessage("Будет проверен только план. Браузерные действия не выполняются.")
                    .setNegativeButton("ОТМЕНА", null)
                    .setPositiveButton("ЗАПУСТИТЬ") { _, _ ->
                        performAction("БЕЗОПАСНЫЙ ПРОГОН...", connection, taskId) {
                            EngineApiClient.runDryRun(connection.endpoint, connection.token, taskId)
                        }
                    }
                    .show()
            }
        }
        if (state == "planned" && mode == "confirm_critical") {
            addAction("КОНТРОЛИРУЕМЫЙ ЗАПУСК") {
                AlertDialog.Builder(this)
                    .setTitle("Запустить браузерное исполнение?")
                    .setMessage("Будет запущен реальный браузерный исполнитель. Структура и контекст страниц могут передаваться настроенной AI-модели согласно согласию при создании задачи. Критические действия должны останавливаться до вашего подтверждения. Проверь план, домен и последствия.")
                    .setNegativeButton("ОТМЕНА", null)
                    .setPositiveButton("ЗАПУСТИТЬ") { _, _ ->
                        performAction("ЗАПУСК ENGINE...", connection, taskId) {
                            EngineApiClient.runLive(connection.endpoint, connection.token, taskId)
                        }
                    }
                    .show()
            }
        }
        if (state == "awaiting_approval") {
            addAction("ОТКЛОНИТЬ") {
                AlertDialog.Builder(this)
                    .setTitle("Отклонить критическое действие?")
                    .setMessage("Исполнитель получит отказ и должен остановить этот шаг.")
                    .setNegativeButton("НАЗАД", null)
                    .setPositiveButton("ОТКЛОНИТЬ") { _, _ ->
                        performAction("ОТКЛОНЕНИЕ...", connection, taskId) {
                            EngineApiClient.approveTask(connection.endpoint, connection.token, taskId, false)
                        }
                    }
                    .show()
            }
            addAction("РАЗРЕШИТЬ") {
                AlertDialog.Builder(this)
                    .setTitle("Разрешить критическое действие?")
                    .setMessage("Это разрешит выполнение ожидающего шага на подключённом сайте. Продолжать только если действие проверено.")
                    .setNegativeButton("НАЗАД", null)
                    .setPositiveButton("РАЗРЕШИТЬ") { _, _ ->
                        performAction("ПОДТВЕРЖДЕНИЕ...", connection, taskId) {
                            EngineApiClient.approveTask(connection.endpoint, connection.token, taskId, true)
                        }
                    }
                    .show()
            }
        }
        if (state == "queued" || state == "running" || state == "awaiting_approval") {
            addAction("ОСТАНОВИТЬ") {
                AlertDialog.Builder(this)
                    .setTitle("Остановить задачу?")
                    .setMessage("Исполнитель получит команду остановки.")
                    .setNegativeButton("НАЗАД", null)
                    .setPositiveButton("ОСТАНОВИТЬ") { _, _ ->
                        performAction("ОСТАНОВКА...", connection, taskId) {
                            EngineApiClient.stopTask(connection.endpoint, connection.token, taskId)
                        }
                    }
                    .show()
            }
        }
    }

    private fun performAction(
        label: String,
        connection: EngineConnection,
        taskId: String,
        call: () -> JSONObject
    ) {
        status.text = label
        for (i in 0 until actions.childCount) actions.getChildAt(i).isEnabled = false
        executor.execute {
            val result = runCatching { call() }
            runOnUiThread {
                if (destroyed || isFinishing || isDestroyed) return@runOnUiThread
                result.onSuccess { status.text = "ОПЕРАЦИЯ ПРИНЯТА · ОБНОВЛЕНИЕ..." }
                    .onFailure { status.text = "ОШИБКА: ${it.message ?: "unknown"}" }
                loadTask(connection, taskId)
            }
        }
    }

    private fun renderTask(task: JSONObject, connection: EngineConnection, taskId: String) {
        renderActions(task, connection, taskId)
        section("TASK", task.optString("name", "Untitled"))
        section("IDENTITY", "ID: ${task.optString("id")}\nSTATUS: ${task.optString("status")}\nCREATED: ${task.optString("created_at")}\nUPDATED: ${task.optString("updated_at")}")
        section("OBJECTIVE", task.optString("goal", "—"))
        section("TARGET", "START: ${task.optString("start_url", "—")}\nMODE: ${task.optString("run_mode", "—")}\nACTIONS: ${task.optInt("max_actions", 0)}")
        val error = task.optString("error")
        if (error.isNotBlank() && error != "null") section("LAST ERROR", error)
        val plan = task.optJSONObject("plan")
        if (plan == null) {
            section("PLAN", "План пока отсутствует")
            return
        }
        section("PLAN SUMMARY", "${plan.optString("title", "Без названия")}\n${plan.optString("summary", "")}")
        val dna = plan.optJSONObject("task_dna")
        if (dna != null) {
            section("TASK DNA", "ЦЕЛЬ: ${dna.optString("objective", "—")}\nПОЛИТИКА: ${dna.optString("decision_policy", "—")}\nЭТАПЫ: ${arrayText(dna.optJSONArray("stages"))}\nКРИТЕРИИ УСПЕХА: ${arrayText(dna.optJSONArray("success_evidence"))}\nУСЛОВИЯ ОСТАНОВКИ: ${arrayText(dna.optJSONArray("stop_conditions"))}\nНЕОПРЕДЕЛЁННОСТИ: ${arrayText(dna.optJSONArray("uncertainties"))}")
        }
        val steps = plan.optJSONArray("steps") ?: JSONArray()
        val stepText = if (steps.length() == 0) "Этапы не заданы" else (0 until steps.length()).joinToString("\n\n") { index ->
            val step = steps.optJSONObject(index) ?: JSONObject()
            "${index + 1}. ${step.optString("title", step.optString("action", "Шаг"))}\nДЕЙСТВИЕ: ${step.optString("action", "—")}\nОБОСНОВАНИЕ: ${step.optString("rationale", "—")}\nОЖИДАНИЕ: ${step.optString("expected", "—")}"
        }
        section("PLAN STEPS · ${steps.length()}", stepText)
    }

    private fun renderEvents(events: JSONArray) {
        val body = if (events.length() == 0) "Событий нет" else (0 until events.length()).joinToString("\n\n") { index ->
            val event = events.optJSONObject(index) ?: JSONObject()
            "${event.optString("created_at", event.optString("timestamp", ""))} · ${event.optString("level", "info").uppercase()}\n${event.optString("event", event.optString("event_type", event.optString("kind", "event")))}\n${event.optString("message", "")}"
        }
        section("EXECUTION EVENTS · ${events.length()}", body)
    }

    private fun arrayText(array: JSONArray?): String =
        if (array == null || array.length() == 0) "—" else (0 until array.length()).joinToString("; ") { array.optString(it) }

    private fun section(title: String, body: String) {
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(12), dp(10), dp(12), dp(10))
            background = android.graphics.drawable.GradientDrawable().apply {
                setColor(theme.surface)
                cornerRadius = dp(theme.radiusDp).toFloat()
                setStroke(dp(1), theme.accentDeep)
            }
        }
        card.addView(text(title, 10f, theme.accent, true))
        card.addView(text(body.ifBlank { "—" }, 12f, theme.text, false).apply { setPadding(0, dp(5), 0, 0) })
        content.addView(card, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(9) })
    }

    private fun text(value: String, size: Float, color: Int, bold: Boolean) =
        TextView(this).apply {
            text = value
            textSize = size
            setTextColor(color)
            typeface = if (bold) android.graphics.Typeface.DEFAULT_BOLD else android.graphics.Typeface.DEFAULT
        }

    private fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()

    override fun onDestroy() {
        destroyed = true
        executor.shutdownNow()
        super.onDestroy()
    }

    companion object {
        const val EXTRA_TASK_ID = "com.samurai.launcher.EXTRA_TASK_ID"
    }
}
