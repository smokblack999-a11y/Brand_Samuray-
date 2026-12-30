package com.samurai.launcher

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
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
    private val black = Color.rgb(7, 8, 10)
    private val surface = Color.rgb(18, 19, 23)
    private val surfaceRaised = Color.rgb(27, 28, 33)
    private val crimson = Color.rgb(220, 28, 48)
    private val crimsonDark = Color.rgb(92, 13, 25)
    private val white = Color.rgb(244, 242, 241)
    private val muted = Color.rgb(153, 151, 154)
    private val prefs by lazy { getSharedPreferences("samurai_x10_launcher", MODE_PRIVATE) }

    private lateinit var clockView: TextView
    private lateinit var dateView: TextView
    private lateinit var search: EditText
    private lateinit var favoritesList: LinearLayout
    private lateinit var appList: LinearLayout
    private lateinit var countView: TextView
    private lateinit var modeStatusView: TextView
    private lateinit var modeList: LinearLayout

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
                clockView.text = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date())
                dateView.text = SimpleDateFormat("EEEE  /  dd.MM.yyyy", Locale.getDefault())
                    .format(Date()).uppercase(Locale.getDefault())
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
        if (::appList.isInitialized) refreshApps()
    }

    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        // A HOME launcher should remain on the home screen instead of finishing.
        if (::search.isInitialized) search.clearFocus()
    }

    override fun onDestroy() {
        handler.removeCallbacks(clockTick)
        super.onDestroy()
    }

    private fun buildHome() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(black)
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

        content.addView(label("YOUR DEVICE. YOUR RULES.", 11f, crimson, true).apply {
            letterSpacing = 0.15f
            setPadding(0, dp(5), 0, dp(18))
        })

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

        content.addView(sectionTitle("MISSION PROFILES"))
        modeStatusView = label("PROFILE REGISTRY / LOCAL SELECTION", 10f, muted, true).apply {
            letterSpacing = 0.06f
        }
        content.addView(modeStatusView, marginParams(bottom = 7))
        modeList = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        content.addView(modeList, marginParams(bottom = 10))
        renderModeProfiles()

        content.addView(sectionTitle("COMMAND DECK"))
        val deckTop = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        deckTop.addView(commandTile("TELEGRAM", "OPEN MESSENGER") {
            launchPackage("org.telegram.messenger")
        }, weightedTile())
        deckTop.addView(commandTile("CAMERA + GPS", "SAMURAI CAMERA / GALLERY") {
            launchPackage("com.samuraios.app")
        }, weightedTile(left = 8))
        content.addView(deckTop)
        val deckBottom = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        deckBottom.addView(commandTile("SAMURAI OS", "CORE APP") {
            launchPackage("com.samuraios.app")
        }, weightedTile())
        deckBottom.addView(commandTile("SYSTEM", "ANDROID SETTINGS") {
            runCatching { startActivity(Intent(Settings.ACTION_SETTINGS)) }
                .onFailure { toast("System Settings unavailable") }
        }, weightedTile(left = 8))
        content.addView(deckBottom)

        content.addView(sectionTitle("FAVORITES").apply { setPadding(0, dp(20), 0, dp(8)) })
        content.addView(label("Tap to launch  /  Hold to pin or unpin", 10f, muted, false))
        favoritesList = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = panel(surface, Color.rgb(45, 45, 51), 12)
            setPadding(dp(8), dp(8), dp(8), dp(8))
        }
        content.addView(favoritesList, marginParams(bottom = 18))

        val drawerHeader = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        drawerHeader.addView(sectionTitle("APP ARSENAL"), LinearLayout.LayoutParams(0, -2, 1f))
        countView = label("0 APPS", 10f, crimson, true)
        drawerHeader.addView(countView)
        content.addView(drawerHeader)

        search = EditText(this).apply {
            hint = "SEARCH INSTALLED APPS"
            setSingleLine(true)
            textSize = 13f
            letterSpacing = 0.05f
            setTextColor(white)
            setHintTextColor(muted)
            setPadding(dp(14), dp(10), dp(14), dp(10))
            background = panel(surfaceRaised, Color.rgb(65, 42, 48), 10)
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
        content.addView(label("LAUNCHER OFFLINE  •  NO NETWORK  •  NO TELEMETRY", 9f, muted, true).apply {
            gravity = Gravity.CENTER
            letterSpacing = 0.06f
        })

        root.addView(scroll, LinearLayout.LayoutParams(-1, 0, 1f))
        setContentView(root)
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
            favoritesList.addView(label("NO FAVORITES PINNED", 11f, muted, false).apply {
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
        countView.text = "${filtered.size} / ${launchables.size} APPS"
        if (filtered.isEmpty()) {
            appList.addView(label(
                if (launchables.isEmpty()) "NO LAUNCHABLE APPS FOUND" else "NO MATCHING APPS",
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
            background = panel(surface, Color.rgb(39, 39, 45), 10)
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
        row.addView(label(if (favorite) "PINNED" else "OPEN  ›", 9f, crimson, true))
        return row.apply {
            layoutParams = LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(6) }
        }
    }

    private fun commandTile(title: String, subtitle: String, action: () -> Unit): View {
        val tile = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            background = panel(surfaceRaised, crimsonDark, 11)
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

    /**
     * Profile selection is local launcher state only. It does not start an agent,
     * call SAMURAI Core, or grant execution permissions.
     */
    private fun renderModeProfiles() {
        if (!::modeList.isInitialized || !::modeStatusView.isInitialized) return
        modeList.removeAllViews()
        val errors = ModeRegistry.validate()
        if (errors.isNotEmpty()) {
            modeStatusView.text = "PROFILE REGISTRY INVALID / DISABLED"
            modeList.addView(label(errors.joinToString(", "), 10f, crimson, true))
            return
        }

        val storedId = prefs.getString("selected_mode_profile_id", ModeRegistry.DEFAULT_PROFILE_ID)
        val storedVersion = prefs.getString("selected_mode_profile_version", null)
        val selected = ModeRegistry.get(storedId.orEmpty()) ?: ModeRegistry.get(ModeRegistry.DEFAULT_PROFILE_ID)!!
        if (storedId != selected.id || storedVersion != selected.version) {
            prefs.edit().putString("selected_mode_profile_id", selected.id)
                .putString("selected_mode_profile_version", selected.version).apply()
        }
        modeStatusView.text = "SELECTED: ${selected.id} / ${selected.name.uppercase(Locale.ROOT)}  •  LOCAL ONLY"

        ModeRegistry.profiles.forEach { profile ->
            val isSelected = profile.id == selected.id
            val item = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                background = panel(
                    if (isSelected) crimsonDark else surface,
                    if (isSelected) crimson else Color.rgb(45, 45, 51),
                    10
                )
                setPadding(dp(12), dp(9), dp(12), dp(9))
                isClickable = true
                isFocusable = true
                contentDescription = "${profile.id}, ${profile.name}, ${if (isSelected) "selected" else "select profile"}"
                setOnClickListener {
                    prefs.edit()
                        .putString("selected_mode_profile_id", profile.id)
                        .putString("selected_mode_profile_version", profile.version)
                        .apply()
                    renderModeProfiles()
                    toast("Profile saved locally. Core execution is not connected.")
                }
            }
            item.addView(label(
                "${profile.id}  /  ${profile.name.uppercase(Locale.ROOT)}  /  ${profile.riskLevel.uppercase(Locale.ROOT)}",
                11f, if (isSelected) white else crimson, true
            ))
            item.addView(label(profile.purpose, 9f, muted, false))
            modeList.addView(item, LinearLayout.LayoutParams(-1, -2).apply {
                bottomMargin = dp(6)
            })
        }
    }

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
