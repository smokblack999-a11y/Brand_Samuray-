package com.samuraios.app.monitor
import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import java.security.MessageDigest
import java.util.concurrent.Executors

/** Captures only text exposed in notifications for one explicitly selected chat. */
class TelegramNotificationListener : NotificationListenerService() {
    private val supportedPackages = setOf("org.telegram.messenger", "org.thunderdog.challegram")
    private val ioExecutor = Executors.newSingleThreadExecutor()
    override fun onNotificationPosted(sbn: StatusBarNotification) {
        if (sbn.packageName !in supportedPackages || !MonitorConfig.isEnabled(this)) return
        val selectedTitle = MonitorConfig.selectedChatTitle(this) ?: return
        val extras = sbn.notification.extras ?: return
        if (extras.getBoolean(Notification.EXTRA_IS_GROUP_CONVERSATION, false)) return
        val conversationTitle = extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE)?.toString()?.trim()
        val notificationTitle = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim()
        val chatTitle = conversationTitle?.takeIf { it.isNotBlank() } ?: notificationTitle?.takeIf { it.isNotBlank() } ?: return
        if (!chatTitle.equals(selectedTitle, ignoreCase = true)) return
        val latest = extras.getParcelableArray(Notification.EXTRA_MESSAGES)?.mapNotNull { it as? Notification.MessagingStyle.Message }?.lastOrNull()
        val text = latest?.text?.toString()?.takeIf { it.isNotBlank() }
            ?: extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()?.takeIf { it.isNotBlank() }
            ?: extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.takeIf { it.isNotBlank() } ?: return
        val sender = latest?.sender?.name?.toString() ?: notificationTitle
        val timestamp = latest?.timestamp ?: sbn.postTime
        val chatKey = MonitorCrypto.encodeChatKey(chatTitle)
        val eventId = MessageDigest.getInstance("SHA-256").digest(listOf(sbn.packageName, chatKey, timestamp.toString(), sender.orEmpty(), text).joinToString("|").toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
        val event = MonitorEvent(eventId, chatKey, chatTitle, sender, text, timestamp, "android_notification")
        ioExecutor.execute {
            runCatching {
                MonitorStore(applicationContext).use { store -> store.insert(event) }
            }
        }
    }
}
