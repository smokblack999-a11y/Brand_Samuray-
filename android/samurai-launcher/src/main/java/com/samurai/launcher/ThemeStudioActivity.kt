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
    private var selectedPaletteId = "graphite"
    private var selectedToneMode = "normal"
    private lateinit var paletteGrid: LinearLayout
    private lateinit var toneNormalButton: Button
    private lateinit var toneDeepButton: Button
    private lateinit var buttonTarget: Spinner
    private lateinit var radius: android.widget.SeekBar
    private lateinit var wallpaperDim: android.widget.SeekBar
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

        selectedPaletteId = theme.paletteId
        selectedToneMode = if (theme.toneMode == "deep") "deep" else "normal"
        content.addView(section(tr("palette_family"), theme))
        paletteGrid = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        content.addView(paletteGrid, match())
        content.addView(section(tr("tone_mode"), theme))
        val toneSelector = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
        }
        toneNormalButton = Button(this).apply {
            text = tr("normal")
            isAllCaps = false
            textSize = 11f
        }
        toneDeepButton = Button(this).apply {
            text = tr("deep")
            isAllCaps = false
            textSize = 11f
        }
        toneSelector.addView(toneNormalButton, LinearLayout.LayoutParams(0, dp(48), 1f).apply {
            marginEnd = dp(5)
        })
        toneSelector.addView(toneDeepButton, LinearLayout.LayoutParams(0, dp(48), 1f).apply {
            marginStart = dp(5)
        })
        content.addView(toneSelector, match())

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
            val preset = SamuraiThemePresets.apply(store.load(), selectedPaletteId, selectedToneMode)
            backgroundInput.setText(SamuraiThemeColors.toHex(preset.background))
            surfaceInput.setText(SamuraiThemeColors.toHex(preset.surface))
            raisedInput.setText(SamuraiThemeColors.toHex(preset.raised))
            accentInput.setText(SamuraiThemeColors.toHex(preset.accent))
            deepAccentInput.setText(SamuraiThemeColors.toHex(preset.accentDeep))
            textInput.setText(SamuraiThemeColors.toHex(preset.text))
            mutedInput.setText(SamuraiThemeColors.toHex(preset.muted))
            if (showMessage) Toast.makeText(this, tr("apply_preset"), Toast.LENGTH_SHORT).show()
        }
        fun updateToneButtons() {
            val palette = SamuraiThemePresets.all.firstOrNull { it.id == selectedPaletteId }
                ?: SamuraiThemePresets.all.first()
            val colors = if (selectedToneMode == "deep") palette.deep else palette.normal
            toneNormalButton.background = panel(
                if (selectedToneMode == "normal") colors.accent else colors.raised,
                colors.accent, 10
            )
            toneNormalButton.setTextColor(if (selectedToneMode == "normal") colors.background else colors.text)
            toneDeepButton.background = panel(
                if (selectedToneMode == "deep") colors.accent else colors.raised,
                colors.accent, 10
            )
            toneDeepButton.setTextColor(if (selectedToneMode == "deep") colors.background else colors.text)
        }
        fun renderPaletteCards() {
            paletteGrid.removeAllViews()
            SamuraiThemePresets.all.chunked(2).forEach { pair ->
                val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
                pair.forEachIndexed { index, palette ->
                    val isSelected = palette.id == selectedPaletteId
                    val colors = if (selectedToneMode == "deep") palette.deep else palette.normal
                    val card = LinearLayout(this).apply {
                        orientation = LinearLayout.VERTICAL
                        setPadding(dp(11), dp(10), dp(11), dp(10))
                        background = panel(
                            if (isSelected) colors.surface else theme.surface,
                            if (isSelected) colors.accent else theme.accentDeep,
                            12
                        )
                        isClickable = true
                        isFocusable = true
                    }
                    card.addView(text(
                        (if (isSelected) "✓  " else "") + tr("family_" + palette.id),
                        13f, if (isSelected) colors.accent else theme.text, true
                    ))
                    val swatches = LinearLayout(this).apply {
                        orientation = LinearLayout.HORIZONTAL
                        setPadding(0, dp(7), 0, dp(8))
                    }
                    listOf(colors.background, colors.surface, colors.raised, colors.accent, colors.accentDeep)
                        .forEachIndexed { swatchIndex, color ->
                            val swatch = View(this).apply {
                                background = GradientDrawable().apply {
                                    setColor(color)
                                    cornerRadius = dp(5).toFloat()
                                    setStroke(dp(1), 0x66FFFFFF)
                                }
                            }
                            swatches.addView(swatch, LinearLayout.LayoutParams(0, dp(22), 1f).apply {
                                if (swatchIndex > 0) marginStart = dp(4)
                            })
                        }
                    card.addView(swatches, match())
                    val sample = LinearLayout(this).apply {
                        orientation = LinearLayout.HORIZONTAL
                        gravity = Gravity.CENTER_VERTICAL
                        setPadding(dp(8), dp(7), dp(8), dp(7))
                        background = panel(colors.background, colors.accentDeep, 8)
                    }
                    sample.addView(text("SAMURAI X10", 10f, colors.text, true),
                        LinearLayout.LayoutParams(0, -2, 1f))
                    val sampleButton = TextView(this).apply {
                        text = "GO"
                        textSize = 9f
                        typeface = Typeface.DEFAULT_BOLD
                        gravity = Gravity.CENTER
                        setTextColor(colors.background)
                        setPadding(dp(9), dp(5), dp(9), dp(5))
                        background = panel(colors.accent, colors.accent, 6)
                    }
                    sample.addView(sampleButton)
                    card.addView(sample, match())
                    card.setOnClickListener {
                        selectedPaletteId = palette.id
                        applySelectedPreset()
                        renderPaletteCards()
                        updateToneButtons()
                    }
                    row.addView(card, LinearLayout.LayoutParams(0, -2, 1f).apply {
                        if (index == 0) marginEnd = dp(5) else marginStart = dp(5)
                    })
                }
                if (pair.size == 1) row.addView(View(this), LinearLayout.LayoutParams(0, 1, 1f))
                paletteGrid.addView(row, match().apply { bottomMargin = dp(9) })
            }
        }
        toneNormalButton.setOnClickListener {
            selectedToneMode = "normal"
            applySelectedPreset()
            renderPaletteCards()
            updateToneButtons()
        }
        toneDeepButton.setOnClickListener {
            selectedToneMode = "deep"
            applySelectedPreset()
            renderPaletteCards()
            updateToneButtons()
        }
        renderPaletteCards()
        updateToneButtons()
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

        content.addView(section(tr("profiles"), theme))
        val profileName = EditText(this).apply {
            hint = tr("profile_name")
            setSingleLine(true)
            setTextColor(theme.text)
            setHintTextColor(theme.muted)
            setPadding(dp(12), dp(8), dp(12), dp(8))
            background = panel(theme.raised, theme.accentDeep, 9)
        }
        content.addView(profileName, match())
        val profileSlot = Spinner(this).apply {
            adapter = ArrayAdapter(this@ThemeStudioActivity, android.R.layout.simple_spinner_dropdown_item,
                (1..5).map { "${tr("profile_slot")} $it" })
        }
        content.addView(profileSlot, match())
        fun editedTheme(): SamuraiTheme {
            val old = store.load()
            fun parsed(field: EditText, fallback: Int) =
                SamuraiThemeColors.parseHex(field.text.toString(), fallback)
            return old.copy(
                background = parsed(backgroundInput, old.background),
                surface = parsed(surfaceInput, old.surface),
                raised = parsed(raisedInput, old.raised),
                accent = parsed(accentInput, old.accent),
                accentDeep = parsed(deepAccentInput, old.accentDeep),
                text = parsed(textInput, old.text),
                muted = parsed(mutedInput, old.muted),
                radiusDp = radius.progress + 4,
                language = when (language.selectedItemPosition) { 1 -> "kk"; 2 -> "en"; else -> "ru" },
                wallpaperUri = wallpaperUri,
                buttonImageUri = pendingButtonImageUri ?: buttonImageUri,
                paletteId = selectedPaletteId,
                toneMode = selectedToneMode,
                wallpaperDim = wallpaperDim.progress
            )
        }
        val profileActions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        profileActions.addView(actionButton(tr("profile_save"), theme) {
            val ok = store.saveProfile(profileSlot.selectedItemPosition + 1, profileName.text.toString(), editedTheme())
            Toast.makeText(this, if (ok) tr("profile_saved") else tr("profile_name_required"), Toast.LENGTH_SHORT).show()
        }, LinearLayout.LayoutParams(0, -2, 1f).apply { marginEnd = dp(4) })
        profileActions.addView(actionButton(tr("profile_apply"), theme) {
            val saved = store.loadProfile(profileSlot.selectedItemPosition + 1)
            if (saved == null) Toast.makeText(this, tr("profile_empty"), Toast.LENGTH_SHORT).show()
            else {
                store.save(saved.second)
                Toast.makeText(this, tr("profile_applied") + ": " + saved.first, Toast.LENGTH_SHORT).show()
                recreate()
            }
        }, LinearLayout.LayoutParams(0, -2, 1f).apply { marginStart = dp(4) })
        content.addView(profileActions, match())
        content.addView(actionButton(tr("profile_delete"), theme) {
            val deleted = store.deleteProfile(profileSlot.selectedItemPosition + 1)
            Toast.makeText(
                this,
                tr(if (deleted) "profile_deleted" else "profile_empty"),
                Toast.LENGTH_SHORT
            ).show()
        })

        content.addView(section(tr("automation"), theme))
        val autoTone = android.widget.Switch(this).apply {
            text = tr("auto_tone")
            setTextColor(theme.text)
            isChecked = store.autoToneEnabled()
            setOnCheckedChangeListener { _, enabled -> store.setAutoToneEnabled(enabled) }
        }
        content.addView(autoTone, match())
        content.addView(text(tr("auto_tone_hint"), 10f, theme.muted, false))

        content.addView(section(tr("wallpaper_dim"), theme))
        wallpaperDim = android.widget.SeekBar(this).apply {
            max = 90
            progress = theme.wallpaperDim
        }
        content.addView(wallpaperDim, match())
        content.addView(text(tr("wallpaper_dim_hint"), 10f, theme.muted, false))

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
        radius.setOnSeekBarChangeListener(object : android.widget.SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(seekBar: android.widget.SeekBar?, progress: Int, fromUser: Boolean) = refreshPreview()
            override fun onStartTrackingTouch(seekBar: android.widget.SeekBar?) = Unit
            override fun onStopTrackingTouch(seekBar: android.widget.SeekBar?) = Unit
        })

        content.addView(actionButton(tr("save"), theme) { saveTheme() })
        content.addView(actionButton(tr("reset"), theme) {
            store.save(SamuraiTheme())
            store.setAutoToneEnabled(false)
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
            wallpaperDim = wallpaperDim.progress,
            buttonImageUri = if (buttonTarget.selectedItemPosition == 0) pendingButtonImageUri ?: buttonImageUri else old.buttonImageUri,
            paletteId = selectedPaletteId,
            toneMode = selectedToneMode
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
