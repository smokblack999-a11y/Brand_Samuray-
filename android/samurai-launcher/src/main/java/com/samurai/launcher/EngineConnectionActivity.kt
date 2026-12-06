package com.samurai.launcher

import android.app.Activity
import android.content.Intent
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import java.util.concurrent.Executors
import java.util.Locale

class EngineConnectionActivity : Activity() {
    private class ConnectionSaveException(cause: Throwable) : Exception(cause)
    private val store by lazy { EngineConnectionStore(this) }
    private val executor = Executors.newSingleThreadExecutor()
    private lateinit var endpoint: EditText
    private lateinit var token: EditText
    private lateinit var status: TextView
    private lateinit var verifyButton: Button
    private lateinit var tasksButton: Button
    private lateinit var disconnectButton: Button
    private var destroyed = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val theme = SamuraiThemeStore(this).load()
        val saved = store.load()
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(24), dp(20), dp(20))
            setBackgroundColor(theme.background)
        }
        root.addView(text("SAMURAI", 28f, theme.text, true))
        root.addView(text(tr("title"), 12f, theme.accent, true))
        root.addView(text(tr("intro"), 13f, theme.muted, false).apply {
            setPadding(0, dp(10), 0, dp(18))
        })

        endpoint = field("https://your-engine.example", saved?.endpoint.orEmpty(), false, theme)
        token = field("Bearer token", saved?.token.orEmpty(), true, theme)
        root.addView(text(tr("endpoint"), 10f, theme.accent, true))
        root.addView(endpoint, params())
        root.addView(text(tr("token"), 10f, theme.accent, true).apply { setPadding(0, dp(14), 0, dp(3)) })
        root.addView(token, params())

        status = text(
            if (saved == null) tr("not_connected") else tr("saved_unverified"),
            11f, theme.muted, true
        ).apply { setPadding(0, dp(16), 0, dp(16)) }
        root.addView(status)

        verifyButton = button(tr("verify"), theme) { verifyAndSave() }
        root.addView(verifyButton, params())
        tasksButton = button(tr("tasks"), theme) {
            startActivity(Intent(this, EngineTasksActivity::class.java))
        }
        tasksButton.isEnabled = false
        root.addView(tasksButton, params())
        disconnectButton = button(tr("disconnect"), theme) {
            store.clear()
            endpoint.setText("")
            token.setText("")
            tasksButton.isEnabled = false
            status.text = tr("cleared")
        }
        root.addView(disconnectButton, params())

        root.addView(text(tr("details"), 11f, theme.muted, false).apply {
            setPadding(0, dp(16), 0, 0)
        })
        setContentView(root)
    }

    private fun verifyAndSave() {
        val endpointValue = endpoint.text.toString()
        val tokenValue = token.text.toString().trim()
        if (tokenValue.isBlank()) {
            status.text = tr("token_required")
            return
        }
        verifyButton.isEnabled = false
        disconnectButton.isEnabled = false
        status.text = tr("verifying")
        executor.execute {
            val result = runCatching {
                val health = EngineApiClient.verify(endpointValue, tokenValue)
                try {
                    store.save(EngineConnection(EngineApiClient.validateEndpoint(endpointValue), tokenValue))
                } catch (error: Exception) {
                    throw ConnectionSaveException(error)
                }
                health
            }
            runOnUiThread {
                if (destroyed || isFinishing || isDestroyed) return@runOnUiThread
                verifyButton.isEnabled = true
                disconnectButton.isEnabled = true
                result.onSuccess { health ->
                    tasksButton.isEnabled = true
                    status.text = String.format(
                        Locale.ROOT,
                        tr("connected"),
                        health.version,
                        if (health.plannerConfigured) tr("yes") else tr("no"),
                        health.maxActions
                    ) + "\nChromium runtime: " + when (health.browserReady) {
                        true -> "READY · " + health.browserVersion
                        false -> "NOT READY"
                        null -> "NOT CHECKED · update Engine to expose /api/diagnostics"
                    }
                }.onFailure { error ->
                    tasksButton.isEnabled = false
                    status.text = if (error is ConnectionSaveException) {
                        tr("save_failed")
                    } else {
                        String.format(Locale.ROOT, tr("failed"), error.message ?: tr("unknown_error"))
                    }
                }
            }
        }
    }

    private fun tr(key: String): String = EngineConnectionStrings.get(SamuraiThemeStore(this).load().language, key)

    private fun field(hintText: String, value: String, secret: Boolean, theme: SamuraiTheme) =
        EditText(this).apply {
            hint = hintText
            setText(value)
            setTextColor(theme.text)
            setHintTextColor(theme.muted)
            textSize = 14f
            inputType = if (secret) InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
                else InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            setPadding(dp(12), dp(10), dp(12), dp(10))
            background = panel(theme.raised, theme.accentDeep, theme.radiusDp)
        }

    private fun button(label: String, theme: SamuraiTheme, action: () -> Unit) =
        Button(this).apply {
            text = label
            isAllCaps = false
            setTextColor(theme.text)
            background = panel(theme.raised, theme.accent, theme.radiusDp)
            setOnClickListener { action() }
        }

    private fun text(value: String, size: Float, color: Int, bold: Boolean) =
        TextView(this).apply {
            text = value
            textSize = size
            setTextColor(color)
            typeface = if (bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
        }

    private fun panel(fill: Int, stroke: Int, radius: Int) = GradientDrawable().apply {
        setColor(fill)
        cornerRadius = dp(radius).toFloat()
        setStroke(dp(1), stroke)
    }

    private fun params() = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
        bottomMargin = dp(8)
    }

    private fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()

    override fun onDestroy() {
        destroyed = true
        executor.shutdownNow()
        super.onDestroy()
    }
}
