package com.samurai.whatsapp

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.security.KeyStore
import java.security.MessageDigest
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Private, user-entered contact history.
 * No contacts permission or background collection: entries are created only by an explicit user action.
 * All records are encrypted at rest using an Android Keystore AES-256-GCM key.
 */
internal data class ContactTimelineEntry(
    val id: String,
    val contactLabel: String,
    val eventType: String,
    val note: String,
    val occurredAt: Long,
    val createdAt: Long
) {
    companion object {
        internal fun fromJson(raw: String): ContactTimelineEntry {
            val json = JSONObject(raw)
            return ContactTimelineEntry(
                id = json.getString("id"),
                contactLabel = json.getString("contactLabel"),
                eventType = json.getString("eventType"),
                note = json.getString("note"),
                occurredAt = json.getLong("occurredAt"),
                createdAt = json.getLong("createdAt")
            )
        }
    }
}

internal object ContactTimeline {
    private const val PREFS = "samurai_contact_timeline_v1"
    private const val KEY_ALIAS = "samurai_contact_timeline_key_v1"
    private const val PREFIX = "contact_event_"
    private const val MAX_ENTRIES = 500
    private const val TRANSFORMATION = "AES/GCM/NoPadding"
    private const val IV_BYTES = 12
    private const val TAG_BITS = 128
    private val ALLOWED_TYPES = setOf("CALL", "MESSAGE", "MEETING", "NOTE", "REMINDER")

    @Synchronized
    fun add(context: Context, contactLabel: String, eventType: String, note: String, occurredAt: Long): ContactTimelineEntry {
        val label = contactLabel.trim().take(120)
        val cleanNote = note.trim().take(1000)
        require(label.isNotBlank()) { "Contact name/label is required" }
        require(eventType in ALLOWED_TYPES) { "Unsupported contact event type" }
        require(cleanNote.isNotBlank()) { "Event note is required" }
        require(occurredAt > 0L) { "Invalid event timestamp" }

        val entry = ContactTimelineEntry(
            id = UUID.randomUUID().toString(),
            contactLabel = label,
            eventType = eventType,
            note = cleanNote,
            occurredAt = occurredAt,
            createdAt = System.currentTimeMillis()
        )
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val existing = prefs.all.keys.filter { it.startsWith(PREFIX) }
        require(existing.size < MAX_ENTRIES) { "Contact Timeline is full (maximum $MAX_ENTRIES entries)" }
        val payload = encrypt(entry.toJson())
        val saved = prefs.edit().putString(PREFIX + entry.id, payload).commit()
        check(saved) { "Could not save encrypted contact timeline entry" }
        return entry
    }

    @Synchronized
    fun list(context: Context): List<ContactTimelineEntry> {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).all.entries
            .filter { it.key.startsWith(PREFIX) }
            .mapNotNull { entry ->
                runCatching {
                    val encrypted = entry.value as? String ?: return@runCatching null
                    ContactTimelineEntry.fromJson(decrypt(encrypted))
                }.getOrNull()
            }
            .sortedByDescending { it.occurredAt }
    }

    @Synchronized
    fun delete(context: Context, id: String): Boolean {
        require(id.length <= 80) { "Invalid contact timeline id" }
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        return prefs.edit().remove(PREFIX + id).commit()
    }

    @Synchronized
    fun clear(context: Context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().commit()
        runCatching {
            KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.deleteEntry(KEY_ALIAS)
        }
    }

    internal fun encryptedValuesForTest(context: Context): List<String> =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).all.entries
            .filter { it.key.startsWith(PREFIX) }
            .mapNotNull { it.value as? String }

    private fun ContactTimelineEntry.toJson() = JSONObject()
        .put("id", id)
        .put("contactLabel", contactLabel)
        .put("eventType", eventType)
        .put("note", note)
        .put("occurredAt", occurredAt)
        .put("createdAt", createdAt)
        .toString()

    private fun encrypt(plain: String): String {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
        val bytes = cipher.iv + cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(bytes, Base64.NO_WRAP)
    }

    private fun decrypt(payload: String): String {
        val bytes = Base64.decode(payload, Base64.NO_WRAP)
        require(bytes.size > IV_BYTES) { "Invalid contact timeline ciphertext" }
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(TAG_BITS, bytes.copyOfRange(0, IV_BYTES)))
        return String(cipher.doFinal(bytes.copyOfRange(IV_BYTES, bytes.size)), Charsets.UTF_8)
    }

    private fun getOrCreateKey(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
            )
                .setKeySize(256)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build()
        )
        return generator.generateKey()
    }
}
