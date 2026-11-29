package com.samurai.whatsapp

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class NotificationArchiveTest {
    private val context: Context
        get() = ApplicationProvider.getApplicationContext()

    @Before
    fun setUp() {
        NotificationArchive.setEnabled(context, true)
        NotificationArchive.setEnabled(context, "com.whatsapp", true)
        NotificationArchive.setEnabled(context, "com.whatsapp.w4b", true)
        NotificationArchive.clear(context)
    }

    @After
    fun tearDown() {
        NotificationArchive.clear(context)
        NotificationArchive.setEnabled(context, true)
        NotificationArchive.setEnabled(context, "com.whatsapp", true)
        NotificationArchive.setEnabled(context, "com.whatsapp.w4b", true)
    }

    @Test
    fun savesEncryptedRecordAndReadsItBack() {
        val secretText = "samurai-private-message-9f3a"
        NotificationArchive.save(
            context = context,
            packageName = "com.whatsapp",
            title = "Test sender",
            body = secretText,
            timestamp = 1_800_000_000_000L
        )

        val records = NotificationArchive.readAll(context)
        assertEquals(1, records.size)
        assertEquals("com.whatsapp", records.single().packageName)
        assertEquals("Test sender", records.single().title)
        assertEquals(secretText, records.single().body)

        val storedValues = context
            .getSharedPreferences("samurai_notification_archive", Context.MODE_PRIVATE)
            .all
            .filterKeys { it.startsWith("entry_") }
            .values
            .mapNotNull { it as? String }

        assertEquals(1, storedValues.size)
        assertFalse("Plaintext must not be stored in preferences", storedValues.single().contains(secretText))
    }

    @Test
    fun clearRetiresOldKeyAndNewArchiveCanBeCreated() {
        NotificationArchive.save(
            context = context,
            packageName = "com.whatsapp",
            title = "Before clear",
            body = "Old encrypted data",
            timestamp = 1_800_000_000_005L
        )
        NotificationArchive.clear(context)
        assertTrue(NotificationArchive.readAll(context).isEmpty())

        NotificationArchive.save(
            context = context,
            packageName = "com.whatsapp",
            title = "After clear",
            body = "New encrypted data",
            timestamp = 1_800_000_000_006L
        )
        assertEquals("New encrypted data", NotificationArchive.readAll(context).single().body)
    }

    @Test
    fun duplicateNotificationUpdateDoesNotCreateAnotherEntry() {
        NotificationArchive.save(
            context = context,
            packageName = "com.whatsapp",
            title = "Chat",
            body = "First snapshot",
            timestamp = 1_800_000_000_010L,
            dedupeKey = "notification-key|message-1"
        )
        NotificationArchive.save(
            context = context,
            packageName = "com.whatsapp",
            title = "Chat",
            body = "Updated snapshot",
            timestamp = 1_800_000_000_010L,
            dedupeKey = "notification-key|message-1"
        )

        val records = NotificationArchive.readAll(context)
        assertEquals(1, records.size)
        assertEquals("Updated snapshot", records.single().body)
    }

    @Test
    fun readsEntriesByActualTimestampRatherThanLexicographicKeyOrder() {
        NotificationArchive.save(context, "com.whatsapp", "T3", "three", 3L)
        NotificationArchive.save(context, "com.whatsapp", "T100", "one hundred", 100L)
        NotificationArchive.save(context, "com.whatsapp", "T20", "twenty", 20L)

        assertEquals(listOf(100L, 20L, 3L), NotificationArchive.readAll(context).map { it.timestamp })
    }

    @Test
    fun evictsOldestTimestampWhenArchiveReachesItsLimit() {
        repeat(200) { index ->
            val timestamp = index + 2L
            NotificationArchive.save(context, "com.whatsapp", "Sender", "Message", timestamp)
        }
        NotificationArchive.save(context, "com.whatsapp", "Newest", "Message", 202L)

        val timestamps = NotificationArchive.readAll(context).map { it.timestamp }
        assertEquals(200, timestamps.size)
        assertFalse("Oldest timestamp should be evicted", timestamps.contains(2L))
        assertTrue("Next-oldest timestamp should remain", timestamps.contains(3L))
    }

    @Test
    fun dedupeIdentityIsStableWhenMessageTextChanges() {
        val key = NotificationArchive.dedupeKey("notification-key", 1_800_000_000_020L)
        NotificationArchive.save(context, "com.whatsapp", "Chat", "First text", 1_800_000_000_020L, key)
        NotificationArchive.save(context, "com.whatsapp", "Chat", "Updated text", 1_800_000_000_020L, key)

        val records = NotificationArchive.readAll(context)
        assertEquals(1, records.size)
        assertEquals("Updated text", records.single().body)
    }

    @Test
    fun pausePreventsNewArchiveEntries() {
        NotificationArchive.setEnabled(context, "com.whatsapp", false)
        NotificationArchive.save(
            context = context,
            packageName = "com.whatsapp",
            title = "Paused",
            body = "This must not be stored",
            timestamp = 1_800_000_000_001L
        )

        assertTrue(NotificationArchive.readAll(context).isEmpty())
    }

    @Test
    fun whatsappAndBusinessArchiveSwitchesAreIndependent() {
        NotificationArchive.setEnabled(context, "com.whatsapp", false)
        assertFalse(NotificationArchive.isEnabled(context, "com.whatsapp"))
        assertTrue(NotificationArchive.isEnabled(context, "com.whatsapp.w4b"))

        NotificationArchive.save(context, "com.whatsapp", "Personal", "must not save", 10L)
        NotificationArchive.save(context, "com.whatsapp.w4b", "Business", "must save", 11L)

        val records = NotificationArchive.readAll(context)
        assertEquals(1, records.size)
        assertEquals("com.whatsapp.w4b", records.single().packageName)
        assertEquals("must save", records.single().body)

        NotificationArchive.setEnabled(context, "com.whatsapp", true)
        NotificationArchive.setEnabled(context, "com.whatsapp.w4b", false)
        assertTrue(NotificationArchive.isEnabled(context, "com.whatsapp"))
        assertFalse(NotificationArchive.isEnabled(context, "com.whatsapp.w4b"))
    }

    @Test
    fun manifestKeepsListenerPrivateAndAppOffline() {
        val service = context.packageManager.getServiceInfo(
            ComponentName(context, WhatsAppNotificationListener::class.java),
            0
        )
        assertFalse(service.exported)
        assertEquals("android.permission.BIND_NOTIFICATION_LISTENER_SERVICE", service.permission)

        @Suppress("DEPRECATION")
        val packageInfo = context.packageManager.getPackageInfo(
            context.packageName,
            PackageManager.GET_PERMISSIONS
        )
        val permissions = packageInfo.requestedPermissions.orEmpty()
        assertFalse("Companion must not request INTERNET", permissions.contains("android.permission.INTERNET"))
        assertFalse(
            "Archive must not be included in Android backup",
            (context.applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_ALLOW_BACKUP) != 0
        )
    }

    @Test
    fun archiveIsBoundedToTwoHundredEntries() {
        repeat(205) { index ->
            NotificationArchive.save(
                context = context,
                packageName = "com.whatsapp",
                title = "Sender $index",
                body = "Message $index",
                timestamp = 1_800_000_000_000L + index
            )
        }

        assertEquals(200, NotificationArchive.readAll(context).size)
    }
}
