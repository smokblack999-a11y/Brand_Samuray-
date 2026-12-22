package com.samuraios.app

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

data class EngineConnection(
    val baseUrl: String = "",
    val apiToken: String = "",
)

object EngineConnectionConfig {
    private const val PREFS = "samurai_engine_secure"
    private const val BLOB = "encrypted_engine_config_v1"
    private const val KEY_ALIAS = "samurai.engine.aes.v1"

    fun load(context: Context): EngineConnection {
        val encoded = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(BLOB, null)
            ?: return EngineConnection()
        return runCatching {
            val packed = Base64.decode(encoded, Base64.NO_WRAP)
            require(packed.size > 12)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, packed.copyOfRange(0, 12)))
            val json = JSONObject(String(cipher.doFinal(packed.copyOfRange(12, packed.size)), Charsets.UTF_8))
            EngineConnection(json.optString("base_url"), json.optString("api_token"))
        }.getOrElse { EngineConnection() }
    }

    fun isAllowedBaseUrl(baseUrl: String): Boolean = runCatching {
        val uri = java.net.URI(baseUrl.trim())
        val secureHttps = uri.scheme == "https" && !uri.host.isNullOrBlank()
        val localLoopback = uri.scheme == "http" && uri.host == "127.0.0.1" &&
            uri.port == 8088 && (uri.path.isNullOrEmpty() || uri.path == "/")
        (secureHttps || localLoopback) && uri.userInfo == null &&
            uri.query == null && uri.fragment == null
    }.getOrDefault(false)

    fun save(context: Context, config: EngineConnection) {
        require(isAllowedBaseUrl(config.baseUrl)) {
            "Разрешён HTTPS URL или только локальный http://127.0.0.1:8088"
        }
        require(config.apiToken.length >= 24) { "Engine API token должен содержать не менее 24 символов" }
        val bytes = JSONObject().put("base_url", config.baseUrl.trim().trimEnd('/'))
            .put("api_token", config.apiToken).toString().toByteArray(Charsets.UTF_8)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val packed = cipher.iv + cipher.doFinal(bytes)
        val encoded = Base64.encodeToString(packed, Base64.NO_WRAP)
        check(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(BLOB, encoded).commit()) {
            "Не удалось сохранить зашифрованные настройки"
        }
    }

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        ).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setRandomizedEncryptionRequired(true)
            .build())
        return generator.generateKey()
    }
}
