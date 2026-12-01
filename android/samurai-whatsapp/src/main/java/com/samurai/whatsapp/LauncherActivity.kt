package com.samurai.whatsapp

import android.app.Activity
import android.content.Intent
import android.graphics.Typeface
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast

/**
 * SAMURAI WhatsApp Launcher.
 *
 * A companion command surface only: it launches the official WhatsApp apps
 * through Android intents and never reads or modifies their private data.
 */
class LauncherActivity : Activity() {
    private val background = 0xFF080B10.toInt()
    private val panel = 0xFF121923.toInt()
    private val accent = 0xFF00D6A0.toInt()
    private val primaryTextColor = 0xFFEAF1F7.toInt()
    private val muted = 0xFF9AA8B7.toInt()
    private lateinit var personalStatus: TextView
    private lateinit var businessStatus: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        render()
    }

    override fun onResume() {
        super.onResume()
        if (::personalStatus.isInitialized) refreshInstallState()
    }

    private fun render() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(background)
            setPadding(dp(18), dp(20), dp(18), dp(24))
        }
        val scroll = ScrollView(this).apply {
            isFillViewport = true
            addView(root)
        }

        root.addView(label("SAMURAI  /  BUSINESS COMMAND", accent, 11f, true))
        root.addView(label("WHATSAPP\nCOMMAND", primaryTextColor, 34f, true).apply {
            setPadding(0, dp(18), 0, dp(8))
        })
        root.addView(label(
            "Одна панель для быстрого запуска WhatsApp и WhatsApp Business. " +
                "Чаты и аккаунты остаются под контролем официальных приложений.",
            muted, 14f, false
        ).apply { setPadding(0, 0, 0, dp(22)) })

        root.addView(sectionTitle("CHANNELS"))
        personalStatus = channelCard(
            root,
            "WHATSAPP",
            "Личный аккаунт · официальный клиент",
            "com.whatsapp"
        )
        businessStatus = channelCard(
            root,
            "WHATSAPP BUSINESS",
            "Рабочий аккаунт · официальный клиент",
            "com.whatsapp.w4b"
        )

        root.addView(sectionTitle("QUICK ACTION"))
        val quickPanel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), dp(14), dp(14), dp(14))
            setBackgroundColor(panel)
        }
        quickPanel.addView(label("ОТКРЫТЬ ЧАТ ПО НОМЕРУ", accent, 10f, true))
        val phone = EditText(this).apply {
            hint = "Номер с кодом страны, например 77001234567"
            setHintTextColor(muted)
            setTextColor(text)
            textSize = 14f
            singleLine = true
            inputType = android.text.InputType.TYPE_CLASS_PHONE
            setPadding(dp(10), dp(12), dp(10), dp(12))
            backgroundTintList = android.content.res.ColorStateList.valueOf(0xFF405064.toInt())
        }
        quickPanel.addView(phone, matchWrap())
        quickPanel.addView(actionButton("ОТКРЫТЬ WHATSAPP CHAT") {
            val digits = phone.text.toString().filter { it.isDigit() }
            if (digits.length !in 8..15) {
                phone.error = "Укажи номер в международном формате"
            } else {
                openChat(digits)
            }
        }.apply { setPadding(0, dp(10), 0, 0) })
        root.addView(quickPanel, matchWrap().apply { bottomMargin = dp(14) })

        root.addView(sectionTitle("SAMURAI TOOLS"))
        root.addView(actionButton("ОТКРЫТЬ CONTROL CENTER") {
            startActivity(Intent(this, MainActivity::class.java))
        })
        root.addView(label(
            "Доступны локальные инструменты компаньона: защищённый архив уведомлений " +
                "(только видимый Android-текст), импорт экспорта чатов, Media Vault и Timeline. " +
                "Данные WhatsApp напрямую не читаются.",
            muted, 12f, false
        ).apply { setPadding(0, dp(8), 0, dp(18)) })

        root.addView(sectionTitle("PRIVACY / STATUS"))
        root.addView(label(
            "LOCAL COMPANION  •  NO ACCOUNT LOGIN  •  NO CLOUD SYNC",
            accent, 10f, true
        ))
        root.addView(label(
            "Состояние показывает только наличие приложения на устройстве. " +
                "Онлайн-статус, непрочитанные сообщения и доставку SAMURAI не угадывает.",
            muted, 11f, false
        ).apply { setPadding(0, dp(8), 0, 0) })

        setContentView(scroll)
        refreshInstallState()
    }

    private fun channelCard(
        root: LinearLayout,
        title: String,
        subtitle: String,
        packageName: String
    ): TextView {
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), dp(14), dp(14), dp(14))
            setBackgroundColor(panel)
        }
        card.addView(label(title, primaryTextColor, 17f, true))
        card.addView(label(subtitle, muted, 11f, false).apply {
            setPadding(0, dp(4), 0, dp(8))
        })
        val status = label("CHECKING…", muted, 10f, true)
        card.addView(status)
        card.addView(actionButton("ЗАПУСТИТЬ") { launchPackage(packageName) })
        root.addView(card, matchWrap().apply { bottomMargin = dp(10) })
        return status
    }

    private fun refreshInstallState() {
        personalStatus.text = installState("com.whatsapp")
        businessStatus.text = installState("com.whatsapp.w4b")
        personalStatus.setTextColor(if (isInstalled("com.whatsapp")) accent else muted)
        businessStatus.setTextColor(if (isInstalled("com.whatsapp.w4b")) accent else muted)
    }

    private fun installState(packageName: String): String =
        if (isInstalled(packageName)) "INSTALLED ON THIS DEVICE" else "NOT INSTALLED"

    private fun isInstalled(packageName: String): Boolean =
        runCatching { packageManager.getPackageInfo(packageName, 0) }.isSuccess

    private fun launchPackage(packageName: String) {
        val intent = packageManager.getLaunchIntentForPackage(packageName)
        if (intent == null) {
            Toast.makeText(this, "Приложение не установлено", Toast.LENGTH_LONG).show()
        } else {
            runCatching { startActivity(intent) }.onFailure {
                Toast.makeText(this, "Не удалось открыть приложение", Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun openChat(internationalNumber: String) {
        val uri = Uri.parse("https://wa.me/$internationalNumber")
        val intent = Intent(Intent.ACTION_VIEW, uri).apply {
            addCategory(Intent.CATEGORY_BROWSABLE)
        }
        runCatching { startActivity(intent) }.onFailure {
            Toast.makeText(this, "Не удалось открыть ссылку чата", Toast.LENGTH_LONG).show()
        }
    }

    private fun sectionTitle(value: String) =
        label(value, accent, 10f, true).apply {
            setPadding(0, dp(10), 0, dp(10))
        }

    private fun label(value: String, color: Int, size: Float, bold: Boolean) =
        TextView(this).apply {
            text = value
            setTextColor(color)
            textSize = size
            if (bold) typeface = Typeface.create("sans-serif", Typeface.BOLD)
            gravity = Gravity.START
        }

    private fun actionButton(title: String, action: () -> Unit) =
        Button(this).apply {
            text = title
            isAllCaps = false
            textSize = 12f
            setTextColor(primaryTextColor)
            backgroundTintList = android.content.res.ColorStateList.valueOf(0xFF263746.toInt())
            setOnClickListener { action() }
        }

    private fun matchWrap() = LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT
    )

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
}
