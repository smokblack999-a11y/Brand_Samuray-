package com.samuraios.app

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.MessageDigest

/**
 * Non-exportable device signing identity backed by AndroidKeyStore.
 *
 * This V1 identity intentionally uses P-256 ECDSA. AndroidKeyStore support for
 * Ed25519 is not assumed. Core-side protocol support and pairing are separate
 * integration steps; this class does not claim that a device is paired.
 */
internal fun deviceIdentitySigningBytes(canonicalPayload: ByteArray): ByteArray {
    require(canonicalPayload.isNotEmpty()) { "DEVICE_SIGNING_PAYLOAD_EMPTY" }
    require(canonicalPayload.size <= 256 * 1024) { "DEVICE_SIGNING_PAYLOAD_TOO_LARGE" }
    val prefix = "SAMURAI-X10\\u0000DEVICE_IDENTITY_PROOF\\u0000v1\\u0000".toByteArray(Charsets.UTF_8)
    return prefix + canonicalPayload
}

object DeviceKeyIdentity {
    private const val KEYSTORE = "AndroidKeyStore"
    private const val ALIAS = "com.samuraios.app.x10.device-signing.v1"
    private const val DOMAIN = "SAMURAI-X10\u0000DEVICE_IDENTITY_PROOF\u0000v1\u0000"

    data class PublicIdentity(
        val keyId: String,
        val publicKeyX509Base64Url: String,
        val algorithm: String = "ECDSA_P256_SHA256"
    )

    @Synchronized
    fun getOrCreate(): PublicIdentity {
        val store = KeyStore.getInstance(KEYSTORE).apply { load(null) }
        if (!store.containsAlias(ALIAS)) {
            val generator = KeyPairGenerator.getInstance(
                KeyProperties.KEY_ALGORITHM_EC,
                KEYSTORE
            )
            generator.initialize(
                KeyGenParameterSpec.Builder(
                    ALIAS,
                    KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY
                )
                    .setAlgorithmParameterSpec(java.security.spec.ECGenParameterSpec("secp256r1"))
                    .setDigests(KeyProperties.DIGEST_SHA256)
                    .setUserAuthenticationRequired(false)
                    .build()
            )
            generator.generateKeyPair()
        }

        val certificate = store.getCertificate(ALIAS)
            ?: throw IllegalStateException("DEVICE_KEY_CERTIFICATE_MISSING")
        val publicKey = certificate.publicKey as? ECPublicKey
            ?: throw IllegalStateException("DEVICE_KEY_ALGORITHM_UNSUPPORTED")
        val encoded = publicKey.encoded
            ?: throw IllegalStateException("DEVICE_PUBLIC_KEY_ENCODING_MISSING")
        val keyId = MessageDigest.getInstance("SHA-256")
            .digest(encoded)
            .joinToString("") { "%02x".format(it) }

        return PublicIdentity(
            keyId = keyId,
            publicKeyX509Base64Url = Base64.encodeToString(encoded, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
        )
    }

    /**
     * Signs caller-supplied canonical bytes with a domain-separated prefix.
     * The private key never leaves AndroidKeyStore.
     */
    @Synchronized
    fun sign(canonicalPayload: ByteArray): String {
        val store = KeyStore.getInstance(KEYSTORE).apply { load(null) }
        val privateKey = store.getKey(ALIAS, null)
            ?: throw IllegalStateException("DEVICE_KEY_NOT_ENROLLED")
        val signer = Signature.getInstance("SHA256withECDSA")
        signer.initSign(privateKey as java.security.PrivateKey)
        signer.update(deviceIdentitySigningBytes(canonicalPayload))
        return Base64.encodeToString(signer.sign(), Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    }

}
