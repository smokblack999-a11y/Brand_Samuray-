package com.samuraios.app

import android.content.Context
import android.graphics.BitmapFactory
import com.googlecode.tesseract.android.TessBaseAPI
import java.io.BufferedInputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * Offline RU+EN OCR for screenshots captured by the embedded browser.
 *
 * Model downloads are explicit (prepareModels), pinned to an immutable upstream
 * commit and verified using Git's blob SHA-1 before atomic installation.
 * Recognition never performs network access.
 */
class OfflineOcrEngine(context: Context) : AutoCloseable {
    private val appContext = context.applicationContext
    private val tessDataDir = File(File(appContext.filesDir, "samurai-ocr"), "tessdata")
    private var api: TessBaseAPI? = null

    private data class Model(
        val language: String,
        val bytes: Long,
        val gitBlobSha1: String
    )

    private data class VerifiedFile(val bytes: Long, val modifiedAt: Long)

    private val verifiedFiles = mutableMapOf<String, VerifiedFile>()

    private val models = listOf(
        Model("rus", 3_861_738L, "b146cb2263acbc6383f8e92ea0ce759537687bb8"),
        Model("eng", 4_113_088L, "bbef4675053b5b468cdb477053e28b1c698ba08e")
    )

    private companion object {
        const val MAX_OCR_OUTPUT_CHARS = 3000
        const val MAX_RAW_OCR_CHARS = 12000
        const val MODEL_CONNECT_TIMEOUT_MS = 15000
        const val MODEL_READ_TIMEOUT_MS = 30000

        val EMAIL = Regex("[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}", RegexOption.IGNORE_CASE)
        val PHONE = Regex("\\b(?:\\+?\\d[\\d\\s().-]{7,}\\d)\\b")
        val CREDENTIAL = Regex(
            """(?i)\\b(password|passwd|token|secret|api[_ -]?key|пароль)\\b\\s*[:=]\\s*("[^"]*"|'[^']*'|\\S+)"""
        )
        val BEARER = Regex("""(?i)\\b(authorization)\\s*:\\s*bearer\\s+\\S+""")
        val JWT = Regex("""\\beyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\b""")
        val PRIVATE_KEY = Regex(
            """-----BEGIN [A-Z ]*PRIVATE KEY-----[\\s\\S]*?-----END [A-Z ]*PRIVATE KEY-----"""
        )
        val CARD_CANDIDATE = Regex("""(?<!\\d)(?:\\d[ -]?){13,19}(?!\\d)""")
    }

    @Synchronized
    fun modelsReady(): Boolean = models.all { isModelReady(it) }

    /**
     * Call only from an explicit user action and off the UI thread.
     * A corrupt existing model is retained until its verified replacement is ready.
     */
    @Synchronized
    fun prepareModels(progress: (String) -> Unit = {}): Boolean {
        if (!tessDataDir.exists() && !tessDataDir.mkdirs()) return false

        for (model in models) {
            val target = File(tessDataDir, "${model.language}.traineddata")
            if (isModelReady(model)) {
                progress("${model.language}: already installed and verified")
                continue
            }

            val temp = File(tessDataDir, "${model.language}.traineddata.part")
            if (temp.exists() && !temp.delete()) {
                throw IllegalStateException("Cannot clear temporary OCR model file: ${model.language}")
            }

            val url = URL(
                "https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/" +
                    "87416418657359cb625c412a48b6e1d6d41c29bd/${model.language}.traineddata"
            )
            val connection = (url.openConnection() as HttpURLConnection).apply {
                connectTimeout = MODEL_CONNECT_TIMEOUT_MS
                readTimeout = MODEL_READ_TIMEOUT_MS
                instanceFollowRedirects = false
                setRequestProperty("User-Agent", "SAMURAI-Offline-OCR/1.1")
                setRequestProperty("Accept", "application/octet-stream")
            }

            try {
                require(connection.url.host == "raw.githubusercontent.com") {
                    "Unexpected OCR model host"
                }
                val responseCode = connection.responseCode
                require(responseCode == HttpURLConnection.HTTP_OK) {
                    "Model download HTTP $responseCode"
                }

                val digest = MessageDigest.getInstance("SHA-1")
                digest.update("blob ${model.bytes}\u0000".toByteArray(Charsets.US_ASCII))
                var total = 0L

                BufferedInputStream(connection.inputStream).use { input ->
                    FileOutputStream(temp).use { output ->
                        val buffer = ByteArray(32 * 1024)
                        while (true) {
                            val count = input.read(buffer)
                            if (count < 0) break
                            total += count
                            require(total <= model.bytes) { "OCR model exceeds pinned size" }
                            digest.update(buffer, 0, count)
                            output.write(buffer, 0, count)
                        }
                        output.fd.sync()
                    }
                }

                val actual = digest.digest().joinToString("") {
                    "%02x".format(it.toInt() and 0xff)
                }
                require(total == model.bytes && actual == model.gitBlobSha1) {
                    "OCR model integrity check failed: ${model.language}"
                }

                // Same-directory atomic replacement: a failed download never destroys
                // the previously installed model.
                java.nio.file.Files.move(
                    temp.toPath(),
                    target.toPath(),
                    java.nio.file.StandardCopyOption.REPLACE_EXISTING,
                    java.nio.file.StandardCopyOption.ATOMIC_MOVE
                )

                require(verify(target, model)) {
                    "OCR model installation verification failed: ${model.language}"
                }
                rememberVerified(target, model)
                progress("${model.language}: integrity verified and installed")
            } finally {
                connection.disconnect()
                if (temp.exists()) temp.delete()
            }
        }

        return modelsReady()
    }

    /** Returns redacted OCR text, or null when language models are not installed. */
    @Synchronized
    fun recognize(jpeg: ByteArray): String? {
        if (jpeg.isEmpty() || !modelsReady()) return null
        val bitmap = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size) ?: return null

        return try {
            val engine = api ?: TessBaseAPI().also {
                if (!it.init(
                        tessDataDir.parentFile!!.absolutePath,
                        "rus+eng",
                        TessBaseAPI.OEM_LSTM_ONLY
                    )
                ) {
                    it.recycle()
                    return null
                }
                api = it
            }

            val rawText = try {
                engine.setImage(bitmap)
                engine.getUTF8Text().orEmpty()
            } finally {
                // Always release the native page/image state, including on OCR errors.
                engine.clear()
            }

            redact(rawText.take(MAX_RAW_OCR_CHARS))
                .take(MAX_OCR_OUTPUT_CHARS)
                .takeIf { it.isNotBlank() }
        } finally {
            bitmap.recycle()
        }
    }

    @Synchronized
    override fun close() {
        api?.recycle()
        api = null
    }

    private fun isModelReady(model: Model): Boolean {
        val file = File(tessDataDir, "${model.language}.traineddata")
        if (!file.isFile || file.length() != model.bytes) {
            verifiedFiles.remove(model.language)
            return false
        }

        val stamp = VerifiedFile(file.length(), file.lastModified())
        if (verifiedFiles[model.language] == stamp) return true

        if (!verify(file, model)) {
            verifiedFiles.remove(model.language)
            return false
        }
        verifiedFiles[model.language] = stamp
        return true
    }

    private fun rememberVerified(file: File, model: Model) {
        verifiedFiles[model.language] = VerifiedFile(file.length(), file.lastModified())
    }

    private fun verify(file: File, model: Model): Boolean {
        if (!file.isFile || file.length() != model.bytes) return false
        return runCatching {
            val digest = MessageDigest.getInstance("SHA-1")
            digest.update("blob ${model.bytes}\u0000".toByteArray(Charsets.US_ASCII))
            file.inputStream().buffered().use { input ->
                val buffer = ByteArray(32 * 1024)
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    digest.update(buffer, 0, count)
                }
            }
            digest.digest().joinToString("") {
                "%02x".format(it.toInt() and 0xff)
            } == model.gitBlobSha1
        }.getOrDefault(false)
    }

    private fun redact(value: String): String {
        var result = PRIVATE_KEY.replace(value, "[redacted-private-key]")
        result = EMAIL.replace(result, "[redacted-email]")
        result = BEARER.replace(result) { "${it.groupValues[1]}: [redacted]" }
        result = CREDENTIAL.replace(result) { "${it.groupValues[1]}=[redacted]" }
        result = JWT.replace(result, "[redacted-token]")
        result = CARD_CANDIDATE.replace(result) { match ->
            if (passesLuhn(match.value.filter(Char::isDigit))) "[redacted-card]" else match.value
        }
        result = PHONE.replace(result, "[redacted-phone]")
        return result
    }

    private fun passesLuhn(digits: String): Boolean {
        if (digits.length !in 13..19) return false
        var sum = 0
        var doubleDigit = false
        for (index in digits.length - 1 downTo 0) {
            var digit = digits[index].digitToInt()
            if (doubleDigit) {
                digit *= 2
                if (digit > 9) digit -= 9
            }
            sum += digit
            doubleDigit = !doubleDigit
        }
        return sum % 10 == 0
    }
}
