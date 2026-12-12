package com.samuraios.app.messenger

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.io.FileOutputStream
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Small encrypted local store for the Messenger prototype.
 *
 * The AES key is generated and retained by Android Keystore. The file contains
 * only a versioned AES-GCM envelope; message fields are serialized inside the
 * authenticated ciphertext. This is local-at-rest encryption, not E2E encryption.
 *
 * Call from a background dispatcher. All operations are synchronized per instance.
 */
class EncryptedMessageStore(
    private val file: File,
    private val keyAlias: String = DEFAULT_KEY_ALIAS
) {
    companion object {
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val KEY_SIZE_BITS = 256
        private const val GCM_TAG_BITS = 128
        private const val NONCE_SIZE_BYTES = 12
        private const val MAGIC = 0x534D5347 // "SMSG"
        private const val FORMAT_VERSION = 1
        private const val MAX_RECORDS = 10_000
        private const val MAX_FIELD_BYTES = 1_048_576
        private const val DEFAULT_KEY_ALIAS = "samurai.messenger.local.v1"
    }

    @Synchronized
    fun readAll(): List<MessageRecord> {
        if (!file.exists()) return emptyList()
        val envelope = file.readBytes()
        require(envelope.size > NONCE_SIZE_BYTES + 16) { "Encrypted store is truncated." }
        val nonce = envelope.copyOfRange(0, NONCE_SIZE_BYTES)
        val ciphertext = envelope.copyOfRange(NONCE_SIZE_BYTES, envelope.size)
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(GCM_TAG_BITS, nonce))
        cipher.updateAAD(aad())
        val plaintext = cipher.doFinal(ciphertext) // Fails closed on tampering/wrong key.
        return decode(plaintext)
    }

    @Synchronized
    fun put(record: MessageRecord) {
        val records = readAll().toMutableList()
        val index = records.indexOfFirst { it.id == record.id }
        if (index >= 0) records[index] = record else records.add(record)
        require(records.size <= MAX_RECORDS) { "Message store record limit reached." }
        writeAll(records)
    }

    @Synchronized
    fun deleteExpired(nowMillis: Long): Int {
        val records = readAll()
        val retained = records.filterNot { it.isExpired(nowMillis) }
        val removed = records.size - retained.size
        if (removed > 0) writeAll(retained)
        return removed
    }

    @Synchronized
    fun deleteAll() {
        if (file.exists() && !file.delete()) {
            throw IllegalStateException("Unable to delete encrypted message store.")
        }
    }

    @Synchronized
    private fun writeAll(records: List<MessageRecord>) {
        require(records.size <= MAX_RECORDS)
        val plaintext = encode(records)
        val nonce = ByteArray(NONCE_SIZE_BYTES).also { java.security.SecureRandom().nextBytes(it) }
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey(), GCMParameterSpec(GCM_TAG_BITS, nonce))
        cipher.updateAAD(aad())
        val ciphertext = cipher.doFinal(plaintext)
        val parent = file.absoluteFile.parentFile
            ?: throw IllegalArgumentException("Store file must have a parent directory.")
        if (!parent.exists() && !parent.mkdirs()) {
            throw IllegalStateException("Unable to create encrypted store directory.")
        }
        val temp = File(parent, file.name + ".tmp")
        try {
            FileOutputStream(temp).use { output ->
                output.write(nonce)
                output.write(ciphertext)
                output.fd.sync()
            }
            try {
                Files.move(
                    temp.toPath(),
                    file.toPath(),
                    StandardCopyOption.ATOMIC_MOVE,
                    StandardCopyOption.REPLACE_EXISTING
                )
            } catch (_: AtomicMoveNotSupportedException) {
                Files.move(temp.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING)
            }
        } finally {
            if (temp.exists()) temp.delete()
        }
    }

    private fun getOrCreateKey(): SecretKey {
        val store = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        (store.getKey(keyAlias, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        generator.init(
            KeyGenParameterSpec.Builder(
                keyAlias,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
            )
                .setKeySize(KEY_SIZE_BITS)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build()
        )
        return generator.generateKey()
    }

    private fun aad(): ByteArray = ByteArrayOutputStream().use { bytes ->
        DataOutputStream(bytes).use { out ->
            out.writeInt(MAGIC)
            out.writeInt(FORMAT_VERSION)
            out.writeUTF(keyAlias)
        }
        bytes.toByteArray()
    }

    private fun encode(records: List<MessageRecord>): ByteArray =
        ByteArrayOutputStream().use { bytes ->
            DataOutputStream(bytes).use { out ->
                out.writeInt(MAGIC)
                out.writeInt(FORMAT_VERSION)
                out.writeInt(records.size)
                records.forEach { record ->
                    out.writeBoundedString(record.id)
                    out.writeBoundedString(record.conversationId)
                    out.writeBoundedString(record.senderId)
                    out.writeBoundedString(record.body)
                    out.writeLong(record.createdAtMillis)
                    out.writeUTF(record.deliveryState.name)
                    out.writeBoolean(record.readAtMillis != null)
                    record.readAtMillis?.let(out::writeLong)
                    out.writeBoolean(record.expiresAtMillis != null)
                    record.expiresAtMillis?.let(out::writeLong)
                }
            }
            bytes.toByteArray()
        }

    private fun decode(bytes: ByteArray): List<MessageRecord> =
        DataInputStream(ByteArrayInputStream(bytes)).use { input ->
            require(input.readInt() == MAGIC) { "Invalid encrypted store header." }
            require(input.readInt() == FORMAT_VERSION) { "Unsupported encrypted store version." }
            val count = input.readInt()
            require(count in 0..MAX_RECORDS) { "Invalid message record count." }
            val records = ArrayList<MessageRecord>(count)
            repeat(count) {
                val id = input.readBoundedString()
                val conversationId = input.readBoundedString()
                val senderId = input.readBoundedString()
                val body = input.readBoundedString()
                val createdAt = input.readLong()
                val state = MessageDeliveryState.valueOf(input.readUTF())
                val readAt = if (input.readBoolean()) input.readLong() else null
                val expiresAt = if (input.readBoolean()) input.readLong() else null
                records.add(
                    MessageRecord(id, conversationId, senderId, body, createdAt, state, readAt, expiresAt)
                )
            }
            require(input.available() == 0) { "Unexpected trailing encrypted store data." }
            records
        }

    private fun DataOutputStream.writeBoundedString(value: String) {
        val encoded = value.toByteArray(Charsets.UTF_8)
        require(encoded.size <= MAX_FIELD_BYTES) { "Message field exceeds storage limit." }
        writeInt(encoded.size)
        write(encoded)
    }

    private fun DataInputStream.readBoundedString(): String {
        val size = readInt()
        require(size in 0..MAX_FIELD_BYTES && size <= available()) { "Invalid message field length." }
        val data = ByteArray(size)
        readFully(data)
        return data.toString(Charsets.UTF_8)
    }
}
