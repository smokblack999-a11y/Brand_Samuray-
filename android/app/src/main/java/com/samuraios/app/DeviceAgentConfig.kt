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

data class DeviceAgentSettings(
    val baseUrl: String = "",
    val token: String = "",
    val deviceId: String = "",
    val observationsEnabled: Boolean = false,
    val executionEnabled: Boolean = false,
)

object DeviceAgentConfig {
    private const val PREFS = "samurai_device_agent_secure"
    private const val BLOB = "encrypted_config_v1"
    private const val KEY_ALIAS = "samurai.device.agent.aes.v1"

    fun load(context: Context): DeviceAgentSettings {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val encoded = prefs.getString(BLOB, null) ?: return DeviceAgentSettings(deviceId = newDeviceId())
        return runCatching {
            val packed = Base64.decode(encoded, Base64.NO_WRAP)
            require(packed.size > 12)
            val iv = packed.copyOfRange(0, 12)
            val ciphertext = packed.copyOfRange(12, packed.size)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, iv))
            val json = JSONObject(String(cipher.doFinal(ciphertext), Charsets.UTF_8))
            DeviceAgentSettings(
                baseUrl = json.optString("base_url"),
                token = json.optString("token"),
                deviceId = json.optString("device_id").ifBlank { newDeviceId() },
                observationsEnabled = json.optBoolean("observations_enabled", false),
                executionEnabled = json.optBoolean("execution_enabled", false),
            )
        }.getOrElse { DeviceAgentSettings(deviceId = newDeviceId()) }
    }

    fun save(context: Context, settings: DeviceAgentSettings) {
        val engineUri = java.net.URI(settings.baseUrl.trim())
        require(engineUri.scheme == "https" && !engineUri.host.isNullOrBlank() && engineUri.userInfo == null &&
            engineUri.query == null && engineUri.fragment == null) { "Engine URL must be a clean HTTPS origin or base path" }
        require(settings.token.length >= 24) { "Device token must contain at least 24 characters" }
        require(settings.deviceId.matches(Regex("[A-Za-z0-9_-]{8,80}"))) { "Invalid device ID" }
        val json = JSONObject().apply {
            put("base_url", settings.baseUrl.trim().trimEnd('/'))
            put("token", settings.token)
            put("device_id", settings.deviceId)
            put("observations_enabled", settings.observationsEnabled)
            put("execution_enabled", settings.executionEnabled)
        }.toString().toByteArray(Charsets.UTF_8)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val packed = cipher.iv + cipher.doFinal(json)
        val encoded = Base64.encodeToString(packed, Base64.NO_WRAP)
        check(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit().putString(BLOB, encoded).commit()) { "Could not persist encrypted device settings" }
    }

    fun newDeviceId(): String = java.util.UUID.randomUUID().toString().replace("-", "")

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setRandomizedEncryptionRequired(true)
                .build(),
        )
        return generator.generateKey()
    }
}
