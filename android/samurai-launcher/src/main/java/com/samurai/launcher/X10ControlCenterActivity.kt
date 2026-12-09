package com.samurai.launcher

import android.app.Activity
import android.content.Intent
import android.os.BatteryManager
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.ViewGroup
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.LinearLayout
import android.widget.Spinner
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast

class X10ControlCenterActivity : Activity() {
    private val features by lazy { X10FeatureStore(this) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val theme = SamuraiThemeStore(this).load()
        val battery = getSystemService(BatteryManager::class.java)
            ?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) ?: -1
        val powerSave = getSystemService(PowerManager::class.java)?.isPowerSaveMode == true
        val batteryText = if (battery in 0..100) "$battery%" else "нет данных"
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(24), dp(20), dp(20))
            setBackgroundColor(theme.background)
        }
        root.addView(text("SAMURAI X10", 27f, theme.text, true))
        root.addView(text("COMMAND CENTER", 11f, theme.accent, true))
        root.addView(text(
            "Батарея: " + batteryText + "  ·  Энергосбережение: " + (if (powerSave) "ВКЛ" else "ВЫКЛ"),
            12f, theme.muted, true
        ).apply { setPadding(0, dp(12), 0, dp(16)) })

        root.addView(text("NEURAL FIELD / VISUAL EFFECT", 11f, theme.accent, true).apply { setPadding(0, dp(12), 0, dp(5)) })
        root.addView(Switch(this).apply {
            text = "Анимированный фон"
            setTextColor(theme.text)
            isChecked = features.liveCoreEnabled()
            setOnCheckedChangeListener { _, enabled -> features.setLiveCoreEnabled(enabled) }
        }, params())

        root.addView(text("ICON FORGE", 11f, theme.accent, true).apply { setPadding(0, dp(12), 0, dp(5)) })
        root.addView(text("Форма рамки иконок", 12f, theme.text, false))
        val styles = listOf("Squircle", "Circle", "Square")
        val spinner = Spinner(this).apply {
            adapter = ArrayAdapter(this@X10ControlCenterActivity, android.R.layout.simple_spinner_dropdown_item, styles)
            setSelection(when (features.iconStyle()) { "circle" -> 1; "square" -> 2; else -> 0 })
            onItemSelectedListener = object : android.widget.AdapterView.OnItemSelectedListener {
                override fun onNothingSelected(parent: android.widget.AdapterView<*>?) = Unit
                override fun onItemSelected(parent: android.widget.AdapterView<*>?, view: android.view.View?, position: Int, id: Long) {
                    features.setIconStyle(listOf("squircle", "circle", "square")[position])
                }
            }
        }
        root.addView(spinner, params())

        root.addView(text("ANDROID QUICK PANELS", 11f, theme.accent, true).apply { setPadding(0, dp(15), 0, dp(7)) })
        root.addView(button("WI-FI / СЕТЬ", theme) { openPanel(Settings.Panel.ACTION_WIFI) }, params())
        root.addView(button("BLUETOOTH", theme) { openPanel(Settings.ACTION_BLUETOOTH_SETTINGS) }, params())
        root.addView(button("ЭНЕРГОСБЕРЕЖЕНИЕ", theme) { openSettings(Settings.ACTION_BATTERY_SAVER_SETTINGS) }, params())
        root.addView(button("ЭКРАН И ЯРКОСТЬ", theme) { openSettings(Settings.ACTION_DISPLAY_SETTINGS) }, params())
        root.addView(button("ЗВУК", theme) { openSettings(Settings.ACTION_SOUND_SETTINGS) }, params())
        root.addView(button("ВСЕ НАСТРОЙКИ ANDROID", theme) { openSettings(Settings.ACTION_SETTINGS) }, params())
        root.addView(text("Системные переключатели открывают штатные панели Android. Лаунчер не меняет защищённые настройки напрямую.", 10f, theme.muted, false).apply {
            setPadding(0, dp(14), 0, 0)
        })
        setContentView(root)
    }

    private fun openPanel(action: String) = openSettings(action)
    private fun openSettings(action: String) {
        runCatching { startActivity(Intent(action)) }
            .onFailure { Toast.makeText(this, "Системная панель недоступна на этой версии Android", Toast.LENGTH_SHORT).show() }
    }
    private fun button(title: String, theme: SamuraiTheme, action: () -> Unit) = Button(this).apply {
        text = title; isAllCaps = false; textSize = 12f; setTextColor(theme.text)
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
}
