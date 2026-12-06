package com.samurai.launcher

import android.app.Activity
import android.animation.ArgbEvaluator
import android.animation.ValueAnimator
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
    private lateinit var paletteFamily: Spinner
    private lateinit var toneMode: Spinner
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
        content.addView(text(tr("title"), 15f, theme.accent, true))
        content.addView(text(tr("subtitle"), 10f, theme.muted, true))
        content.addView(text(tr("intro"), 13f, theme.muted, false).apply {
            setPadding(0, dp(10), 0, dp(14))
        })

        content.addView(section(tr("palette_family"), theme))
        paletteFamily = Spinner(this).apply {
            adapter = ArrayAdapter(this@ThemeStudioActivity, android.R.layout.simple_spinner_dropdown_item,
                listOf(
                    tr("family_graphite"), tr("family_ocean"), tr("family_emerald"),
                    tr("family_violet"), tr("family_crimson"), tr("family_amber")
                ))
            setSelection(SamuraiThemePresets.indexOf(theme.paletteId))
        }
        content.addView(paletteFamily, match())
        content.addView(section(tr("tone_mode"), theme))
        toneMode = Spinner(this).apply {
            adapter = ArrayAdapter(this@ThemeStudioActivity, android.R.layout.simple_spinner_dropdown_item,
                listOf(tr("normal"), tr("deep")))
            setSelection(if (theme.toneMode == "deep") 1 else 0)
        }
        content.addView(toneMode, match())

        content.addView(section(tr("palette"), theme))
        backgroundInput = colorField(tr("background"), theme.background)
        surfaceInput = colorField(tr("surface"), theme.surface)
        raisedInput = colorField(tr("raised"), theme.raised)
        accentInput = colorField(tr("accent"), theme.accent)
        deepAccentInput = colorField(tr("deep_accent"), theme.accentDeep)
        textInput = colorField(tr("text"), theme.text)
        mutedInput = colorField(tr("muted"), theme.muted)
        listOf(backgroundInput, surfaceInput, raisedInput, accentInput, deepAccentInput, textInput, mutedInput).forEach(content::addView)
        fun applySelectedPreset(showMessage: Boolean = false) {
            val palette = SamuraiThemePresets.all[paletteFamily.selectedItemPosition.coerceIn(0, SamuraiThemePresets.all.lastIndex)]
            val mode = if (toneMode.selectedItemPosition == 1) "deep" else "normal"
            val preset = SamuraiThemePresets.apply(store.load(), palette.id, mode)
            backgroundInput.setText(SamuraiThemeColors.toHex(preset.background))
            surfaceInput.setText(SamuraiThemeColors.toHex(preset.surface))
            raisedInput.setText(SamuraiThemeColors.toHex(preset.raised))
            accentInput.setText(SamuraiThemeColors.toHex(preset.accent))
            deepAccentInput.setText(SamuraiThemeColors.toHex(preset.accentDeep))
            textInput.setText(SamuraiThemeColors.toHex(preset.text))
            mutedInput.setText(SamuraiThemeColors.toHex(preset.muted))
            if (showMessage) Toast.makeText(this, tr("apply_preset"), Toast.LENGTH_SHORT).show()
        }
        content.addView(actionButton(tr("apply_preset"), theme) {
            applySelectedPreset(showMessage = true)
        })

        content.addView(section(tr("shape"), theme))
        content.addView(text(tr("radius"), 12f, theme.text, true))
        radius = android.widget.SeekBar(this).apply {
            max = 26
            progress = theme.radiusDp - 4
        }
        content.addView(radius, match())
        content.addView(section(tr("language"), theme))
        language = Spinner(this).apply {
            adapter = ArrayAdapter(this@ThemeStudioActivity, android.R.layout.simple_spinner_dropdown_item,
                listOf("Русский", "Қазақша", "English"))
            setSelection(when (theme.language) { "kk" -> 1; "en" -> 2; else -> 0 })
        }
        content.addView(language, match())

        content.addView(section(tr("images"), theme))
        content.addView(actionButton(tr("wallpaper"), theme) { pickImage(REQUEST_WALLPAPER) })
        content.addView(text(tr("button_target"), 11f, theme.text, true))
        buttonTarget = Spinner(this).apply {
            adapter = ArrayAdapter(this@ThemeStudioActivity, android.R.layout.simple_spinner_dropdown_item,
                listOf(tr("all_buttons"), tr("telegram"), tr("camera"), tr("samurai"), tr("system")))
        }
        content.addView(buttonTarget, match())
        content.addView(actionButton(tr("button_image"), theme) { pickImage(REQUEST_BUTTONS) })
        content.addView(text(tr("image_hint"), 11f, theme.muted, false).apply {
            setPadding(0, dp(7), 0, dp(12))
        })

        val preview = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(16), dp(18), dp(16), dp(18))
            background = panel(theme.surface, theme.accentDeep, theme.radiusDp)
        }
        val previewLabel = text(tr("preview"), 10f, theme.accent, true)
        val previewTitle = text("SAMURAI X10", 24f, theme.text, true)
        val previewCaption = text(tr("preview_caption"), 10f, theme.muted, true)
        preview.addView(previewLabel)
        preview.addView(previewTitle)
        preview.addView(previewCaption)
        content.addView(preview, match().apply { topMargin = dp(14); bottomMargin = dp(14) })

        var previewSurfaceColor = theme.surface
        var previewBorderColor = theme.accentDeep
        var previewAccentColor = theme.accent
        var previewTextColor = theme.text
        var previewMutedColor = theme.muted
        var previewAnimator: ValueAnimator? = null
        fun refreshPreview() {
            val current = store.load()
            fun color(field: EditText, fallback: Int) =
                SamuraiThemeColors.parseHex(field.text.toString(), fallback)
            val targetSurface = color(surfaceInput, current.surface)
            val targetBorder = color(deepAccentInput, current.accentDeep)
            val targetAccent = color(accentInput, current.accent)
            val targetText = color(textInput, current.text)
            val targetMuted = color(mutedInput, current.muted)
            previewAnimator?.cancel()
            if (!ValueAnimator.areAnimatorsEnabled()) {
                preview.background = panel(targetSurface, targetBorder, radius.progress + 4)
                previewLabel.setTextColor(targetAccent)
                previewTitle.setTextColor(targetText)
                previewCaption.setTextColor(targetMuted)
                previewSurfaceColor = targetSurface
                previewBorderColor = targetBorder
                previewAccentColor = targetAccent
                previewTextColor = targetText
                previewMutedColor = targetMuted
                return
            }
            previewAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
                duration = 220L
                addUpdateListener { animation ->
                    val fraction = animation.animatedValue as Float
                    fun blend(from: Int, to: Int) =
                        ArgbEvaluator().evaluate(fraction, from, to) as Int
                    preview.background = panel(
                        blend(previewSurfaceColor, targetSurface),
                        blend(previewBorderColor, targetBorder),
                        radius.progress + 4
                    )
                    previewLabel.setTextColor(blend(previewAccentColor, targetAccent))
                    previewTitle.setTextColor(blend(previewTextColor, targetText))
                    previewCaption.setTextColor(blend(previewMutedColor, targetMuted))
                }
                addListener(object : android.animation.AnimatorListenerAdapter() {
                    override fun onAnimationEnd(animation: android.animation.Animator) {
                        previewSurfaceColor = targetSurface
                        previewBorderColor = targetBorder
                        previewAccentColor = targetAccent
                        previewTextColor = targetText
                        previewMutedColor = targetMuted
                    }
                })
                start()
            }
        }
        val previewWatcher = object : android.text.TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = refreshPreview()
            override fun afterTextChanged(s: android.text.Editable?) = Unit
        }
        listOf(surfaceInput, deepAccentInput, accentInput, textInput, mutedInput).forEach {
            it.addTextChangedListener(previewWatcher)
        }
        var lastPalettePosition = paletteFamily.selectedItemPosition
        var lastTonePosition = toneMode.selectedItemPosition
        paletteFamily.onItemSelectedListener = object : android.widget.AdapterView.OnItemSelectedListener {
            override fun onNothingSelected(parent: android.widget.AdapterView<*>?) = Unit
            override fun onItemSelected(parent: android.widget.AdapterView<*>?, view: View?, position: Int, id: Long) {
                if (position != lastPalettePosition) {
                    lastPalettePosition = position
                    applySelectedPreset()
                }
            }
        }
        toneMode.onItemSelectedListener = object : android.widget.AdapterView.OnItemSelectedListener {
            override fun onNothingSelected(parent: android.widget.AdapterView<*>?) = Unit
            override fun onItemSelected(parent: android.widget.AdapterView<*>?, view: View?, position: Int, id: Long) {
                if (position != lastTonePosition) {
                    lastTonePosition = position
                    applySelectedPreset()
                }
            }
        }

        radius.setOnSeekBarChangeListener(object : android.widget.SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(seekBar: android.widget.SeekBar?, progress: Int, fromUser: Boolean) = refreshPreview()
            override fun onStartTrackingTouch(seekBar: android.widget.SeekBar?) = Unit
            override fun onStopTrackingTouch(seekBar: android.widget.SeekBar?) = Unit
        })

        content.addView(actionButton(tr("save"), theme) { saveTheme() })
        content.addView(actionButton(tr("reset"), theme) {
            store.save(SamuraiTheme())
            store.clearButtonImages()
            Toast.makeText(this, tr("reset_done"), Toast.LENGTH_SHORT).show()
            recreate()
        })

        root.addView(scroll, LinearLayout.LayoutParams(-1, 0, 1f))
        setContentView(root)
    }

    private fun tr(key: String): String = ThemeStudioStrings.get(store.load().language, key)

    private fun colorField(title: String, value: Int): EditText {
        val input = EditText(this).apply {
            hint = title
            setSingleLine(true)
            setText(SamuraiThemeColors.toHex(value))
            val currentTheme = store.load()
            setTextColor(currentTheme.text)
            setHintTextColor(currentTheme.muted)
            textSize = 14f
            setPadding(dp(12), dp(8), dp(12), dp(8))
            background = panel(store.load().raised, store.load().accentDeep, 9)
        }
        return input.apply { layoutParams = match().apply { bottomMargin = dp(7) } }
    }

    private fun saveTheme() {
        val fields = listOf(backgroundInput, surfaceInput, raisedInput, accentInput, deepAccentInput, textInput, mutedInput)
        if (fields.any { !SamuraiThemeColors.isValidHex(it.text.toString()) }) {
            Toast.makeText(this, tr("invalid_hex"), Toast.LENGTH_LONG).show()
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
            buttonImageUri = if (buttonTarget.selectedItemPosition == 0) pendingButtonImageUri ?: buttonImageUri else old.buttonImageUri,
            paletteId = SamuraiThemePresets.all[paletteFamily.selectedItemPosition.coerceIn(0, SamuraiThemePresets.all.lastIndex)].id,
            toneMode = if (toneMode.selectedItemPosition == 1) "deep" else "normal"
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
        Toast.makeText(this, tr("saved"), Toast.LENGTH_SHORT).show()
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
            Toast.makeText(this, tr("permission_error"), Toast.LENGTH_LONG).show()
            return
        }
        if (requestCode == REQUEST_WALLPAPER) wallpaperUri = uri.toString()
        if (requestCode == REQUEST_BUTTONS) pendingButtonImageUri = uri.toString()
        Toast.makeText(this, tr("image_selected"), Toast.LENGTH_SHORT).show()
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
