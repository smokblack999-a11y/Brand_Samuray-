package com.samurai.launcher

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast

class ThemeStudioActivity : Activity() {
    private val store by lazy { SamuraiThemeStore(this) }
    private lateinit var backgroundInput: EditText
    private lateinit var surfaceInput: EditText
    private lateinit var raisedInput: EditText
    private lateinit var accentInput: EditText
    private lateinit var deepAccentInput: EditText
    private lateinit var textInput: EditText
    private lateinit var mutedInput: EditText
    private lateinit var language: Spinner
    private lateinit var buttonTarget: Spinner
    private lateinit var radius: android.widget.SeekBar
    private var wallpaperUri = ""
    private var buttonImageUri = ""
    private var pendingButtonImageUri: String? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val theme = store.load()
        wallpaperUri = theme.wallpaperUri
        buttonImageUri = theme.buttonImageUri

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(theme.background)
            setPadding(dp(18), dp(14), dp(18), dp(24))
        }
        val scroll = ScrollView(this).apply { isFillViewport = true }
        val content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        scroll.addView(content, ViewGroup.LayoutParams(-1, -2))

        content.addView(text("SAMURAI", 30f, theme.text, true))
        content.addView(text("THEME STUDIO  /  PERSONAL CONTROL", 10f, theme.accent, true))
        content.addView(text("Настраивай палитру, форму, язык и изображения. Изменения сохраняются локально.", 13f, theme.muted, false).apply {
            setPadding(0, dp(10), 0, dp(14))
        })

        content.addView(section("ЦВЕТОВАЯ СИСТЕМА", theme))
        backgroundInput = colorField("Фон · GRAPHITE", theme.background)
        surfaceInput = colorField("Поверхности · DARK GREY", theme.surface)
        raisedInput = colorField("Поднятые панели", theme.raised)
        accentInput = colorField("Акцент · TOXIC ORANGE", theme.accent)
        deepAccentInput = colorField("Глубокий оранжевый", theme.accentDeep)
        textInput = colorField("Основной текст", theme.text)
        mutedInput = colorField("Вторичный текст", theme.muted)
        listOf(backgroundInput, surfaceInput, raisedInput, accentInput, deepAccentInput, textInput, mutedInput).forEach(content::addView)

        content.addView(section("ФОРМА КНОПОК", theme))
        content.addView(text("Скругление углов", 12f, theme.text, true))
        radius = android.widget.SeekBar(this).apply {
            max = 26
            progress = theme.radiusDp - 4
        }
        content.addView(radius, match())
        content.addView(section("ЯЗЫК ИНТЕРФЕЙСА", theme))
        language = Spinner(this).apply {
            adapter = ArrayAdapter(this@ThemeStudioActivity, android.R.layout.simple_spinner_dropdown_item,
                listOf("Русский", "Қазақша", "English"))
            setSelection(when (theme.language) { "kk" -> 1; "en" -> 2; else -> 0 })
        }
        content.addView(language, match())

        content.addView(section("ИЗОБРАЖЕНИЯ ИЗ ГАЛЕРЕИ", theme))
        content.addView(actionButton("ВЫБРАТЬ ОБОИ ИЗ ГАЛЕРЕИ", theme) { pickImage(REQUEST_WALLPAPER) })
        content.addView(text("КАКУЮ КНОПКУ ИЗМЕНЯЕМ", 11f, theme.text, true))
        buttonTarget = Spinner(this).apply {
            adapter = ArrayAdapter(this@ThemeStudioActivity, android.R.layout.simple_spinner_dropdown_item,
                listOf("Все кнопки", "Telegram", "Camera + GPS", "SAMURAI OS", "System"))
        }
        content.addView(buttonTarget, match())
        content.addView(actionButton("ВЫБРАТЬ ИЗОБРАЖЕНИЕ ДЛЯ КНОПКИ", theme) { pickImage(REQUEST_BUTTONS) })
        content.addView(text("Изображения выбираются через системный Photo Picker / SAF. Доступ сохраняется для повторного запуска.", 11f, theme.muted, false).apply {
            setPadding(0, dp(7), 0, dp(12))
        })

        val preview = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(16), dp(18), dp(16), dp(18))
            background = panel(theme.surface, theme.accentDeep, theme.radiusDp)
        }
        val previewLabel = text("LIVE PREVIEW", 10f, theme.accent, true)
        val previewTitle = text("SAMURAI X10", 24f, theme.text, true)
        val previewCaption = text("COMMAND  /  CONTROL  /  EXECUTE", 10f, theme.muted, true)
        preview.addView(previewLabel)
        preview.addView(previewTitle)
        preview.addView(previewCaption)
        content.addView(preview, match().apply { topMargin = dp(14); bottomMargin = dp(14) })

        fun refreshPreview() {
            val current = store.load()
            fun color(field: EditText, fallback: Int) =
                SamuraiThemeColors.parseHex(field.text.toString(), fallback)
            val bg = color(surfaceInput, current.surface)
            val border = color(deepAccentInput, current.accentDeep)
            val accent = color(accentInput, current.accent)
            preview.background = panel(bg, border, radius.progress + 4)
            previewLabel.setTextColor(accent)
            previewTitle.setTextColor(color(textInput, current.text))
            previewCaption.setTextColor(color(mutedInput, current.muted))
        }
        val previewWatcher = object : android.text.TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = refreshPreview()
            override fun afterTextChanged(s: android.text.Editable?) = Unit
        }
        listOf(surfaceInput, deepAccentInput, accentInput, textInput, mutedInput).forEach {
            it.addTextChangedListener(previewWatcher)
        }
        radius.setOnSeekBarChangeListener(object : android.widget.SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(seekBar: android.widget.SeekBar?, progress: Int, fromUser: Boolean) = refreshPreview()
            override fun onStartTrackingTouch(seekBar: android.widget.SeekBar?) = Unit
            override fun onStopTrackingTouch(seekBar: android.widget.SeekBar?) = Unit
        })

        content.addView(actionButton("СОХРАНИТЬ И ПРИМЕНИТЬ", theme) { saveTheme() })
        content.addView(actionButton("СБРОСИТЬ К БАЗОВОЙ ТЕМЕ", theme) {
            store.save(SamuraiTheme())
            store.clearButtonImages()
            Toast.makeText(this, "Базовая тема восстановлена", Toast.LENGTH_SHORT).show()
            recreate()
        })

        root.addView(scroll, LinearLayout.LayoutParams(-1, 0, 1f))
        setContentView(root)
    }

    private fun colorField(title: String, value: Int): EditText {
        val input = EditText(this).apply {
            hint = title
            setSingleLine(true)
            setText(SamuraiThemeColors.toHex(value))
            setTextColor(Color.WHITE)
            setHintTextColor(0xFFAAA39A.toInt())
            textSize = 14f
            setPadding(dp(12), dp(8), dp(12), dp(8))
            background = panel(0xFF3A3E40.toInt(), 0xFF6A625A.toInt(), 9)
        }
        return input.apply { layoutParams = match().apply { bottomMargin = dp(7) } }
    }

    private fun saveTheme() {
        val fields = listOf(backgroundInput, surfaceInput, raisedInput, accentInput, deepAccentInput, textInput, mutedInput)
        if (fields.any { !SamuraiThemeColors.isValidHex(it.text.toString()) }) {
            Toast.makeText(this, "Проверь HEX-цвет: нужен формат #RRGGBB или #AARRGGBB", Toast.LENGTH_LONG).show()
            return
        }
        val old = store.load()
        fun parsed(field: EditText, fallback: Int) = SamuraiThemeColors.parseHex(field.text.toString(), fallback)
        val lang = when (language.selectedItemPosition) { 1 -> "kk"; 2 -> "en"; else -> "ru" }
        if (buttonTarget.selectedItemPosition == 0 && pendingButtonImageUri != null) {
            store.clearButtonImages()
        }
        store.save(old.copy(
            background = parsed(backgroundInput, old.background),
            surface = parsed(surfaceInput, old.surface),
            raised = parsed(raisedInput, old.raised),
            accent = parsed(accentInput, old.accent),
            accentDeep = parsed(deepAccentInput, old.accentDeep),
            text = parsed(textInput, old.text),
            muted = parsed(mutedInput, old.muted),
            radiusDp = radius.progress + 4,
            language = lang,
            wallpaperUri = wallpaperUri,
            buttonImageUri = if (buttonTarget.selectedItemPosition == 0) pendingButtonImageUri ?: buttonImageUri else old.buttonImageUri
        ))
        pendingButtonImageUri?.let { uri ->
            val targetId = when (buttonTarget.selectedItemPosition) {
                1 -> "telegram"
                2 -> "camera"
                3 -> "samurai"
                4 -> "system"
                else -> "all"
            }
            if (targetId != "all") store.saveButtonImage(targetId, uri)
        }
        Toast.makeText(this, "Настройки темы сохранены", Toast.LENGTH_SHORT).show()
        finish()
    }

    private fun pickImage(request: Int) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "image/*"
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        }
        startActivityForResult(intent, request)
    }

    @Deprecated("Legacy activity result keeps compatibility with the current minSdk")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (resultCode != RESULT_OK) return
        val uri: Uri = data?.data ?: return
        val persisted = runCatching {
            contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            true
        }.getOrDefault(false)
        if (!persisted) {
            Toast.makeText(this, "Не удалось сохранить доступ к изображению", Toast.LENGTH_LONG).show()
            return
        }
        if (requestCode == REQUEST_WALLPAPER) wallpaperUri = uri.toString()
        if (requestCode == REQUEST_BUTTONS) pendingButtonImageUri = uri.toString()
        Toast.makeText(this, "Изображение выбрано", Toast.LENGTH_SHORT).show()
    }

    private fun section(title: String, theme: SamuraiTheme) =
        text(title, 11f, theme.accent, true).apply { setPadding(0, dp(17), 0, dp(8)) }

    private fun text(value: String, size: Float, color: Int, bold: Boolean) =
        TextView(this).apply {
            text = value
            textSize = size
            setTextColor(color)
            typeface = if (bold) Typeface.create("sans-serif", Typeface.BOLD) else Typeface.DEFAULT
            setPadding(0, dp(2), 0, dp(2))
        }

    private fun actionButton(title: String, theme: SamuraiTheme, action: () -> Unit) =
        Button(this).apply {
            text = title
            setTextColor(theme.text)
            textSize = 12f
            isAllCaps = false
            background = panel(theme.raised, theme.accent, theme.radiusDp)
            setOnClickListener { action() }
            layoutParams = match().apply { bottomMargin = dp(8) }
        }

    private fun panel(fill: Int, stroke: Int, radius: Int) = GradientDrawable().apply {
        setColor(fill)
        cornerRadius = dp(radius).toFloat()
        setStroke(dp(1), stroke)
    }

    private fun match() = LinearLayout.LayoutParams(-1, -2)
    private fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()

    companion object {
        private const val REQUEST_WALLPAPER = 8101
        private const val REQUEST_BUTTONS = 8102
    }
}
