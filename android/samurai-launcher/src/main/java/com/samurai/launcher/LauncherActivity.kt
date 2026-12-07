package com.samurai.launcher

import android.app.Activity
import android.animation.ValueAnimator
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.ColorDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.EditText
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

/**
 * SAMURAI X10 HOME.
 * Offline-first launcher: app discovery, search, local favorites and safe system shortcuts.
 * It does not claim to control Android permissions, network state, VPN or SAMURAI Core.
 */
class LauncherActivity : Activity() {
    private val themeStore by lazy { SamuraiThemeStore(this) }
    private val theme: SamuraiTheme get() = themeStore.loadForDisplay()
    private val black: Int get() = theme.background
    private val surface: Int get() = theme.surface
    private val surfaceRaised: Int get() = theme.raised
    private val crimson: Int get() = theme.accent
    private val crimsonDark: Int get() = theme.accentDeep
    private val white: Int get() = theme.text
    private val muted: Int get() = theme.muted
    private var renderedThemeSnapshot: SamuraiTheme? = null
    private var themeTransition: ValueAnimator? = null
    private val prefs by lazy { getSharedPreferences("samurai_x10_launcher", MODE_PRIVATE) }

    private lateinit var clockView: TextView
    private lateinit var dateView: TextView
    private lateinit var search: EditText
    private lateinit var favoritesList: LinearLayout
    private lateinit var appList: LinearLayout
    private lateinit var countView: TextView

    private data class LaunchableApp(
        val label: String,
        val packageName: String,
        val className: String,
        val icon: android.graphics.drawable.Drawable
    )

    private var launchables: List<LaunchableApp> = emptyList()
    private val handler = Handler(Looper.getMainLooper())
    private val clockTick = object : Runnable {
        override fun run() {
            if (::clockView.isInitialized) {
                clockView.text = SimpleDateFormat("HH:mm", themeLocale()).format(Date())
                dateView.text = SimpleDateFormat("EEEE  /  dd.MM.yyyy", themeLocale())
                    .format(Date()).uppercase(themeLocale())
                if (renderedThemeSnapshot != theme) {
                    buildHome()
                    refreshApps()
                }
            }
            handler.postDelayed(this, 30_000L)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = black
        window.navigationBarColor = black
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        buildHome()
        refreshApps()
        handler.post(clockTick)
    }

    override fun onResume() {
        super.onResume()
        if (::appList.isInitialized && renderedThemeSnapshot != theme) buildHome()
        if (::appList.isInitialized) refreshApps()
    }

    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        // A HOME launcher should remain on the home screen instead of finishing.
        if (::search.isInitialized) search.clearFocus()
    }

    override fun onDestroy() {
        handler.removeCallbacks(clockTick)
        themeTransition?.cancel()
        super.onDestroy()
    }

    private fun buildHome() {
        val previousTheme = renderedThemeSnapshot
        val wallpaper = themeStore.wallpaper(this, theme)
        window.statusBarColor = previousTheme?.background ?: black
        window.navigationBarColor = previousTheme?.background ?: black
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = wallpaper ?: ColorDrawable(previousTheme?.background ?: black)
        }
        val scroll = ScrollView(this).apply { isFillViewport = true }
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(22), dp(20), dp(18))
        }
        scroll.addView(content, ViewGroup.LayoutParams(-1, -2))
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val systemBars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(0, systemBars.top, 0, maxOf(systemBars.bottom, ime.bottom))
            insets
        }

        val brandRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        brandRow.addView(TextView(this).apply {
            text = "SAMURAI"
            textSize = 29f
            letterSpacing = 0.12f
            typeface = Typeface.create("sans-serif-condensed", Typeface.BOLD)
            setTextColor(white)
        }, LinearLayout.LayoutParams(0, -2, 1f))
        brandRow.addView(TextView(this).apply {
            text = "X10 / HOME"
            textSize = 10f
            letterSpacing = 0.16f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(crimson)
            gravity = Gravity.CENTER
            background = panel(crimsonDark, crimson, 8)
            setPadding(dp(10), dp(7), dp(10), dp(7))
        })
        content.addView(brandRow)

        content.addView(label(tr("tagline"), 11f, crimson, true).apply {
            letterSpacing = 0.15f
            setPadding(0, dp(5), 0, dp(10))
        })
        content.addView(commandTile(tr("theme"), tr("theme_sub")) {
            startActivity(Intent(this, ThemeStudioActivity::class.java))
        }, marginParams(bottom = 14))

        val clockPanel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = panel(surface, crimsonDark, 14)
            setPadding(dp(17), dp(13), dp(17), dp(13))
        }
        clockView = label("--:--", 43f, white, true).apply { letterSpacing = 0.04f }
        dateView = label("LOCAL SYSTEM", 10f, muted, true).apply {
            letterSpacing = 0.14f
            setPadding(0, dp(1), 0, 0)
        }
        clockPanel.addView(clockView)
        clockPanel.addView(dateView)
        content.addView(clockPanel, marginParams(bottom = 15))

        content.addView(sectionTitle(tr("deck")))
        val deckTop = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        deckTop.addView(commandTile("TELEGRAM", "OPEN MESSENGER", skinId = "telegram") {
            launchPackage("org.telegram.messenger")
        }, weightedTile())
        deckTop.addView(commandTile("CAMERA + GPS", "SAMURAI CAMERA / GALLERY", skinId = "camera") {
            launchPackage("com.samuraios.app")
        }, weightedTile(left = 8))
        content.addView(deckTop)
        val deckBottom = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        deckBottom.addView(commandTile("SAMURAI OS", "CORE APP", skinId = "samurai") {
            launchPackage("com.samuraios.app")
        }, weightedTile())
        deckBottom.addView(commandTile("SYSTEM", "ANDROID SETTINGS", skinId = "system") {
            runCatching { startActivity(Intent(Settings.ACTION_SETTINGS)) }
                .onFailure { toast("System Settings unavailable") }
        }, weightedTile(left = 8))
        content.addView(deckBottom)
        content.addView(commandTile(tr("engine"), tr("engine_sub"), skinId = "engine") {
            startActivity(Intent(this, EngineConnectionActivity::class.java))
        }, marginParams(bottom = 8))

        content.addView(sectionTitle(tr("favorites")).apply { setPadding(0, dp(20), 0, dp(8)) })
        content.addView(label(tr("favorite_hint"), 10f, muted, false))
        favoritesList = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = panel(surface, crimsonDark, 12)
            setPadding(dp(8), dp(8), dp(8), dp(8))
        }
        content.addView(favoritesList, marginParams(bottom = 18))

        val drawerHeader = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        drawerHeader.addView(sectionTitle(tr("apps")), LinearLayout.LayoutParams(0, -2, 1f))
        countView = label("0 APPS", 10f, crimson, true)
        drawerHeader.addView(countView)
        content.addView(drawerHeader)

        search = EditText(this).apply {
            hint = tr("search")
            setSingleLine(true)
            textSize = 13f
            letterSpacing = 0.05f
            setTextColor(white)
            setHintTextColor(muted)
            setPadding(dp(14), dp(10), dp(14), dp(10))
            background = panel(surfaceRaised, crimsonDark, 10)
            addTextChangedListener(object : android.text.TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                    renderApps(s?.toString().orEmpty())
                }
                override fun afterTextChanged(s: android.text.Editable?) = Unit
            })
        }
        content.addView(search, LinearLayout.LayoutParams(-1, dp(48)).apply {
            topMargin = dp(9)
            bottomMargin = dp(8)
        })
        appList = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        content.addView(appList)

        content.addView(View(this).apply { setBackgroundColor(crimsonDark) },
            LinearLayout.LayoutParams(-1, dp(1)).apply {
                topMargin = dp(18)
                bottomMargin = dp(10)
            })
        content.addView(label("LOCAL HOME  •  ENGINE OPTIONAL  •  NO TELEMETRY", 9f, muted, true).apply {
            gravity = Gravity.CENTER
            letterSpacing = 0.06f
        })

        root.addView(scroll, LinearLayout.LayoutParams(-1, 0, 1f))
        setContentView(root)
        if (wallpaper == null && previousTheme != null && previousTheme.background != black) {
            themeTransition?.cancel()
            if (!ValueAnimator.areAnimatorsEnabled()) {
                root.setBackgroundColor(black)
                window.statusBarColor = black
                window.navigationBarColor = black
                renderedThemeSnapshot = theme
                return
            }
            themeTransition = ValueAnimator.ofArgb(previousTheme.background, black).apply {
                duration = 260L
                addUpdateListener { animation ->
                    val color = animation.animatedValue as Int
                    root.setBackgroundColor(color)
                    window.statusBarColor = color
                    window.navigationBarColor = color
                }
                start()
            }
        } else {
            window.statusBarColor = black
            window.navigationBarColor = black
        }
        renderedThemeSnapshot = theme
    }

    private fun refreshApps() {
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        launchables = packageManager.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY)
            .mapNotNull { resolved ->
                val info = resolved.activityInfo ?: return@mapNotNull null
                if (info.packageName == packageName) return@mapNotNull null
                val title = resolved.loadLabel(packageManager)?.toString()?.trim().orEmpty()
                if (title.isBlank()) return@mapNotNull null
                runCatching {
                    LaunchableApp(title, info.packageName, info.name, resolved.loadIcon(packageManager))
                }.getOrNull()
            }
            .distinctBy { it.packageName }
            .sortedBy { it.label.lowercase(Locale.getDefault()) }

        renderFavorites()
        if (::search.isInitialized) renderApps(search.text.toString())
    }

    private fun renderFavorites() {
        if (!::favoritesList.isInitialized) return
        favoritesList.removeAllViews()
        val saved = favoritePackages()
        val installed = launchables.associateBy { it.packageName }
        val favorites = saved.mapNotNull { installed[it] }
        if (favorites.isEmpty()) {
            favoritesList.addView(label(tr("empty_favorites"), 11f, muted, false).apply {
                gravity = Gravity.CENTER
                setPadding(0, dp(12), 0, dp(12))
            })
            return
        }
        favorites.forEach { app -> favoritesList.addView(appRow(app, favorite = true)) }
    }

    private fun renderApps(query: String) {
        if (!::appList.isInitialized) return
        appList.removeAllViews()
        val normalized = query.trim().lowercase(Locale.getDefault())
        val filtered = launchables.filter {
            it.label.lowercase(Locale.getDefault()).contains(normalized) ||
                it.packageName.lowercase(Locale.getDefault()).contains(normalized)
        }
        countView.text = "${filtered.size} / ${launchables.size} ${tr("apps_count")}"
        if (filtered.isEmpty()) {
            appList.addView(label(
                if (launchables.isEmpty()) tr("empty_apps") else tr("empty_match"),
                12f, muted, false
            ).apply { setPadding(dp(8), dp(18), dp(8), dp(18)) })
            return
        }
        filtered.forEach { app ->
            appList.addView(appRow(app, favoritePackages().contains(app.packageName)))
        }
    }

    private fun appRow(app: LaunchableApp, favorite: Boolean): View {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(11), dp(9), dp(11), dp(9))
            background = panel(surface, crimsonDark, 10)
            isClickable = true
            isFocusable = true
            setOnClickListener { launchApp(app) }
            setOnLongClickListener {
                toggleFavorite(app.packageName)
                true
            }
        }
        row.addView(ImageView(this).apply {
            setImageDrawable(app.icon)
            contentDescription = "${app.label} icon"
            scaleType = ImageView.ScaleType.FIT_CENTER
        }, LinearLayout.LayoutParams(dp(38), dp(38)))
        val labels = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(12), 0, dp(6), 0)
        }
        labels.addView(label(app.label, 14f, white, true).apply { maxLines = 1 })
        labels.addView(label(app.packageName, 9f, muted, false).apply { maxLines = 1 })
        row.addView(labels, LinearLayout.LayoutParams(0, -2, 1f))
        row.contentDescription = "${app.label}, ${if (favorite) "pinned" else "not pinned"}"
        row.addView(label(if (favorite) tr("pinned") else tr("open"), 9f, crimson, true))
        return row.apply {
            layoutParams = LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(6) }
        }
    }

    private fun commandTile(title: String, subtitle: String, skinId: String = "all", action: () -> Unit): View {
        val tile = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            background = themeStore.buttonBackground(this@LauncherActivity, theme, skinId)
            setPadding(dp(13), dp(13), dp(10), dp(13))
            contentDescription = "$title. $subtitle"
            isClickable = true
            isFocusable = true
            setOnClickListener { action() }
        }
        tile.addView(label(title, 13f, white, true).apply { letterSpacing = 0.06f })
        tile.addView(label(subtitle, 9f, crimson, true).apply { setPadding(0, dp(3), 0, 0) })
        return tile
    }

    private fun launchPackage(packageName: String) {
        val launch = packageManager.getLaunchIntentForPackage(packageName)
        if (launch == null) {
            toast("App not installed or not visible: $packageName")
            return
        }
        runCatching { startActivity(launch) }
            .onFailure { toast("Unable to launch application") }
    }

    private fun launchApp(app: LaunchableApp) {
        val intent = Intent(Intent.ACTION_MAIN).apply {
            addCategory(Intent.CATEGORY_LAUNCHER)
            setClassName(app.packageName, app.className)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        runCatching { startActivity(intent) }
            .onFailure { toast("Unable to open ${app.label}") }
    }

    private fun favoritePackages(): MutableList<String> {
        val ordered = prefs.getString("favorites_ordered", null)
        if (ordered != null) return ordered.split("\n").filter { it.isNotBlank() }.distinct().toMutableList()

        // One-time migration from the first X10 prototype's unordered StringSet.
        val legacy = prefs.getStringSet("favorites", emptySet())?.toList().orEmpty().sorted()
        if (legacy.isNotEmpty()) {
            prefs.edit().putString("favorites_ordered", legacy.joinToString("\n")).remove("favorites").apply()
        }
        return legacy.toMutableList()
    }

    private fun toggleFavorite(packageName: String) {
        val favorites = favoritePackages()
        if (!favorites.remove(packageName)) favorites.add(packageName)
        prefs.edit().putString("favorites_ordered", favorites.joinToString("\n")).apply()
        renderFavorites()
        renderApps(search.text.toString())
    }

    private fun themeLocale(): Locale = when (theme.language) {
        "kk" -> Locale("kk", "KZ")
        "en" -> Locale.ENGLISH
        else -> Locale("ru", "RU")
    }

    private fun tr(key: String): String = LauncherStrings.get(theme.language, key)

    private fun sectionTitle(text: String): TextView =
        label(text, 13f, crimson, true).apply {
            letterSpacing = 0.13f
            setPadding(0, dp(16), 0, dp(9))
        }

    private fun label(text: String, size: Float, color: Int, bold: Boolean): TextView =
        TextView(this).apply {
            this.text = text
            textSize = size
            setTextColor(color)
            typeface = if (bold) Typeface.create("sans-serif-condensed", Typeface.BOLD)
                       else Typeface.create("sans-serif", Typeface.NORMAL)
            setPadding(0, dp(2), 0, dp(2))
        }

    private fun panel(color: Int, stroke: Int, radiusDp: Int) = GradientDrawable().apply {
        setColor(color)
        cornerRadius = dp(radiusDp).toFloat()
        setStroke(dp(1), stroke)
    }

    private fun weightedTile(left: Int = 0) = LinearLayout.LayoutParams(0, dp(66), 1f).apply {
        if (left > 0) leftMargin = dp(left)
        bottomMargin = dp(8)
    }

    private fun marginParams(bottom: Int = 0) =
        LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(bottom) }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun toast(message: String) =
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show()
}
