package com.samurai.launcher

import android.app.Activity
import android.content.Intent
import android.app.AlertDialog
import android.os.Bundle
import android.text.InputType
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.util.concurrent.Executors

class X10EngineActivity : Activity() {
    private val store by lazy { X10CoreConnectionStore(this) }
    private val executor = Executors.newSingleThreadExecutor()
    private val theme get() = SamuraiThemeStore(this).load()
    private lateinit var endpoint: EditText
    private lateinit var apiKey: EditText
    private lateinit var goal: EditText
    private lateinit var status: TextView
    private lateinit var tasks: LinearLayout
    private lateinit var connectButton: Button
    private lateinit var refreshButton: Button
    private lateinit var createButton: Button
    private var destroyed = false
    private var connected = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val saved = store.load()
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(20), dp(18), dp(20))
            setBackgroundColor(theme.background)
        }
        val scroll = ScrollView(this).apply { isFillViewport = true }
        val content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        scroll.addView(content, ViewGroup.LayoutParams(-1, -2))

        content.addView(text("SAMURAI X10", 26f, theme.text, true))
        content.addView(text("ENGINE CONTROL / CORE RUNTIME", 11f, theme.accent, true))
        content.addView(text(
            "Подключение к основному SAMURAI OS Core. Только HTTPS и X-API-Key. Ключ хранится зашифрованным через Android Keystore.",
            12f, theme.muted, false
        ).apply { setPadding(0, dp(8), 0, dp(14)) })

        content.addView(button("OPEN DEVICE AGENT · HEARING + VISION") {
            startActivity(Intent(this, X10DeviceAgentActivity::class.java))
        }, params())

        content.addView(text("CORE HTTPS ENDPOINT", 10f, theme.accent, true))
        endpoint = field("https://your-core.example", saved?.endpoint.orEmpty(), false)
        content.addView(endpoint, params())
        content.addView(text("CORE API KEY", 10f, theme.accent, true))
        apiKey = field("CORE_API_KEY", saved?.apiKey.orEmpty(), true)
        content.addView(apiKey, params())

        status = text(if (saved == null) "ENGINE OFFLINE · NOT CONNECTED" else "CREDENTIALS SAVED · VERIFY REQUIRED", 11f, theme.muted, true)
        content.addView(status, params())
        connectButton = button("VERIFY + CONNECT") { verifyAndSave() }
        content.addView(connectButton, params())
        refreshButton = button("REFRESH ENGINE + TASKS") { refresh() }
        refreshButton.isEnabled = false
        content.addView(refreshButton, params())
        content.addView(text("NEW ENGINE TASK", 11f, theme.accent, true).apply { setPadding(0, dp(14), 0, dp(6)) })
        goal = field("проверь состояние ядра", "", false).apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE
            minLines = 2
        }
        content.addView(goal, params())
        createButton = button("CREATE TASK · QUEUED") { createTask() }
        createButton.isEnabled = false
        content.addView(createButton, params())
        content.addView(text(
            "V1 ограничен read-only инструментом core.health. Создание задачи не запускает её. Запуск требует отдельного нажатия и подтверждения.",
            10f, theme.muted, false
        ).apply { setPadding(0, dp(6), 0, dp(14)) })
        content.addView(text("ENGINE TASK QUEUE", 11f, theme.accent, true))
        tasks = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        content.addView(tasks)
        content.addView(button("DISCONNECT + CLEAR KEY") { disconnect() }, params())

        root.addView(scroll, LinearLayout.LayoutParams(-1, -1))
        setContentView(root)
        if (saved != null) {
            endpoint.isEnabled = false
            apiKey.isEnabled = false
            verifySaved(saved)
        }
    }

    private fun verifySaved(connection: X10CoreConnection) {
        setBusy(true, "VERIFYING SAVED CORE CONNECTION...")
        executor.execute {
            val result = runCatching { X10EngineApiClient.verify(connection.endpoint, connection.apiKey) }
            runOnUiThread {
                if (destroyed || isFinishing || isDestroyed) return@runOnUiThread
                setBusy(false)
                result.onSuccess { renderHealth(it); refreshTasks(connection) }
                    .onFailure { connected = false; updateControls(); status.text = "ENGINE UNREACHABLE · ${it.message ?: "unknown"}" }
            }
        }
    }

    private fun verifyAndSave() {
        val url = endpoint.text.toString()
        val key = apiKey.text.toString().trim()
        if (key.isBlank()) { status.text = "CORE API KEY REQUIRED"; return }
        setBusy(true, "VERIFYING HTTPS + API KEY...")
        executor.execute {
            val result = runCatching {
                val health = X10EngineApiClient.verify(url, key)
                val safeEndpoint = X10EngineApiClient.validateEndpoint(url)
                store.save(X10CoreConnection(safeEndpoint, key))
                health
            }
            runOnUiThread {
                if (destroyed || isFinishing || isDestroyed) return@runOnUiThread
                setBusy(false)
                result.onSuccess {
                    endpoint.isEnabled = false
                    apiKey.isEnabled = false
                    renderHealth(it)
                    refreshTasks()
                }.onFailure { status.text = "CONNECTION FAILED · ${it.message ?: "unknown"}" }
            }
        }
    }

    private fun renderHealth(health: X10EngineHealth) {
        connected = true
        updateControls()
        status.text = "ENGINE ONLINE · ${health.engine}\nRUNTIME: ${health.runtime} · ${health.autonomy}\nPLANNER: ${health.planner}\nTOOLS: ${health.tools.joinToString().ifBlank { "NONE" }}\nSTORE: ${if (health.storagePersistent) "PERSISTENT" else "NOT VERIFIED"} · MULTI-PROCESS: ${if (health.storageMultiProcessSafe) "SAFE" else "NOT VERIFIED"}"
    }

    private fun refresh() {
        val connection = store.load() ?: return
        setBusy(true, "REFRESHING ENGINE...")
        executor.execute {
            val health = runCatching { X10EngineApiClient.verify(connection.endpoint, connection.apiKey) }
            val list = runCatching { X10EngineApiClient.listTasks(connection.endpoint, connection.apiKey) }
            runOnUiThread {
                if (destroyed || isFinishing || isDestroyed) return@runOnUiThread
                setBusy(false)
                health.onSuccess { renderHealth(it) }.onFailure {
                    connected = false
                    status.text = "ENGINE UNREACHABLE · ${it.message ?: "unknown"}"
                    updateControls()
                }
                list.onSuccess { renderTasks(it, connection) }.onFailure { tasks.removeAllViews(); tasks.addView(text("TASK LIST FAILED · ${it.message}", 10f, theme.muted, false)) }
            }
        }
    }

    private fun refreshTasks(connection: X10CoreConnection? = store.load()) {
        val activeConnection = connection ?: return
        executor.execute {
            val result = runCatching { X10EngineApiClient.listTasks(activeConnection.endpoint, activeConnection.apiKey) }
            runOnUiThread {
                if (destroyed || isFinishing || isDestroyed) return@runOnUiThread
                result.onSuccess { renderTasks(it, activeConnection) }
                    .onFailure { tasks.removeAllViews(); tasks.addView(text("TASK LIST FAILED · ${it.message}", 10f, theme.muted, false)) }
            }
        }
    }

    private fun createTask() {
        val connection = store.load() ?: return
        val taskGoal = goal.text.toString()
        setBusy(true, "CREATING TASK...")
        executor.execute {
            val result = runCatching { X10EngineApiClient.createTask(connection.endpoint, connection.apiKey, taskGoal) }
            runOnUiThread {
                if (destroyed || isFinishing || isDestroyed) return@runOnUiThread
                setBusy(false)
                result.onSuccess {
                    status.text = "TASK CREATED · ${it.id} · QUEUED"
                    goal.setText("")
                    refreshTasks(connection)
                }.onFailure { status.text = "TASK CREATE FAILED · ${it.message ?: "unknown"}" }
            }
        }
    }

    private fun runTask(connection: X10CoreConnection, task: X10EngineTask) {
        AlertDialog.Builder(this)
            .setTitle("RUN READ-ONLY ENGINE TASK?")
            .setMessage("Цель: ${task.goal}\n\nV1 разрешает только зарегистрированный инструмент core.health. Неизвестные задачи будут заблокированы. Запустить?")
            .setNegativeButton("CANCEL", null)
            .setPositiveButton("RUN") { _, _ ->
                setBusy(true, "ENGINE EXECUTING...")
                executor.execute {
                    val result = runCatching { X10EngineApiClient.runTask(connection.endpoint, connection.apiKey, task.id) }
                    runOnUiThread {
                        if (destroyed || isFinishing || isDestroyed) return@runOnUiThread
                        setBusy(false)
                        result.onSuccess {
                            status.text = "TASK ${it.state} · ${it.resultCode}"
                            refreshTasks(connection)
                        }.onFailure { status.text = "TASK RUN FAILED · ${it.message ?: "unknown"}" }
                    }
                }
            }
            .show()
    }

    private fun renderTasks(items: List<X10EngineTask>, connection: X10CoreConnection) {
        tasks.removeAllViews()
        if (items.isEmpty()) {
            tasks.addView(text("NO TASKS", 10f, theme.muted, false))
            return
        }
        items.forEach { task ->
            val card = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dp(12), dp(10), dp(12), dp(10))
                background = panel(theme.surface, theme.accentDeep)
            }
            card.addView(text(task.state, 10f, theme.accent, true))
            card.addView(text(task.goal, 13f, theme.text, true).apply { setPadding(0, dp(4), 0, dp(4)) })
            card.addView(text("ID: ${task.id}\nPLANNER: ${task.planner}\nRESULT: ${task.resultCode.ifBlank { "—" }}", 9f, theme.muted, false))
            if (task.state == "QUEUED") {
                card.addView(button("RUN READ-ONLY TASK") { runTask(connection, task) })
            }
            tasks.addView(card, params())
        }
    }

    private fun disconnect() {
        store.clear()
        connected = false
        endpoint.isEnabled = true
        apiKey.isEnabled = true
        apiKey.setText("")
        tasks.removeAllViews()
        status.text = "ENGINE OFFLINE · CREDENTIALS CLEARED"
        updateControls()
    }

    private fun updateControls() {
        refreshButton.isEnabled = connected
        createButton.isEnabled = connected
        connectButton.isEnabled = !connected
    }

    private fun setBusy(busy: Boolean, message: String = status.text.toString()) {
        status.text = message
        connectButton.isEnabled = !busy && !connected
        refreshButton.isEnabled = !busy && connected
        createButton.isEnabled = !busy && connected
    }

    private fun field(hintText: String, value: String, secret: Boolean) = EditText(this).apply {
        hint = hintText
        setText(value)
        setTextColor(theme.text)
        setHintTextColor(theme.muted)
        textSize = 13f
        inputType = if (secret) InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            else InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
        setPadding(dp(12), dp(10), dp(12), dp(10))
        background = panel(theme.raised, theme.accentDeep)
    }

    private fun button(label: String, action: () -> Unit) = Button(this).apply {
        text = label
        isAllCaps = false
        textSize = 11f
        setTextColor(theme.text)
        background = panel(theme.raised, theme.accent)
        setOnClickListener { action() }
    }

    private fun text(value: String, size: Float, color: Int, bold: Boolean) = TextView(this).apply {
        text = value
        textSize = size
        setTextColor(color)
        typeface = if (bold) android.graphics.Typeface.DEFAULT_BOLD else android.graphics.Typeface.DEFAULT
    }

    private fun panel(fill: Int, stroke: Int) = android.graphics.drawable.GradientDrawable().apply {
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
