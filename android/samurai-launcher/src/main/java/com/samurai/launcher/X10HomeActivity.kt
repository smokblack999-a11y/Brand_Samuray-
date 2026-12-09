package com.samurai.launcher

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.os.BatteryManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.EditText
import android.widget.GridLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

class X10HomeActivity : Activity() {
    private val themeStore by lazy { SamuraiThemeStore(this) }
    private val featureStore by lazy { X10FeatureStore(this) }
    private val theme: SamuraiTheme get() = themeStore.loadForDisplay()
    private lateinit var root: LinearLayout
    private lateinit var clock: TextView
    private lateinit var date: TextView
    private lateinit var search: EditText
    private lateinit var appGrid: GridLayout
    private lateinit var favoriteRow: LinearLayout
    private var wallpaperActive = false
    private var renderedThemeSnapshot: SamuraiTheme? = null
    private var apps: List<AppEntry> = emptyList()
    private var liveCore: X10LiveCore? = null
    private lateinit var coreStatusValue: TextView
    private val engineStatusExecutor = Executors.newSingleThreadExecutor()
    private val appDiscoveryExecutor = Executors.newSingleThreadExecutor()
    private var appDiscoveryRequestId = 0
    private var appRenderRequestId = 0
    private var activityDestroyed = false
    private var engineStatusRequestId = 0
    private val prefs by lazy { getSharedPreferences("samurai_x10_launcher", MODE_PRIVATE) }
    private data class AppEntry(val label: String, val packageName: String, val icon: android.graphics.drawable.Drawable)

    private val handler = Handler(Looper.getMainLooper())
    private val clockTick = object : Runnable {
        override fun run() {
            if (::clock.isInitialized) {
                clock.text = SimpleDateFormat("HH:mm", locale()).format(Date())
                date.text = SimpleDateFormat("EEEE · dd.MM.yyyy", locale()).format(Date()).uppercase(locale())
                if (renderedThemeSnapshot != theme) {
                    buildHome()
                    refreshApps()
                    startLiveCore()
                    refreshEngineStatus()
                }
            }
            handler.postDelayed(this, 30_000L)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        buildHome()
        // onResume performs the first app discovery; avoid duplicating it here.
        handler.post(clockTick)
    }

    override fun onResume() {
        super.onResume()
        if (::root.isInitialized) {
            if (renderedThemeSnapshot != theme) buildHome()
            refreshApps()
            startLiveCore()
            refreshEngineStatus()
        }
    }

    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        if (::search.isInitialized) search.clearFocus()
    }

    override fun onPause() {
        liveCore?.stop()
        super.onPause()
    }

    override fun onDestroy() {
        handler.removeCallbacks(clockTick)
        liveCore?.stop()
        activityDestroyed = true
        engineStatusExecutor.shutdownNow()
        appDiscoveryRequestId++
        appDiscoveryExecutor.shutdownNow()
        super.onDestroy()
    }

    private fun buildHome() {
        liveCore?.stop()
        val t = theme
        val wallpaper = themeStore.wallpaper(this, t)
        wallpaperActive = wallpaper != null
        root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = wallpaper ?: ColorDrawable(t.background)
        }
        val scroll = ScrollView(this).apply { isFillViewport = true; clipToPadding = false }
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(20), dp(18), dp(24))
        }
        scroll.addView(content, ViewGroup.LayoutParams(-1, -2))
        // Attach the scroll container before setting the root as the activity content.
        root.addView(scroll, LinearLayout.LayoutParams(-1, -1))
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(0, bars.top, 0, maxOf(bars.bottom, ime.bottom))
            insets
        }

        val header = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        header.addView(label("SAMURAI", 28f, t.text, true), LinearLayout.LayoutParams(0, -2, 1f))
        header.addView(label("X10  /  HYBRID", 10f, t.accent, true).apply {
            background = panel(t.surface, t.accent, 9)
            setPadding(dp(11), dp(8), dp(11), dp(8))
        })
        content.addView(header)
        content.addView(label("YOUR DEVICE. YOUR RULES.", 10f, t.muted, true).apply {
            letterSpacing = 0.15f
            setPadding(0, dp(4), 0, dp(14))
        })

        val hero = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = panel(t.surface, t.accentDeep, 18)
            setPadding(dp(18), dp(15), dp(18), dp(15))
        }
        clock = label("--:--", 48f, t.text, true)
        date = label("LOCAL SYSTEM", 10f, t.muted, true).apply { letterSpacing = 0.12f }
        hero.addView(clock)
        hero.addView(date)
        content.addView(hero, fullWidth(bottom = 10))

        val hud = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        hud.addView(statusChip("BATTERY", batteryLabel(), t), weighted())
        hud.addView(statusChip("PROFILE", t.paletteId.uppercase(Locale.ROOT), t), weighted(left = 6))
        hud.addView(statusChip("CORE", "CHECKING", t), weighted(left = 6))
        content.addView(hud, fullWidth(bottom = 14))

        content.addView(section("QUICK ACCESS  /  БЫСТРЫЙ ДОСТУП", t))
        val quickAccess = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        quickAccess.addView(featureCard("SAMURAI OS", "CAMERA + GPS · PRIVATE GALLERY", t) {
            launchSystemApp("com.samuraios.app", "SAMURAI OS")
        }, weighted())
        quickAccess.addView(featureCard("TELEGRAM", "MESSENGER APP", t) {
            launchSystemApp("org.telegram.messenger", "Telegram")
        }, weighted(left = 8))
        content.addView(quickAccess, fullWidth(bottom = 18))

        content.addView(section("X10 HUD  /  CONTROL DECK", t))
        val rowOne = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        rowOne.addView(featureCard("COMMAND CENTER", "СИСТЕМНЫЕ ПАНЕЛИ", t) {
            startActivity(Intent(this, X10ControlCenterActivity::class.java))
        }, weighted())
        rowOne.addView(featureCard("X10 COMMAND", "ЛОКАЛЬНЫЕ КОМАНДЫ", t) {
            startActivity(Intent(this, X10CommandActivity::class.java))
        }, weighted(left = 8))
        content.addView(rowOne, fullWidth(bottom = 8))
        val rowTwo = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        rowTwo.addView(featureCard("ICON FORGE", "ФОРМЫ ИКОНОК", t) {
            startActivity(Intent(this, X10ControlCenterActivity::class.java))
        }, weighted())
        rowTwo.addView(featureCard("THEME STUDIO", "ПАЛИТРЫ · ОБОИ · ПРОФИЛИ", t) {
            startActivity(Intent(this, ThemeStudioActivity::class.java))
        }, weighted(left = 8))
        content.addView(rowTwo, fullWidth(bottom = 8))
        content.addView(featureCard(
            "NEURAL FIELD  /  " + if (featureStore.liveCoreEnabled()) "ON" else "OFF",
            "ПЛАВНЫЙ ФОНОВЫЙ ЭФФЕКТ · AUTO POWER-SAVE",
            t
        ) {
            featureStore.setLiveCoreEnabled(!featureStore.liveCoreEnabled())
            buildHome()
            startLiveCore()
        }, fullWidth(bottom = 18))
        content.addView(featureCard("SAMURAI ENGINE", "X10 CORE · TASKS · LIVE HEALTH", t) {
            startActivity(Intent(this, X10EngineActivity::class.java))
        }, fullWidth(bottom = 8))
        content.addView(featureCard("WEB AUTOMATION ENGINE", "BROWSER TASKS · SEPARATE RUNTIME", t) {
            startActivity(Intent(this, EngineConnectionActivity::class.java))
        }, fullWidth(bottom = 18))

        content.addView(featureCard("DEVICE AGENT / GUI INTELLIGENCE", "LOCAL VOICE · ACCESSIBILITY · SCREEN CONTROLS", t) {
            startActivity(Intent(this, X10DeviceAgentActivity::class.java))
        }, fullWidth(bottom = 18))

        content.addView(section("PINNED APPS  /  ИЗБРАННОЕ", t))
        favoriteRow = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; background = panel(t.surface, t.accentDeep, 12); setPadding(dp(10), dp(8), dp(10), dp(8)) }
        content.addView(favoriteRow, fullWidth(bottom = 16))

        val drawerHeader = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        drawerHeader.addView(section("APP MATRIX", t), LinearLayout.LayoutParams(0, -2, 1f))
        drawerHeader.addView(label("GRID  /  LOCAL", 9f, t.muted, true))
        content.addView(drawerHeader)
        search = EditText(this).apply {
            hint = "Поиск установленных приложений"
            setSingleLine(true)
            textSize = 13f
            setTextColor(t.text)
            setHintTextColor(t.muted)
            setPadding(dp(13), dp(11), dp(13), dp(11))
            background = panel(t.raised, t.accentDeep, 11)
            addTextChangedListener(object : android.text.TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) { renderApps(s?.toString().orEmpty()) }
                override fun afterTextChanged(s: android.text.Editable?) = Unit
            })
        }
        content.addView(search, fullWidth(top = 8, bottom = 10))
        appGrid = GridLayout(this).apply { columnCount = 4; useDefaultMargins = false }
        content.addView(appGrid, fullWidth())
        renderedThemeSnapshot = t
        content.addView(label("LOCAL-FIRST  ·  NO TELEMETRY  ·  CORE STATUS IS LIVE", 9f, t.muted, true).apply {
            gravity = Gravity.CENTER
            letterSpacing = 0.08f
            setPadding(0, dp(18), 0, dp(5))
        })
        setContentView(root)
        window.statusBarColor = t.background
        window.navigationBarColor = t.background
        if (apps.isNotEmpty()) renderApps(search.text.toString())
    }

    private fun startLiveCore() {
        if (!::root.isInitialized || wallpaperActive) return
        val powerSave = getSystemService(PowerManager::class.java)?.isPowerSaveMode == true
        liveCore = X10LiveCore(root)
        liveCore?.start(theme, featureStore.liveCoreEnabled(), powerSave)
    }

    private fun refreshApps() {
        // PackageManager queries and icon decoding can stall the UI thread on slower
        // devices and emulator images. Discover apps off-main, then publish one snapshot.
        val requestId = ++appDiscoveryRequestId
        val sortLocale = locale()
        appDiscoveryExecutor.execute {
            val discovered = runCatching {
                val query = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
                packageManager.queryIntentActivities(query, PackageManager.MATCH_DEFAULT_ONLY)
                    .mapNotNull { info ->
                        val activity = info.activityInfo ?: return@mapNotNull null
                        if (activity.packageName == packageName) return@mapNotNull null
                        val title = info.loadLabel(packageManager)?.toString()?.trim().orEmpty()
                        if (title.isBlank()) null
                        else AppEntry(title, activity.packageName, info.loadIcon(packageManager))
                    }
                    .distinctBy { it.packageName }
                    .sortedBy { it.label.lowercase(sortLocale) }
            }.getOrDefault(emptyList())

            runOnUiThread {
                if (activityDestroyed || requestId != appDiscoveryRequestId) return@runOnUiThread
                apps = discovered
                if (::favoriteRow.isInitialized) renderFavorites()
                if (::appGrid.isInitialized) renderApps(search.text.toString())
            }
        }
    }

    private fun renderFavorites() {
        favoriteRow.removeAllViews()
        val saved = favoritePackages()
        val appsByPackage = apps.associateBy { it.packageName }
        val pinned = saved.mapNotNull { appsByPackage[it] }
        if (pinned.isEmpty()) {
            favoriteRow.addView(label("Удерживай иконку приложения, чтобы закрепить её здесь", 10f, theme.muted, false))
            return
        }
        pinned.forEach { app ->
            val item = TextView(this).apply {
                text = "◆  " + app.label
                textSize = 12f
                setTextColor(theme.text)
                setPadding(dp(7), dp(7), dp(7), dp(7))
                isClickable = true
                setOnClickListener { launch(app.packageName) }
            }
            favoriteRow.addView(item)
        }
    }

    private fun renderApps(query: String) {
        if (!::appGrid.isInitialized) return
        val renderId = ++appRenderRequestId
        appGrid.removeAllViews()
        val normalized = query.trim()
        val filtered = apps.filter {
            it.label.contains(normalized, ignoreCase = true) || it.packageName.contains(normalized, ignoreCase = true)
        }
        if (filtered.isEmpty()) {
            appGrid.addView(label("Приложения не найдены", 12f, theme.muted, false))
            return
        }

        // Build a small batch per UI turn. Package discovery is already off-main;
        // batching view/icon attachment prevents a large app library from blocking
        // the first interactive frame on slower devices and emulator images.
        val visible = filtered.take(24)
        fun renderBatch(offset: Int) {
            if (activityDestroyed || renderId != appRenderRequestId || !::appGrid.isInitialized) return
            val end = minOf(offset + 6, visible.size)
            for (index in offset until end) {
                val app = visible[index]
                val card = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    gravity = Gravity.CENTER
                    setPadding(dp(4), dp(8), dp(4), dp(8))
                    isClickable = true
                    isFocusable = true
                    contentDescription = app.label
                    setOnClickListener { launch(app.packageName) }
                    setOnLongClickListener { toggleFavorite(app.packageName); true }
                }
                val icon = ImageView(this).apply {
                    setImageDrawable(app.icon)
                    scaleType = ImageView.ScaleType.FIT_CENTER
                    contentDescription = app.label + " icon"
                }
                X10IconForge.apply(icon, theme, featureStore.iconStyle(), resources.displayMetrics.density)
                card.addView(icon, LinearLayout.LayoutParams(dp(46), dp(46)))
                card.addView(label(app.label, 10f, theme.text, true).apply {
                    gravity = Gravity.CENTER
                    maxLines = 2
                    ellipsize = android.text.TextUtils.TruncateAt.END
                    setPadding(0, dp(5), 0, 0)
                })
                val lp = GridLayout.LayoutParams().apply {
                    width = 0
                    height = dp(84)
                    columnSpec = GridLayout.spec(GridLayout.UNDEFINED, 1f)
                    setMargins(dp(2), dp(2), dp(2), dp(2))
                }
                appGrid.addView(card, lp)
            }
            if (end < visible.size) {
                handler.postDelayed({ renderBatch(end) }, 16L)
            } else if (filtered.size > 24 && renderId == appRenderRequestId) {
                appGrid.addView(label("Показаны первые 24 из ${filtered.size}. Уточни поиск.", 10f, theme.muted, false))
            }
        }
        renderBatch(0)
    }

    private fun launchSystemApp(packageName: String, label: String) {
        val intent = packageManager.getLaunchIntentForPackage(packageName)
        if (intent == null) {
            Toast.makeText(this, "$label не установлен", Toast.LENGTH_SHORT).show()
            return
        }
        runCatching { startActivity(intent) }.onFailure {
            Toast.makeText(this, "Не удалось открыть $label", Toast.LENGTH_SHORT).show()
        }
    }

    private fun launch(packageName: String) {
        val intent = packageManager.getLaunchIntentForPackage(packageName)
        if (intent == null) {
            Toast.makeText(this, "Приложение недоступно", Toast.LENGTH_SHORT).show()
            return
        }
        runCatching { startActivity(intent) }.onFailure {
            Toast.makeText(this, "Не удалось открыть приложение", Toast.LENGTH_SHORT).show()
        }
    }

    private fun favoritePackages(): MutableSet<String> {
        val ordered = prefs.getString("favorites_ordered", null)
        if (ordered != null) return ordered.split("\n").filter { it.isNotBlank() }.toMutableSet()
        return prefs.getStringSet("favorites", emptySet())?.toMutableSet() ?: mutableSetOf()
    }

    private fun toggleFavorite(packageName: String) {
        val saved = favoritePackages()
        if (!saved.add(packageName)) saved.remove(packageName)
        prefs.edit().putString("favorites_ordered", saved.joinToString("\n")).remove("favorites").apply()
        renderFavorites()
        renderApps(search.text.toString())
    }

    private fun batteryLabel(): String {
        val value = getSystemService(BatteryManager::class.java)
            ?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) ?: -1
        return if (value in 0..100) value.toString() + "%" else "--"
    }

    private fun locale(): Locale = when (theme.language) {
        "kk" -> Locale("kk", "KZ")
        "en" -> Locale.ENGLISH
        else -> Locale("ru", "RU")
    }

    private fun featureCard(title: String, subtitle: String, t: SamuraiTheme, action: () -> Unit) =
        LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(12), dp(12), dp(12), dp(12))
            background = panel(t.surface, t.accentDeep, 13)
            isClickable = true
            isFocusable = true
            setOnClickListener { action() }
            addView(label(title, 12f, t.text, true))
            addView(label(subtitle, 8f, t.accent, true).apply { setPadding(0, dp(4), 0, 0) })
        }

    private fun statusChip(title: String, value: String, t: SamuraiTheme) =
        LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(9), dp(8), dp(9), dp(8))
            background = panel(t.raised, t.accentDeep, 10)
            addView(label(title, 8f, t.muted, true))
            val valueView = label(value, 10f, t.accent, true)
            if (title == "CORE") coreStatusValue = valueView
            addView(valueView)
        }

    private fun refreshEngineStatus() {
        val requestId = ++engineStatusRequestId
        val connection = X10CoreConnectionStore(this).load()
        if (connection == null) {
            if (::coreStatusValue.isInitialized) coreStatusValue.text = "OFFLINE"
            return
        }
        if (::coreStatusValue.isInitialized) coreStatusValue.text = "CHECKING"
        engineStatusExecutor.execute {
            val reachable = runCatching {
                X10EngineApiClient.verify(connection.endpoint, connection.apiKey)
            }.isSuccess
            runOnUiThread {
                if (!activityDestroyed && requestId == engineStatusRequestId && ::coreStatusValue.isInitialized) {
                    coreStatusValue.text = if (reachable) "ONLINE" else "UNREACHABLE"
                }
            }
        }
    }

    private fun section(value: String, t: SamuraiTheme) =
        label(value, 11f, t.accent, true).apply {
            letterSpacing = 0.1f
            setPadding(0, dp(4), 0, dp(9))
        }

    private fun label(value: String, size: Float, color: Int, bold: Boolean) =
        TextView(this).apply {
            text = value
            textSize = size
            setTextColor(color)
            typeface = if (bold) Typeface.create("sans-serif-condensed", Typeface.BOLD) else Typeface.DEFAULT
        }

    private fun panel(fill: Int, stroke: Int, radius: Int) = GradientDrawable().apply {
        setColor(fill)
        cornerRadius = dp(radius).toFloat()
        setStroke(dp(1), stroke)
    }

    private fun weighted(left: Int = 0) = LinearLayout.LayoutParams(0, dp(58), 1f).apply {
        if (left > 0) leftMargin = dp(left)
    }

    private fun fullWidth(top: Int = 0, bottom: Int = 0) =
        LinearLayout.LayoutParams(-1, -2).apply {
            if (top > 0) topMargin = dp(top)
            if (bottom > 0) bottomMargin = dp(bottom)
        }

    private fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()
}
