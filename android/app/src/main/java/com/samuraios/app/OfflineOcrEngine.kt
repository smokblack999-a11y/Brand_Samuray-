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

    private val models = listOf(
        Model("rus", 3_861_738L, "b146cb2263acbc6383f8e92ea0ce759537687bb8"),
        Model("eng", 4_113_088L, "bbef4675053b5b468cdb477053e28b1c698ba08e")
    )

    @Synchronized
    fun modelsReady(): Boolean = models.all { verify(File(tessDataDir, "${it.language}.traineddata"), it) }

    /** Call only from an explicit user action and off the UI thread. */
    @Synchronized
    fun prepareModels(progress: (String) -> Unit = {}): Boolean {
        if (!tessDataDir.exists() && !tessDataDir.mkdirs()) return false
        for (model in models) {
            val target = File(tessDataDir, "${model.language}.traineddata")
            if (verify(target, model)) {
                progress("${model.language}: already installed")
                continue
            }
            if (target.exists()) target.delete()
            val temp = File(tessDataDir, "${model.language}.traineddata.part")
            if (temp.exists()) temp.delete()
            val url = URL("https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/87416418657359cb625c412a48b6e1d6d41c29bd/${model.language}.traineddata")
            val connection = (url.openConnection() as HttpURLConnection).apply {
                connectTimeout = 15_000
                readTimeout = 30_000
                instanceFollowRedirects = false
                setRequestProperty("User-Agent", "SAMURAI-Offline-OCR/1.0")
            }
            try {
                require(connection.url.host == "raw.githubusercontent.com") { "Unexpected OCR model host" }
                require(connection.responseCode == HttpURLConnection.HTTP_OK) { "Model download HTTP ${connection.responseCode}" }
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
                val actual = digest.digest().joinToString("") { "%02x".format(it.toInt() and 0xff) }
                require(total == model.bytes && actual == model.gitBlobSha1) { "OCR model integrity check failed: ${model.language}" }
                val installed = if (android.os.Build.VERSION.SDK_INT >= 26) {
                    java.nio.file.Files.move(
                        temp.toPath(), target.toPath(),
                        java.nio.file.StandardCopyOption.REPLACE_EXISTING,
                        java.nio.file.StandardCopyOption.ATOMIC_MOVE
                    )
                    true
                } else {
                    temp.renameTo(target)
                }
                require(installed && verify(target, model)) { "OCR model installation failed: ${model.language}" }
                progress("${model.language}: verified and installed")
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
        if (!modelsReady() || jpeg.isEmpty()) return null
        val bitmap = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size) ?: return null
        return try {
            val engine = api ?: TessBaseAPI().also {
                if (!it.init(tessDataDir.parentFile!!.absolutePath, "rus+eng", TessBaseAPI.OEM_LSTM_ONLY)) {
                    it.recycle()
                    return null
                }
                api = it
            }
            engine.setImage(bitmap)
            val recognized = engine.getUTF8Text().orEmpty()
            engine.clear()
            redact(recognized).take(3000).takeIf { it.isNotBlank() }
        } finally {
            bitmap.recycle()
        }
    }

    @Synchronized
    override fun close() {
        api?.recycle()
        api = null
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
            digest.digest().joinToString("") { it.toUByte().toString(16).padStart(2, '0') } == model.gitBlobSha1
        }.getOrDefault(false)
    }

    private fun redact(value: String): String = value
        .replace(Regex("[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}", RegexOption.IGNORE_CASE), "[redacted-email]")
        .replace(Regex("\\b(?:\\+?\\d[\\d\\s().-]{7,}\\d)\\b"), "[redacted-phone]")
        .replace(Regex("(password|passwd|token|secret|api[_ -]?key|пароль)\\s*[:=]\\s*\\S+", RegexOption.IGNORE_CASE), "\\$1=[redacted]")
}
