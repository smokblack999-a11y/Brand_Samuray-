package com.samuraios.app

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.location.Location
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import java.io.File
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.UUID
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import kotlin.concurrent.thread

class MainActivity : ComponentActivity() {
    private val coreUrl = BuildConfig.CORE_BASE_URL.trimEnd('/')
    private val coreApiKey = BuildConfig.CORE_API_KEY.trim()
    private val permissionRequest = 100
    private lateinit var previewView: PreviewView
    private lateinit var statusText: TextView
    private lateinit var outputText: TextView
    private lateinit var chatIdInput: EditText
    private lateinit var messageInput: EditText
    private lateinit var galleryContainer: LinearLayout
    private var imageCapture: ImageCapture? = null
    private var selectedPhoto: File? = null
    private var pendingTimestamp: Long = 0L
    private var cameraExecutor: ExecutorService? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private val locationClient by lazy { LocationServices.getFusedLocationProviderClient(this) }
    private val galleryPicker = registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri == null) return@registerForActivityResult
        runCatching {
            selectedPhoto = Vault.importPhoto(this, uri)
            refreshGallery()
            outputText.text = "Выбрано из галереи: ${selectedPhoto?.name}"
        }.onFailure { showToast("Не удалось импортировать фото: ${it.message}") }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        cameraExecutor = Executors.newSingleThreadExecutor()
        buildUi()
        if (hasPermissions()) startCamera() else ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.CAMERA, Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION), permissionRequest)
        refreshGallery()
        checkCoreStatus()
    }

    override fun onDestroy() { cameraExecutor?.shutdown(); super.onDestroy() }

    private fun hasPermissions(): Boolean =
        ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED &&
        (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
         ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED)

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == permissionRequest && hasPermissions()) startCamera()
        else showToast("Для камеры и GPS нужны разрешения")
    }

    private fun buildUi() {
        val page = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(22), dp(18), dp(28))
            setBackgroundColor(Color.rgb(5, 9, 18))
        }

        val scroll = ScrollView(this).apply {
            isFillViewport = true
            addView(page)
        }

        val top = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(18), dp(18), dp(18))
            background = panelBackground(0xFF101C2C.toInt(), 0xFF00D98B.toInt(), 22)
        }
        top.addView(TextView(this).apply {
            text = "S A M U R A I   /   X10"
            textSize = 12f
            letterSpacing = 0.18f
            setTextColor(0xFF00E69A.toInt())
            typeface = Typeface.DEFAULT_BOLD
        })
        top.addView(TextView(this).apply {
            text = "COMMAND DECK"
            textSize = 30f
            setTextColor(Color.WHITE)
            typeface = Typeface.create("sans-serif-black", Typeface.NORMAL)
            setPadding(0, dp(7), 0, dp(3))
        })
        top.addView(TextView(this).apply {
            text = "Одна система. Локальный контроль. Подключённые каналы."
            textSize = 13f
            setTextColor(0xFF9AABBE.toInt())
        })
        statusText = TextView(this).apply {
            text = "SYSTEM / INITIALIZING"
            textSize = 12f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(0xFF07140F.toInt())
            setPadding(dp(11), dp(8), dp(11), dp(8))
            background = panelBackground(0xFF00E69A.toInt(), 0xFF00E69A.toInt(), 20)
        }
        top.addView(statusText, LinearLayout.LayoutParams(-2, -2).apply { topMargin = dp(16) })
        page.addView(top)

        page.addView(sectionHeading("01  /  COMMUNICATION"))
        val whatsAppCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(17), dp(18), dp(17))
            background = panelBackground(0xFF21121B.toInt(), 0xFF9C2948.toInt(), 20)
        }
        whatsAppCard.addView(TextView(this).apply {
            text = "WHATSAPP COMPANION"
            textSize = 11f
            letterSpacing = 0.14f
            setTextColor(0xFFFF8BA5.toInt())
            typeface = Typeface.DEFAULT_BOLD
        })
        whatsAppCard.addView(TextView(this).apply {
            text = "Message archive. Media vault. Status tools."
            textSize = 18f
            setTextColor(Color.WHITE)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(0, dp(7), 0, dp(5))
        })
        whatsAppCard.addView(TextView(this).apply {
            text = "Официальное приложение WhatsApp остаётся каналом отправки и звонков. SAMURAI хранит только данные, доступные Android и выбранные тобой экспорты."
            textSize = 12f
            setTextColor(0xFFC6B4BC.toInt())
        })
        whatsAppCard.addView(deckButton("ОТКРЫТЬ WHATSAPP COMMAND CENTER", 0xFF9C2948.toInt()) {
            runCatching {
                startActivity(android.content.Intent().setClassName(
                    this@MainActivity,
                    "com.samurai.whatsapp.MainActivity"
                ))
            }.onFailure { showToast("WhatsApp Hub не удалось открыть: ${it.message}") }
        }, LinearLayout.LayoutParams(-1, dp(52)).apply { topMargin = dp(14) })
        page.addView(whatsAppCard)

        page.addView(sectionHeading("02  /  REAL VISION"))
        val cameraCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), dp(14), dp(14), dp(14))
            background = panelBackground(0xFF101A27.toInt(), 0xFF263A50.toInt(), 18)
        }
        cameraCard.addView(TextView(this).apply {
            text = "CAMERA / GPS CAPTURE"
            textSize = 14f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.WHITE)
        })
        previewView = PreviewView(this).apply { scaleType = PreviewView.ScaleType.FILL_CENTER }
        cameraCard.addView(previewView, LinearLayout.LayoutParams(-1, dp(230)).apply { topMargin = dp(12) })
        cameraCard.addView(deckButton("СНЯТЬ ФОТО + GPS", 0xFF087B61.toInt()) { capturePhoto() })
        cameraCard.addView(deckButton("ИМПОРТИРОВАТЬ ИЗ ГАЛЕРЕИ", 0xFF1B344A.toInt()) { galleryPicker.launch("image/*") })
        page.addView(cameraCard)

        page.addView(sectionHeading("03  /  PRIVATE GALLERY"))
        galleryContainer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(12), dp(12), dp(12), dp(12))
            background = panelBackground(0xFF0D1622.toInt(), 0xFF263A50.toInt(), 16)
        }
        page.addView(galleryContainer)

        page.addView(sectionHeading("04  /  TELEGRAM BRIDGE"))
        val telegramCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), dp(14), dp(14), dp(14))
            background = panelBackground(0xFF101A27.toInt(), 0xFF263A50.toInt(), 18)
        }
        telegramCard.addView(deckButton("МОЙ TELEGRAM", 0xFF1B344A.toInt()) { loadMe() })
        telegramCard.addView(deckButton("ДИАЛОГИ", 0xFF1B344A.toInt()) { loadDialogs() })
        chatIdInput = EditText(this).apply {
            hint = "Chat ID, например -100..."
            setSingleLine(true)
            setTextColor(Color.WHITE)
            setHintTextColor(0xFF8191A3.toInt())
            setPadding(dp(12), dp(8), dp(12), dp(8))
            background = panelBackground(0xFF08111D.toInt(), 0xFF30465D.toInt(), 12)
        }
        telegramCard.addView(chatIdInput, LinearLayout.LayoutParams(-1, dp(52)).apply { topMargin = dp(8) })
        telegramCard.addView(deckButton("ЗАГРУЗИТЬ СООБЩЕНИЯ", 0xFF1B344A.toInt()) { loadMessages() })
        messageInput = EditText(this).apply {
            hint = "Сообщение..."
            setTextColor(Color.WHITE)
            setHintTextColor(0xFF8191A3.toInt())
            minLines = 3
            gravity = Gravity.TOP
            setPadding(dp(12), dp(10), dp(12), dp(10))
            background = panelBackground(0xFF08111D.toInt(), 0xFF30465D.toInt(), 12)
        }
        telegramCard.addView(messageInput, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8) })
        telegramCard.addView(deckButton("ОТПРАВИТЬ СООБЩЕНИЕ", 0xFF087B61.toInt()) { sendTelegramMessage() })
        telegramCard.addView(deckButton("ОТПРАВИТЬ ВЫБРАННОЕ ФОТО", 0xFF1B344A.toInt()) { sendSelectedPhoto() })
        page.addView(telegramCard)

        outputText = TextView(this).apply {
            text = "SYSTEM LOG / Ожидание команды."
            textSize = 12f
            setTextColor(0xFFB8C6D6.toInt())
            setPadding(dp(14), dp(14), dp(14), dp(14))
            background = panelBackground(0xFF080F19.toInt(), 0xFF263A50.toInt(), 14)
        }
        page.addView(sectionHeading("SYSTEM LOG"))
        page.addView(outputText)
        setContentView(scroll)
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun panelBackground(fill: Int, stroke: Int, radius: Int): GradientDrawable =
        GradientDrawable().apply {
            setColor(fill)
            cornerRadius = dp(radius).toFloat()
            setStroke(dp(1), stroke)
        }

    private fun sectionHeading(value: String): TextView = TextView(this).apply {
        text = value
        textSize = 11f
        letterSpacing = 0.12f
        typeface = Typeface.DEFAULT_BOLD
        setTextColor(0xFF00D991.toInt())
        setPadding(dp(3), dp(22), dp(3), dp(9))
    }

    private fun deckButton(label: String, color: Int, action: () -> Unit): Button =
        Button(this).apply {
            text = label
            textSize = 12f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.WHITE)
            background = panelBackground(color, color, 12)
            isAllCaps = false
            setOnClickListener { action() }
        }

    private fun startCamera() {
        val future = ProcessCameraProvider.getInstance(this)
        future.addListener({
            try {
                val provider = future.get()
                val preview = Preview.Builder().build().also { it.setSurfaceProvider(previewView.surfaceProvider) }
                imageCapture = ImageCapture.Builder().setJpegQuality(85).build()
                provider.unbindAll()
                provider.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, preview, imageCapture)
                statusText.text = "SamuraiOS: CAMERA ONLINE"
            } catch (e: Exception) { statusText.text = "Camera error: ${e.message}" }
        }, ContextCompat.getMainExecutor(this))
    }

    private fun capturePhoto() {
        val capture = imageCapture ?: run { showToast("Камера ещё не готова"); return }
        val file = Vault.createPhotoFile(this)
        pendingTimestamp = System.currentTimeMillis()
        capture.takePicture(ImageCapture.OutputFileOptions.Builder(file).build(), cameraExecutor!!, object : ImageCapture.OnImageSavedCallback {
            override fun onError(exception: ImageCaptureException) { file.delete(); mainHandler.post { showToast("Ошибка камеры: ${exception.message}") } }
            override fun onImageSaved(outputFileResults: ImageCapture.OutputFileResults) { fetchLocationAndSaveMetadata(file, pendingTimestamp) }
        })
    }

    private fun fetchLocationAndSaveMetadata(photo: File, timestamp: Long) {
        if (ActivityCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED && ActivityCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            Vault.saveMetadata(photo, null, null, null, timestamp); mainHandler.post { refreshGallery(); showToast("Фото сохранено, GPS без разрешения") }; return
        }
        locationClient.getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY, CancellationTokenSource().token)
            .addOnSuccessListener { location: Location? ->
                Vault.saveMetadata(photo, location?.latitude, location?.longitude, location?.accuracy, timestamp)
                mainHandler.post { refreshGallery(); outputText.text = if (location != null) "Сохранено: %.6f, %.6f ± %.1fm".format(location.latitude, location.longitude, location.accuracy) else "Сохранено без GPS fix" }
            }
            .addOnFailureListener { Vault.saveMetadata(photo, null, null, null, timestamp); mainHandler.post { refreshGallery(); showToast("Фото сохранено, GPS недоступен") } }
    }

    private fun refreshGallery() {
        galleryContainer.removeAllViews()
        val photos = Vault.listPhotos(this)
        if (photos.isEmpty()) { galleryContainer.addView(TextView(this).apply { text = "Пока нет фото"; setTextColor(Color.GRAY) }); return }
        photos.forEach { photo ->
            val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL; setPadding(0, 6, 0, 6) }
            val image = ImageView(this).apply { setImageURI(android.net.Uri.fromFile(photo)); scaleType = ImageView.ScaleType.CENTER_CROP }
            row.addView(image, LinearLayout.LayoutParams(180, 130))
            val meta = Vault.metadata(photo)
            val text = TextView(this).apply { text = if (meta?.has("latitude") == true && !meta.isNull("latitude")) "${photo.name}\nGPS: ${meta.optDouble("latitude")}, ${meta.optDouble("longitude")}\n± ${meta.optDouble("accuracyMeters", 0.0)} m" else photo.name + "\nGPS: нет fix"; setTextColor(Color.LTGRAY); setPadding(12, 0, 0, 0) }
            row.addView(text, LinearLayout.LayoutParams(0, -2, 1f))
            row.setOnClickListener { selectedPhoto = photo; outputText.text = "Выбрано: ${photo.name}" }
            galleryContainer.addView(row)
        }
    }

    private fun checkCoreStatus() = apiGet("/health") { result -> mainHandler.post { if (result.startsWith("ERROR:")) statusText.text = "Core: OFFLINE" else statusText.text = "Camera/Gallery + Core ONLINE"; outputText.text = result } }
    private fun loadMe() = apiGet("/api/telegram/me") { result -> mainHandler.post { outputText.text = result } }
    private fun loadDialogs() = apiGet("/api/telegram/dialogs?limit=20") { result -> mainHandler.post { outputText.text = result } }

    private fun loadMessages() {
        val chatId = chatIdInput.text.toString().trim()
        if (chatId.isEmpty()) { showToast("Введите Chat ID"); return }
        apiGet("/api/telegram/messages?chatId=${encodeUrl(chatId)}&limit=30") { result -> mainHandler.post { outputText.text = result } }
    }

    private fun sendTelegramMessage() {
        val chatId = chatIdInput.text.toString().trim(); val message = messageInput.text.toString().trim()
        if (chatId.isEmpty() || message.isEmpty()) { showToast("Нужны Chat ID и сообщение"); return }
        apiPost("/api/telegram/send", "{\"chatId\":\"${jsonEscape(chatId)}\",\"message\":\"${jsonEscape(message)}\"}") { result -> mainHandler.post { outputText.text = result; if (!result.startsWith("ERROR:")) messageInput.setText("") } }
    }

    private fun sendSelectedPhoto() {
        val photo = selectedPhoto ?: run { showToast("Сначала выберите фото"); return }
        val chatId = chatIdInput.text.toString().trim(); if (chatId.isEmpty()) { showToast("Введите Chat ID"); return }
        outputText.text = "Подготовка фото..."
        thread {
            try {
                val bytes = photo.readBytes(); val base64 = Base64.encodeToString(bytes, Base64.NO_WRAP); val meta = Vault.metadata(photo)
                val caption = if (meta != null) "SamuraiOS | ${meta.optDouble("latitude", Double.NaN)}, ${meta.optDouble("longitude", Double.NaN)} | ±${meta.optDouble("accuracyMeters", 0.0)}m" else "SamuraiOS | ${photo.name}"
                val latitude = meta?.takeIf { !it.isNull("latitude") }?.optDouble("latitude")
                val longitude = meta?.takeIf { !it.isNull("longitude") }?.optDouble("longitude")
                val json = "{\"chatId\":\"${jsonEscape(chatId)}\",\"fileName\":\"${jsonEscape(photo.name)}\",\"caption\":\"${jsonEscape(caption)}\",\"base64\":\"$base64\",\"latitude\":" + (latitude?.toString() ?: "null") + ",\"longitude\":" + (longitude?.toString() ?: "null") + "}"
                apiPost("/api/telegram/send-photo", json) { result -> mainHandler.post { outputText.text = result } }
            } catch (e: Exception) { mainHandler.post { outputText.text = "ERROR: ${e.javaClass.simpleName}: ${e.message}" } }
        }
    }

    private fun apiHeaders(connection: HttpURLConnection) {
        connection.setRequestProperty("Accept", "application/json")
        connection.setRequestProperty("X-Request-ID", UUID.randomUUID().toString())
        if (coreApiKey.isNotEmpty()) connection.setRequestProperty("X-API-Key", coreApiKey)
    }

    private fun apiGet(path: String, callback: (String) -> Unit) {
        thread {
            var connection: HttpURLConnection? = null
            try {
                connection = (URL(coreUrl + path).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"; connectTimeout = 5000; readTimeout = 10000; useCaches = false
                    apiHeaders(this)
                }
                val code = connection.responseCode; val stream = if (code in 200..299) connection.inputStream else connection.errorStream; val body = stream?.bufferedReader()?.use { it.readText() } ?: ""
                callback(if (code in 200..299) body else "ERROR: HTTP $code\n$body")
            } catch (e: Exception) { callback("ERROR: ${e.javaClass.simpleName}: ${e.message}") } finally { connection?.disconnect() }
        }
    }

    private fun apiPost(path: String, json: String, callback: (String) -> Unit) {
        thread {
            var connection: HttpURLConnection? = null
            try {
                connection = (URL(coreUrl + path).openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"; connectTimeout = 5000; readTimeout = 30000; useCaches = false; doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                    apiHeaders(this)
                }
                connection.outputStream.use { output: OutputStream -> output.write(json.toByteArray(Charsets.UTF_8)); output.flush() }
                val code = connection.responseCode; val stream = if (code in 200..299) connection.inputStream else connection.errorStream; val body = stream?.bufferedReader()?.use { it.readText() } ?: ""
                callback(if (code in 200..299) body else "ERROR: HTTP $code\n$body")
            } catch (e: Exception) { callback("ERROR: ${e.javaClass.simpleName}: ${e.message}") } finally { connection?.disconnect() }
        }
    }

    private fun jsonEscape(value: String): String = value.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n").replace("\r", "\\r").replace("\t", "\\t")
    private fun encodeUrl(value: String): String = URLEncoder.encode(value, "UTF-8")
    private fun showToast(message: String) = mainHandler.post { Toast.makeText(this, message, Toast.LENGTH_SHORT).show() }
}
