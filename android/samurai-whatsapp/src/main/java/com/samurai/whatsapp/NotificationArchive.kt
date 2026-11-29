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

internal data class ArchivedNotification(
    val packageName: String,
    val title: String,
    val body: String,
    val timestamp: Long
)

internal object NotificationArchive {
    private const val PREFS = "samurai_notification_archive"
    private const val KEY_ALIAS = "samurai_whatsapp_archive_v1"
    private const val ENABLED_KEY = "archive_enabled"
    private const val WHATSAPP_ENABLED_KEY = "archive_enabled_com_whatsapp"
    private const val BUSINESS_ENABLED_KEY = "archive_enabled_com_whatsapp_w4b"
    private const val MAX_ENTRIES = 200
    private const val TRANSFORMATION = "AES/GCM/NoPadding"
    private const val IV_LENGTH_BYTES = 12
    private const val TAG_LENGTH_BITS = 128

    @Synchronized
    fun isEnabled(context: Context): Boolean =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getBoolean(ENABLED_KEY, true)

    @Synchronized
    fun isEnabled(context: Context, packageName: String): Boolean {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val key = enabledKey(packageName)
        return prefs.getBoolean(key, prefs.getBoolean(ENABLED_KEY, true))
    }

    @Synchronized
    fun setEnabled(context: Context, packageName: String, enabled: Boolean) {
        val key = enabledKey(packageName)
        check(
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit().putBoolean(key, enabled).commit()
        ) { "Could not save $packageName archive setting" }
    }

    @Synchronized
    fun setEnabled(context: Context, enabled: Boolean) {
        check(
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit().putBoolean(ENABLED_KEY, enabled).commit()
        ) { "Could not save notification archive setting" }
    }

    private fun enabledKey(packageName: String): String = when (packageName) {
        "com.whatsapp" -> WHATSAPP_ENABLED_KEY
        "com.whatsapp.w4b" -> BUSINESS_ENABLED_KEY
        else -> throw IllegalArgumentException("Unsupported notification package")
    }

    @Synchronized
    fun save(
        context: Context,
        packageName: String,
        title: String,
        body: String,
        timestamp: Long,
        dedupeKey: String? = null
    ) {
        if (!isEnabled(context, packageName)) return
        val json = JSONObject()
            .put("package", packageName)
            .put("title", title)
            .put("body", body)
            .put("timestamp", timestamp)
            .toString()
        val encrypted = encrypt(json)
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val stableSuffix = dedupeKey?.let { sha256("$packageName|$it") }
        val id = if (stableSuffix == null) {
            "entry_${timestamp}_${UUID.randomUUID()}"
        } else {
            "entry_${timestamp}_$stableSuffix"
        }
        val all = prefs.all.keys
            .filter { it.startsWith("entry_") }
            .sortedWith(compareBy<String> { timestampFromEntryKey(it) }.thenBy { it })
        val alreadyExists = prefs.contains(id)
        val editor = prefs.edit().putString(id, encrypted)
        if (!alreadyExists && all.size >= MAX_ENTRIES) {
            all.take(all.size - MAX_ENTRIES + 1).forEach(editor::remove)
        }
        // Write the new encrypted entry and any eviction in one preference transaction.
        editor.apply()
    }

    @Synchronized
    fun readAll(context: Context): List<ArchivedNotification> {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        return prefs.all.entries
            .filter { it.key.startsWith("entry_") }
            .mapNotNull { entry ->
                runCatching {
                    val encrypted = entry.value as? String ?: return@runCatching null
                    val json = JSONObject(decrypt(encrypted))
                    ArchivedNotification(
                        packageName = json.optString("package"),
                        title = json.optString("title"),
                        body = json.optString("body"),
                        timestamp = json.optLong("timestamp")
                    )
                }.getOrNull()
            }
            .sortedByDescending { it.timestamp }
    }

    @Synchronized
    fun clear(context: Context) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val settings = listOf(ENABLED_KEY, WHATSAPP_ENABLED_KEY, BUSINESS_ENABLED_KEY)
            .mapNotNull { key -> (prefs.all[key] as? Boolean)?.let { key to it } }
        val editor = prefs.edit().clear()
        settings.forEach { (key, value) -> editor.putBoolean(key, value) }
        check(editor.commit()) { "Could not clear notification archive records" }
        // Retire the old key only after ciphertext deletion has been durably committed.
        KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            .deleteEntry(KEY_ALIAS)
    }

    internal fun dedupeKey(notificationKey: String, timestamp: Long): String =
        "$notificationKey|$timestamp"

    private fun timestampFromEntryKey(key: String): Long =
        key.removePrefix("entry_").substringBefore('_').toLongOrNull() ?: Long.MIN_VALUE

    private fun sha256(value: String): String =
        MessageDigest.getInstance("SHA-256")
            .digest(value.toByteArray(Charsets.UTF_8))
            .joinToString("") { byte -> "%02x".format(byte.toInt() and 0xff) }

    private fun encrypt(plainText: String): String {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
        val encrypted = cipher.doFinal(plainText.toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(cipher.iv, Base64.NO_WRAP) + ":" +
            Base64.encodeToString(encrypted, Base64.NO_WRAP)
    }

    private fun decrypt(payload: String): String {
        val parts = payload.split(":", limit = 2)
        require(parts.size == 2) { "Invalid encrypted record" }
        val iv = Base64.decode(parts[0], Base64.NO_WRAP)
        val encrypted = Base64.decode(parts[1], Base64.NO_WRAP)
        require(iv.size == IV_LENGTH_BYTES) { "Invalid IV" }
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(
            Cipher.DECRYPT_MODE,
            getOrCreateKey(),
            GCMParameterSpec(TAG_LENGTH_BITS, iv)
        )
        return String(cipher.doFinal(encrypted), Charsets.UTF_8)
    }

    private fun getOrCreateKey(): SecretKey {
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (keyStore.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }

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
