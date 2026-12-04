package com.samurai.launcher

import android.app.Activity
import android.os.Bundle
import android.view.ViewGroup
import android.widget.LinearLayout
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
        executor.execute {
            val taskResult = runCatching { EngineApiClient.getTaskDetail(connection.endpoint, connection.token, taskId) }
            val eventsResult = runCatching { EngineApiClient.getTaskEvents(connection.endpoint, connection.token, taskId) }
            val auditResult = runCatching { EngineApiClient.getTaskAudit(connection.endpoint, connection.token, taskId) }
            runOnUiThread {
                if (destroyed || isFinishing || isDestroyed) return@runOnUiThread
                content.removeViews(1, content.childCount - 1)
                taskResult.onSuccess { task ->
                    status.text = "TASK DATA · API READ"
                    renderTask(task)
                }.onFailure { error ->
                    status.text = "НЕ УДАЛОСЬ ЗАГРУЗИТЬ ЗАДАЧУ: ${error.message ?: "unknown"}"
                }
                eventsResult.onSuccess { renderEvents(it) }
                    .onFailure { section("EVENTS", "Недоступно: ${it.message ?: "unknown"}") }
                auditResult.onSuccess { renderAudit(it) }
                    .onFailure { section("AUDIT", "Недоступно: ${it.message ?: "unknown"}") }
            }
        }
    }

    private fun renderTask(task: JSONObject) {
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
            "${event.optString("created_at", event.optString("timestamp", ""))} · ${event.optString("level", "info").uppercase()}\n${event.optString("event_type", event.optString("kind", "event"))}"
        }
        section("EXECUTION EVENTS · ${events.length()}", body)
    }

    private fun renderAudit(audit: JSONObject) {
        val events = audit.optJSONArray("events") ?: JSONArray()
        val body = if (events.length() == 0) "Аудит-событий нет" else (0 until events.length()).joinToString("\n") { index ->
            val event = events.optJSONObject(index) ?: JSONObject()
            "${event.optString("created_at", "")} · ${event.optString("action", "event")} · ${event.optString("decision", "—")}"
        }
        section("AUDIT · ${if (audit.optBoolean("chain_valid", false)) "CHAIN VALID" else "CHAIN NOT VERIFIED"} · ${events.length()}", body)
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
