package com.samurai.whatsapp

import android.content.Context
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
class ContactTimelineTest {
    private val context: Context
        get() = ApplicationProvider.getApplicationContext()

    @Before
    fun setUp() = ContactTimeline.clear(context)

    @After
    fun tearDown() = ContactTimeline.clear(context)

    @Test
    fun savesAndReturnsContactEntry() {
        val event = ContactTimeline.add(context, "Alice", "MESSAGE", "Discussed project", 1_800_000_000_000L)
        val saved = ContactTimeline.list(context).single()
        assertEquals(event.id, saved.id)
        assertEquals("Alice", saved.contactLabel)
        assertEquals("MESSAGE", saved.eventType)
        assertEquals("Discussed project", saved.note)
    }

    @Test
    fun sortsEntriesByOccurredAtDescending() {
        ContactTimeline.add(context, "A", "NOTE", "older", 100L)
        ContactTimeline.add(context, "B", "NOTE", "newer", 200L)
        assertEquals("newer", ContactTimeline.list(context).first().note)
    }

    @Test
    fun rejectsBlankAndUnknownTypes() {
        assertTrue(runCatching { ContactTimeline.add(context, " ", "NOTE", "x", 100L) }.isFailure)
        assertTrue(runCatching { ContactTimeline.add(context, "A", "READ_RECEIPT", "x", 100L) }.isFailure)
        assertTrue(runCatching { ContactTimeline.add(context, "A", "NOTE", " ", 100L) }.isFailure)
        assertTrue(ContactTimeline.list(context).isEmpty())
    }

    @Test
    fun storedPayloadDoesNotExposeContactOrNote() {
        ContactTimeline.add(context, "Private Contact 481", "NOTE", "Sensitive detail 731", 100L)
        val payload = ContactTimeline.encryptedValuesForTest(context).single()
        assertFalse(payload.contains("Private Contact 481"))
        assertFalse(payload.contains("Sensitive detail 731"))
    }

    @Test
    fun deletingEntryRemovesIt() {
        val event = ContactTimeline.add(context, "A", "CALL", "Call notes", 100L)
        assertTrue(ContactTimeline.delete(context, event.id))
        assertTrue(ContactTimeline.list(context).isEmpty())
    }

    @Test
    fun clearRemovesAllEntries() {
        ContactTimeline.add(context, "A", "NOTE", "first", 100L)
        ContactTimeline.add(context, "B", "NOTE", "second", 200L)
        ContactTimeline.clear(context)
        assertTrue(ContactTimeline.list(context).isEmpty())
    }
}
