package com.samurai.launcher

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

data class EngineConnection(val endpoint: String, val token: String)

class EngineConnectionStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("samurai_engine_secure_v1", Context.MODE_PRIVATE)

    fun save(connection: EngineConnection) {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
        val payload = (connection.endpoint + "\n" + connection.token).toByteArray(Charsets.UTF_8)
        val encrypted = cipher.doFinal(payload)
        val committed = prefs.edit()
            .putString("iv", Base64.encodeToString(cipher.iv, Base64.NO_WRAP))
            .putString("payload", Base64.encodeToString(encrypted, Base64.NO_WRAP))
            .commit()
        check(committed) { "Unable to persist encrypted engine credentials" }
    }

    fun load(): EngineConnection? = runCatching {
        val iv = Base64.decode(prefs.getString("iv", null) ?: return null, Base64.NO_WRAP)
        val payload = Base64.decode(prefs.getString("payload", null) ?: return null, Base64.NO_WRAP)
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(128, iv))
        val parts = String(cipher.doFinal(payload), Charsets.UTF_8).split("\n", limit = 2)
        if (parts.size != 2) return null
        EngineConnection(parts[0], parts[1])
    }.getOrNull()

    fun clear() {
        check(prefs.edit().clear().commit()) { "Unable to clear stored engine credentials" }
        runCatching {
            val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            if (keyStore.containsAlias(KEY_ALIAS)) keyStore.deleteEntry(KEY_ALIAS)
        }
    }

    private fun getOrCreateKey(): SecretKey {
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val existing = keyStore.getKey(KEY_ALIAS, null) as? SecretKey
        if (existing != null) return existing
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setRandomizedEncryptionRequired(true)
                .build()
        )
        return generator.generateKey()
    }

    companion object {
        private const val KEY_ALIAS = "samurai_x10_engine_token_v1"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
    }
}
