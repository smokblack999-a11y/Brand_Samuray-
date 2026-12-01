package com.samurai.whatsapp

import android.app.Activity
import android.content.Intent
import android.content.IntentFilter
import android.content.BroadcastReceiver
import android.content.Context
import android.graphics.Typeface
import android.net.Uri
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.BatteryManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import android.content.pm.ResolveInfo
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * SAMURAI X10THINK Tactical Launcher.
 *
 * A local command dashboard for the SAMURAI companion. It only launches
 * installed applications and existing SAMURAI control surfaces. It does not
 * claim access to private WhatsApp data or fabricate remote service health.
 */
class LauncherActivity : Activity() {
    private val bg = 0xFF08090D.toInt()
    private val panel = 0xFF151A22.toInt()
    private val panelRaised = 0xFF1D2530.toInt()
    private val red = 0xFFEF3340.toInt()
    private val steel = 0xFF8793A2.toInt()
    private val white = 0xFFF1F3F5.toInt()
    private val green = 0xFF43D19E.toInt()
    private lateinit var clockView: TextView
    private lateinit var batteryView: TextView
    private lateinit var channelView: TextView
    private lateinit var appList: LinearLayout
    private var batteryReceiverRegistered = false
    private val favoritesPrefs by lazy { getSharedPreferences("samurai_launcher_favorites_v1", MODE_PRIVATE) }
    private lateinit var appSearch: EditText
    private var cachedApps: List<ResolveInfo> = emptyList()
    private val handler = Handler(Looper.getMainLooper())
    private val clockTick = object : Runnable {
        override fun run() {
            if (::clockView.isInitialized) {
                clockView.text = SimpleDateFormat("HH:mm:ss", Locale.getDefault()).format(Date())
            }
            handler.postDelayed(this, 1000L)
        }
    }
    private val batteryReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            updateBattery(intent)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = bg
        window.navigationBarColor = bg
        render()
    }

    override fun onResume() {
        super.onResume()
        handler.removeCallbacks(clockTick)
        handler.post(clockTick)
        runCatching {
            val filter = IntentFilter(Intent.ACTION_BATTERY_CHANGED)
            if (Build.VERSION.SDK_INT >= 33) registerReceiver(batteryReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
            else registerReceiver(batteryReceiver, filter)
            batteryReceiverRegistered = true
        }
        refreshNetworkStatus()
        refreshChannels()
        refreshApps()
    }

    override fun onPause() {
        handler.removeCallbacks(clockTick)
        if (batteryReceiverRegistered) {
            runCatching { unregisterReceiver(batteryReceiver) }
            batteryReceiverRegistered = false
        }
        super.onPause()
    }

    private fun render() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(12), dp(16), dp(24))
            setBackgroundColor(bg)
        }
        val scroll = ScrollView(this).apply {
            isFillViewport = true
            addView(root)
        }

        val top = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        top.addView(label("SAMURAI", red, 17f, true), LinearLayout.LayoutParams(0, -2, 1f))
        top.addView(label("X10THINK  /  FIELD CONSOLE", steel, 9f, true))
        root.addView(top)

        val hero = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(16), dp(16), dp(16))
            setBackgroundColor(panel)
        }
        hero.addView(label("TACTICAL COMMAND", red, 10f, true))
        clockView = label("--:--:--", white, 40f, true).apply {
            setPadding(0, dp(4), 0, 0)
        }
        hero.addView(clockView)
        hero.addView(label(
            SimpleDateFormat("EEEE, dd MMMM yyyy", Locale.getDefault()).format(Date()).uppercase(Locale.getDefault()),
            steel, 10f, true
        ))
        val telemetry = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, dp(14), 0, 0)
        }
        batteryView = label("BATTERY  --", white, 11f, true)
        telemetry.addView(batteryView, LinearLayout.LayoutParams(0, -2, 1f))
        telemetry.addView(label("ANDROID ${Build.VERSION.RELEASE}", green, 10f, true))
        hero.addView(telemetry)
        hero.addView(label("NETWORK  /  CHECKING…", steel, 10f, true).apply {
            tag = "SAMURAI_NETWORK_STATUS"
            setPadding(0, dp(7), 0, 0)
        })
        root.addView(hero, matchWrap().apply { bottomMargin = dp(12) })

        root.addView(section("01  /  COMMUNICATIONS"))
        val channels = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        channels.addView(channelCard("WHATSAPP", "PERSONAL CHANNEL", "com.whatsapp"))
        channels.addView(channelCard("WHATSAPP BUSINESS", "BUSINESS CHANNEL", "com.whatsapp.w4b"))
        channelView = label("Checking installed channels…", steel, 10f, false)
        channels.addView(channelView)
        root.addView(channels, matchWrap().apply { bottomMargin = dp(8) })

        root.addView(section("02  /  QUICK OPERATIONS"))
        val quick = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val quickRowOne = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        quickRowOne.addView(tile("CONTROL CENTER", "Archive · Vault · Timeline · Security") {
            openCompanionControl()
        }, weighted())
        quickRowOne.addView(tile("OPEN CHAT", "International phone number") {
            showQuickChatDialog()
        }, weighted())
        quick.addView(quickRowOne)
        val quickRowTwo = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        quickRowTwo.addView(tile("IMPORT CHAT", "Your own WhatsApp export") {
            openCompanionControl()
            Toast.makeText(this, "В Control Center выбери «ИМПОРТИРОВАТЬ ЭКСПОРТ ЧАТА».", Toast.LENGTH_LONG).show()
        }, weighted())
        quickRowTwo.addView(tile("MEDIA VAULT", "Encrypted local storage") {
            openCompanionControl()
            Toast.makeText(this, "Media Vault находится в Control Center.", Toast.LENGTH_SHORT).show()
        }, weighted())
        quick.addView(quickRowTwo)
        root.addView(quick)

        root.addView(section("03  /  SAMURAI SYSTEMS"))
        root.addView(moduleCard(
            "GHOST SHIELD",
            "App Lock · Screenshot Protection · WhatsApp network block",
            "CODE EXISTS  /  CONTROL CENTER",
            green
        ) { openCompanionControl() })
        root.addView(moduleCard(
            "WHATSAPP HYBRID",
            "Notification Archive · Anti-Delete limits · Status Saver · Message Timeline · Contact Timeline",
            "CODE EXISTS  /  CONTROL CENTER",
            green
        ) { openCompanionControl() })
        root.addView(moduleCard(
            "AI CORE",
            "Samurai AI · Dual AI · Kill Critic · X10THINK",
            "SEPARATE CORE INTEGRATION",
            red,
            actionLabel = "AI CORE NOT CONNECTED"
        ) { Toast.makeText(this, "AI Core не подключён к этому Android APK.", Toast.LENGTH_LONG).show() })
        root.addView(moduleCard(
            "NEXUS",
            "GitHub · PR · CI · jobs · logs · recovery pipeline",
            "NOT CONNECTED TO THIS ANDROID BUILD",
            red,
            actionLabel = "NEXUS / REVENUE NOT CONNECTED"
        ) { Toast.makeText(this, "Этот модуль не подключён к Android APK.", Toast.LENGTH_LONG).show() })
        root.addView(moduleCard(
            "REVENUE CENTER",
            "Lead Recovery · CRM · appointments · payments · recovered revenue",
            "NOT CONNECTED TO THIS ANDROID BUILD",
            red,
            actionLabel = "REVENUE CENTER NOT CONNECTED"
        ) { Toast.makeText(this, "Revenue Center не подключён к этому Android APK.", Toast.LENGTH_LONG).show() })
        root.addView(moduleCard(
            "TELEGRAM BUSINESS",
            "Telegram dialogs and messaging in the separate SAMURAI OS app",
            "SEPARATE APP  /  DEVICE CHECK",
            steel,
            actionLabel = "OPEN SAMURAI OS APP"
        ) { launchSamuraiOS() })

        root.addView(section("04  /  APP MATRIX"))
        appSearch = EditText(this).apply {
            hint = "Search installed apps…"
            setHintTextColor(steel)
            setTextColor(white)
            textSize = 14f
            setSingleLine(true)
            imeOptions = EditorInfo.IME_ACTION_SEARCH
            setPadding(dp(12), dp(10), dp(12), dp(10))
            backgroundTintList = android.content.res.ColorStateList.valueOf(0xFF46515E.toInt())
            addTextChangedListener(SimpleTextWatcher { renderAppList(it) })
        }
        root.addView(appSearch, matchWrap())
        appList = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, dp(8), 0, 0)
        }
        root.addView(appList)

        root.addView(section("05  /  HONEST STATUS"))
        root.addView(label(
            "Launcher controls only what Android and installed SAMURAI modules expose. " +
                "No WhatsApp private database access, hidden read receipts, One Tick, " +
                "online tracking or automatic message sending.",
            steel, 11f, false
        ).apply { setPadding(dp(2), 0, dp(2), dp(8)) })
        root.addView(actionButton("OPEN FULL CONTROL CENTER") { openCompanionControl() })
        root.addView(actionButton("OPEN SAMURAI OS") { launchSamuraiOS() })

        setContentView(scroll)
        refreshChannels()
        refreshApps()
    }

    private fun channelCard(title: String, subtitle: String, packageName: String): View {
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(12), dp(12), dp(12), dp(12))
            setBackgroundColor(panelRaised)
        }
        val copy = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        copy.addView(label(title, white, 14f, true))
        copy.addView(label(subtitle, steel, 9f, true).apply { setPadding(0, dp(3), 0, 0) })
        card.addView(copy, LinearLayout.LayoutParams(0, -2, 1f))
        card.addView(actionButton("LAUNCH") { launchPackage(packageName) })
        val params = matchWrap().apply { bottomMargin = dp(7) }
        card.tag = packageName
        return card.also { (it as ViewGroup).layoutParams = params }
    }

    private fun refreshChannels() {
        if (!::channelView.isInitialized) return
        val personal = isInstalled("com.whatsapp")
        val business = isInstalled("com.whatsapp.w4b")
        val samurai = isInstalled("com.samuraios.app")
        val vpn = WhatsAppKillSwitchService.isEnabled(this)
        channelView.text = "WA: ${state(personal)}   /   WA BUSINESS: ${state(business)}   /   SAMURAI OS: ${state(samurai)}   /   VPN BLOCK: ${if (vpn) "ACTIVE" else "OFF"}"
        channelView.setTextColor(if (vpn) red else steel)
    }

    private fun refreshApps() {
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        cachedApps = packageManager.queryIntentActivities(intent, 0)
            .filter { it.activityInfo.packageName != packageName }
            .distinctBy { it.activityInfo.packageName }
            .sortedBy { it.loadLabel(packageManager).toString().lowercase(Locale.getDefault()) }
        if (::appSearch.isInitialized) renderAppList(appSearch.text.toString())
    }

    private fun renderAppList(query: String) {
        if (!::appList.isInitialized) return
        appList.removeAllViews()
        val favorites = favoritesPrefs.getStringSet("packages", mutableSetOf<String>()).orEmpty()
        val filtered = cachedApps.filter {
            it.loadLabel(packageManager).toString().contains(query.trim(), ignoreCase = true)
        }.sortedWith(compareByDescending<ResolveInfo> { favorites.contains(it.activityInfo.packageName) }
            .thenBy { it.loadLabel(packageManager).toString().lowercase(Locale.getDefault()) })
            .take(60)
        if (filtered.isEmpty()) {
            appList.addView(label("No matching launchable apps.", steel, 12f, false))
            return
        }
        filtered.forEach { info ->
            val appName = info.loadLabel(packageManager).toString()
            val pkg = info.activityInfo.packageName
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(10), dp(8), dp(10), dp(8))
                setBackgroundColor(panel)
            }
            row.addView(label(appName, white, 13f, true), LinearLayout.LayoutParams(0, -2, 1f))
            val favorite = favorites.contains(pkg)
            row.addView(label(pkg, steel, 9f, false).apply { setPadding(0, 0, dp(6), 0) })
            val pin = Button(this).apply {
                text = if (favorite) "★" else "☆"
                textSize = 15f
                isAllCaps = false
                minWidth = dp(36)
                setPadding(dp(2), 0, dp(2), 0)
                setTextColor(if (favorite) red else steel)
                backgroundTintList = android.content.res.ColorStateList.valueOf(panel)
                setOnClickListener {
                    val updated = favoritesPrefs.getStringSet("packages", emptySet()).orEmpty().toMutableSet()
                    if (updated.contains(pkg)) updated.remove(pkg) else updated.add(pkg)
                    favoritesPrefs.edit().putStringSet("packages", updated).apply()
                    renderAppList(appSearch.text.toString())
                }
            }
            row.addView(pin)
            row.setOnClickListener { launchPackage(pkg) }
            appList.addView(row, matchWrap().apply { bottomMargin = dp(4) })
        }
    }

    private fun updateBattery(intent: Intent?) {
        if (!::batteryView.isInitialized || intent == null) return
        val level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
        val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, -1)
        val percent = if (level >= 0 && scale > 0) (level * 100 / scale) else -1
        val status = intent.getIntExtra(BatteryManager.EXTRA_STATUS, -1)
        val charging = status == BatteryManager.BATTERY_STATUS_CHARGING ||
            status == BatteryManager.BATTERY_STATUS_FULL
        batteryView.text = if (percent >= 0) "BATTERY  $percent% ${if (charging) "⚡" else ""}" else "BATTERY  N/A"
    }

    private fun showQuickChatDialog() {
        val input = EditText(this).apply {
            hint = "77001234567"
            inputType = android.text.InputType.TYPE_CLASS_PHONE
            setTextColor(white)
            setHintTextColor(steel)
        }
        android.app.AlertDialog.Builder(this)
            .setTitle("OPEN WHATSAPP CHAT")
            .setMessage("Введи номер в международном формате без пробелов.")
            .setView(input)
            .setNegativeButton("CANCEL", null)
            .setPositiveButton("OPEN") { _, _ ->
                val digits = input.text.toString().filter { it.isDigit() }
                if (digits.length !in 8..15) {
                    Toast.makeText(this, "Проверь международный номер.", Toast.LENGTH_LONG).show()
                } else {
                    runCatching {
                        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/$digits")))
                    }.onFailure {
                        Toast.makeText(this, "Не удалось открыть чат.", Toast.LENGTH_LONG).show()
                    }
                }
            }.show()
    }

    private fun openCompanionControl() {
        startActivity(Intent(this, MainActivity::class.java))
    }

    private fun launchSamuraiOS() = launchPackage("com.samuraios.app")

    private fun launchPackage(packageName: String) {
        val intent = packageManager.getLaunchIntentForPackage(packageName)
        if (intent == null) {
            Toast.makeText(this, "Приложение не установлено или не имеет точки запуска.", Toast.LENGTH_LONG).show()
            return
        }
        runCatching { startActivity(intent) }.onFailure {
            Toast.makeText(this, "Android не смог открыть приложение.", Toast.LENGTH_LONG).show()
        }
    }

    private fun isInstalled(packageName: String): Boolean =
        runCatching { packageManager.getPackageInfo(packageName, 0) }.isSuccess

    private fun state(installed: Boolean) = if (installed) "INSTALLED" else "NOT INSTALLED"

    private fun moduleCard(
        title: String,
        description: String,
        status: String,
        statusColor: Int,
        actionLabel: String = "OPEN MODULE / CONTROL SURFACE",
        action: () -> Unit
    ): View {
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(12), dp(12), dp(12), dp(12))
            setBackgroundColor(panel)
        }
        val header = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        header.addView(label(title, white, 14f, true), LinearLayout.LayoutParams(0, -2, 1f))
        header.addView(label(status, statusColor, 9f, true))
        card.addView(header)
        card.addView(label(description, steel, 11f, false).apply { setPadding(0, dp(6), 0, dp(8)) })
        card.addView(actionButton(actionLabel, action))
        return card.also { (it as ViewGroup).layoutParams = matchWrap().apply { bottomMargin = dp(7) } }
    }

    private fun tile(title: String, detail: String, action: () -> Unit): View {
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(10), dp(12), dp(10), dp(12))
            setBackgroundColor(panelRaised)
            isClickable = true
            isFocusable = true
            setOnClickListener { action() }
        }
        card.addView(label(title, red, 11f, true))
        card.addView(label(detail, steel, 10f, false).apply { setPadding(0, dp(5), 0, 0) })
        return card
    }

    private fun weighted() = LinearLayout.LayoutParams(0, dp(94), 1f).apply {
        marginEnd = dp(5)
        bottomMargin = dp(5)
    }

    private fun refreshNetworkStatus() {
        val view = findViewById<ViewGroup>(android.R.id.content)
        val label = findNetworkLabel(view)
        val manager = getSystemService(CONNECTIVITY_SERVICE) as ConnectivityManager
        val network = manager.activeNetwork
        val caps = network?.let { manager.getNetworkCapabilities(it) }
        val connected = caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true &&
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
        label?.text = if (connected) "NETWORK  /  INTERNET VALIDATED" else "NETWORK  /  OFFLINE OR NOT VALIDATED"
        label?.setTextColor(if (connected) green else red)
    }

    private fun findNetworkLabel(group: ViewGroup?): TextView? {
        if (group == null) return null
        for (index in 0 until group.childCount) {
            val child = group.getChildAt(index)
            if (child is TextView && child.tag == "SAMURAI_NETWORK_STATUS") return child
            if (child is ViewGroup) findNetworkLabel(child)?.let { return it }
        }
        return null
    }

    private fun section(value: String) =
        label(value, red, 10f, true).apply { setPadding(0, dp(16), 0, dp(8)) }

    private fun label(value: String, color: Int, size: Float, bold: Boolean) =
        TextView(this).apply {
            text = value
            setTextColor(color)
            textSize = size
            if (bold) typeface = Typeface.create("sans-serif", Typeface.BOLD)
            gravity = Gravity.START or Gravity.CENTER_VERTICAL
        }

    private fun actionButton(title: String, action: () -> Unit) =
        Button(this).apply {
            text = title
            isAllCaps = false
            textSize = 10f
            setTextColor(white)
            backgroundTintList = android.content.res.ColorStateList.valueOf(0xFF303A47.toInt())
            setOnClickListener { action() }
        }

    private fun matchWrap() = LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT
    )

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private class SimpleTextWatcher(private val changed: (String) -> Unit) :
        android.text.TextWatcher {
        override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
        override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
            changed(s?.toString().orEmpty())
        }
        override fun afterTextChanged(s: android.text.Editable?) = Unit
    }
}
