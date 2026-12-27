package com.samuraios.app

import android.app.AlertDialog
import android.content.Intent
import android.os.Bundle
import android.speech.RecognizerIntent
import android.view.View
import android.widget.*
import androidx.activity.ComponentActivity
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

class EngineTaskConsoleActivity : ComponentActivity() {
    private val io = Executors.newSingleThreadExecutor()
    private lateinit var status: TextView
    private lateinit var name: EditText
    private lateinit var goal: EditText
    private lateinit var startUrl: EditText
    private lateinit var successText: EditText
    private lateinit var failureText: EditText
    private lateinit var consent: CheckBox
    private lateinit var taskId: EditText
    private lateinit var output: TextView
    private lateinit var createButton: Button
    private lateinit var planButton: Button
    private lateinit var runButton: Button
    private val prefs by lazy { getSharedPreferences("samurai_task_console", 0) }
    private fun dp(v:Int)=(v*resources.displayMetrics.density).toInt()
    private fun selectedTypeface():android.graphics.Typeface {
        val family=getSharedPreferences("samurai_launcher",0).getString("font_family","DEFAULT")
        val base=when(family) {
            "SANS" -> android.graphics.Typeface.create("sans-serif",android.graphics.Typeface.NORMAL)
            "SANS_MEDIUM" -> android.graphics.Typeface.create("sans-serif-medium",android.graphics.Typeface.NORMAL)
            "CONDENSED" -> android.graphics.Typeface.create("sans-serif-condensed",android.graphics.Typeface.NORMAL)
            "SERIF" -> android.graphics.Typeface.create("serif",android.graphics.Typeface.NORMAL)
            "MONOSPACE" -> android.graphics.Typeface.create("monospace",android.graphics.Typeface.NORMAL)
            "CASUAL" -> android.graphics.Typeface.create("casual",android.graphics.Typeface.NORMAL)
            "CURSIVE" -> android.graphics.Typeface.create("cursive",android.graphics.Typeface.NORMAL)
            else -> android.graphics.Typeface.DEFAULT
        }
        return base
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val cfg=EngineConnectionConfig.load(this)
        val root=LinearLayout(this).apply {
            orientation=LinearLayout.VERTICAL
            setPadding(dp(18),dp(16),dp(18),dp(16))
            setBackgroundColor(0xFF080E1B.toInt())
        }
        root.addView(TextView(this).apply {
            text="SAMURAI / TASK CONSOLE"; textSize=21f; setTextColor(0xFFF1F5FF.toInt())
        })
        status=TextView(this).apply {
            text=if(cfg.baseUrl.isBlank()) "ENGINE URL NOT CONFIGURED" else cfg.baseUrl
            textSize=11f; setTextColor(0xFF7ECFFF.toInt()); setPadding(0,dp(6),0,dp(12))
        }
        root.addView(status)
        val scroll=ScrollView(this)
        val body=LinearLayout(this).apply { orientation=LinearLayout.VERTICAL }
        fun field(hintText:String, value:String="", multi:Boolean=false):EditText {
            return EditText(this).apply {
                hint=hintText
                val prefKey="form:"+hintText
                setText(prefs.getString(prefKey,value) ?: value)
                textSize=14f; typeface=selectedTypeface(); setTextColor(0xFFF1F5FF.toInt())
                setHintTextColor(0xFF8C9BB5.toInt())
                setPadding(dp(12),dp(10),dp(12),dp(10))
                setBackgroundColor(0xFF17243A.toInt())
                addTextChangedListener(object: android.text.TextWatcher {
                    override fun beforeTextChanged(s:CharSequence?,start:Int,count:Int,after:Int) {}
                    override fun onTextChanged(s:CharSequence?,start:Int,before:Int,count:Int) {
                        prefs.edit().putString(prefKey,s?.toString().orEmpty()).apply()
                    }
                    override fun afterTextChanged(s:android.text.Editable?) {}
                })
                if(multi){minLines=3; maxLines=6}
                else {isSingleLine=true}
                body.addView(this,LinearLayout.LayoutParams(-1,-2).apply { bottomMargin=dp(8) })
            }
        }
        name=field("Название задачи", "Новая задача")
        goal=field("Цель обычным языком (не менее 10 символов)", getSharedPreferences("samurai_launcher",0).getString("voice_draft","") ?: "", true)
        body.addView(Button(this).apply {
            text="🎙 ГОЛОСОВОЙ ВВОД ЦЕЛИ"; typeface=selectedTypeface(); isAllCaps=false
            setOnClickListener {
                val intent=Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL,RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE,"ru-RU")
                    putExtra(RecognizerIntent.EXTRA_PROMPT,"Продиктуйте цель задачи")
                }
                try { startActivityForResult(intent,7201) }
                catch(_:Exception) { Toast.makeText(this@EngineTaskConsoleActivity,"Нет доступного сервиса распознавания речи",Toast.LENGTH_LONG).show() }
            }
        })
        startUrl=field("Начальный HTTPS URL")
        successText=field("Успех: точный текст или фрагмент URL", "TASK_DONE")
        failureText=field("Неудача: точный текст или фрагмент URL", "TASK_FAILED")
        consent=CheckBox(this).apply {
            text="Разрешаю передавать структуру открытой страницы AI-модели для планирования и выполнения"
            isChecked=prefs.getBoolean("allow_page_context_to_llm",false)
            setTextColor(0xFFFFD18B.toInt()); textSize=12f
            setOnCheckedChangeListener { _, checked ->
                prefs.edit().putBoolean("allow_page_context_to_llm",checked).apply()
            }
        }
        body.addView(consent)
        body.addView(TextView(this).apply {
            text="По умолчанию будет создан dry-run. Для реального браузерного выполнения нужно отдельное явное согласие. Пароли и токены в текст задачи не вставлять."
            setTextColor(0xFF9EABC1.toInt()); textSize=11f; setPadding(0,dp(5),0,dp(12))
        })
        createButton=Button(this).apply { text="1 · СОЗДАТЬ ЗАДАЧУ И ПОСТРОИТЬ ПЛАН"; typeface=selectedTypeface(); isAllCaps=false }
        planButton=Button(this).apply { text="2 · ПОВТОРИТЬ ПОСТРОЕНИЕ ПЛАНА"; typeface=selectedTypeface(); isAllCaps=false }
        runButton=Button(this).apply { text="3 · ЗАПУСТИТЬ ВЫПОЛНЕНИЕ"; typeface=selectedTypeface(); isAllCaps=false }
        body.addView(createButton); body.addView(planButton); body.addView(runButton)
        taskId=field("Task ID (заполняется после создания)",prefs.getString("task_id","") ?: "")
        body.addView(Button(this).apply {
            text="ОТКРЫТЬ ЭТУ ЗАДАЧУ ВО ВСТРОЕННОМ БРАУЗЕРЕ"
            typeface=selectedTypeface(); isAllCaps=false
            setOnClickListener {
                val url=startUrl.text.toString().trim()
                val id=taskId.text.toString().trim()
                startActivity(Intent(this@EngineTaskConsoleActivity, SamuraiEmbeddedBrowserActivity::class.java).apply {
                    putExtra(SamuraiEmbeddedBrowserActivity.EXTRA_URL, url)
                    putExtra(SamuraiEmbeddedBrowserActivity.EXTRA_TASK_ID, id)
                })
            }
        })
        body.addView(Button(this).apply { text="ОБНОВИТЬ СТАТУС / СОБЫТИЯ"; typeface=selectedTypeface(); isAllCaps=false
            setOnClickListener { inspectTask() } })
        output=TextView(this).apply {
            text="Результаты API появятся здесь."; textSize=12f; setTextColor(0xFFD8E2F3.toInt())
            setPadding(0,dp(12),0,dp(12))
        }
        body.addView(output)
        scroll.addView(body); root.addView(scroll,LinearLayout.LayoutParams(-1,0,1f))
        setContentView(root)
        createButton.setOnClickListener { createAndPlan() }
        planButton.setOnClickListener { planTask() }
        runButton.setOnClickListener {
            AlertDialog.Builder(this).setTitle("Подтвердить запуск")
                .setMessage(if(consent.isChecked) "Запустить реальное выполнение? Страница будет передаваться AI-модели согласно согласию." else "Запустить dry-run? Действия на сайте выполняться не будут.")
                .setNegativeButton("Отмена",null).setPositiveButton("Запустить") { _,_ -> runTask() }.show()
        }
        if(cfg.baseUrl.isBlank()) setEnabled(false)
    }

    private fun setEnabled(enabled:Boolean) {
        createButton.isEnabled=enabled; planButton.isEnabled=enabled; runButton.isEnabled=enabled
    }
    private fun config():EngineConnection {
        val c=EngineConnectionConfig.load(this)
        require(EngineConnectionConfig.isAllowedBaseUrl(c.baseUrl) && c.apiToken.length>=24) {
            "Сначала настрой HTTPS URL или локальный Engine URL и API token на вкладке ENGINE."
        }
        return c
    }
    private fun call(method:String,path:String,body:JSONObject?=null):String {
        val c=config()
        val conn=(URL(c.baseUrl.trimEnd('/')+path).openConnection() as HttpURLConnection).apply {
            requestMethod=method; connectTimeout=8000; readTimeout=20000
            instanceFollowRedirects=false; doInput=true
            setRequestProperty("Accept","application/json")
            setRequestProperty("Authorization","Bearer "+c.apiToken)
            setRequestProperty("Cache-Control","no-store")
            if(body!=null){doOutput=true;setRequestProperty("Content-Type","application/json; charset=utf-8")}
        }
        try {
            if(body!=null) conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val code=conn.responseCode
            val stream=if(code in 200..299) conn.inputStream else conn.errorStream
            val text=stream?.bufferedReader()?.use{it.readText()} ?: ""
            if(code !in 200..299) throw IllegalStateException("HTTP $code: $text")
            return text
        } finally { conn.disconnect() }
    }
    private fun work(label:String, block:()->String) {
        setEnabled(false); status.text=label
        io.execute {
            val result=runCatching(block).fold({ "SUCCESS\n"+it },{ "ERROR\n"+(it.message ?: it.javaClass.simpleName) })
            runOnUiThread { output.text=result; status.text=if(result.startsWith("SUCCESS")) "API OPERATION COMPLETE" else "API OPERATION FAILED"; setEnabled(true) }
        }
    }
    private fun createAndPlan() {
        val g=goal.text.toString().trim(); val url=startUrl.text.toString().trim()
        if(g.length<10 || !url.startsWith("https://")) { output.text="Нужны цель (от 10 символов) и HTTPS URL."; return }
        val a=successText.text.toString().trim(); val b=failureText.text.toString().trim()
        if(a.isBlank() || b.isBlank() || a.equals(b,true)) { output.text="Укажи разные критерии успеха и неудачи."; return }
        val payload=JSONObject()
            .put("name",name.text.toString().trim().ifBlank{"Новая задача"})
            .put("direction","website_automation").put("goal",g)
            .put("start_url",url).put("reference_urls",org.json.JSONArray())
            .put("allowed_domains",org.json.JSONArray())
            .put("outcome_a",JSONObject().put("kind","text_contains").put("value",a).put("description","Успешный результат"))
            .put("outcome_b",JSONObject().put("kind","text_contains").put("value",b).put("description","Неуспешный результат"))
            .put("run_mode",if(consent.isChecked)"safe_autonomous" else "dry_run")
            .put("max_actions",15).put("store_screenshots",false)
            .put("allow_page_context_to_llm",consent.isChecked)
            .put("event_forwarding_consent",false)
        work("CREATING TASK + PLANNING") {
            val created=JSONObject(call("POST","/api/tasks",payload))
            val id=created.getString("id")
            prefs.edit().putString("task_id",id).apply()
            runOnUiThread { taskId.setText(id) }
            val planned=JSONObject(call("POST","/api/tasks/$id/plan"))
            "Task ID: $id\nStatus: "+planned.optString("status")+"\n"+planned.optJSONObject("plan")?.optString("summary").orEmpty()
        }
    }
    private fun planTask() {
        val id=taskId.text.toString().trim()
        if(id.isBlank()){output.text="Нет Task ID.";return}
        work("BUILDING PLAN") {
            val p=JSONObject(call("POST","/api/tasks/$id/plan"))
            "Task ID: $id\nStatus: "+p.optString("status")+"\n"+p.optJSONObject("plan")?.optString("summary").orEmpty()
        }
    }
    private fun runTask() {
        val id=taskId.text.toString().trim()
        if(id.isBlank()){output.text="Нет Task ID.";return}
        work("STARTING TASK") {
            val r=JSONObject(call("POST","/api/tasks/$id/run"))
            "Task ID: "+r.optString("task_id")+"\nStatus: "+r.optString("status")
        }
    }
    private fun inspectTask() {
        val id=taskId.text.toString().trim()
        if(id.isBlank()){output.text="Нет Task ID.";return}
        work("LOADING TASK STATE") {
            val task=JSONObject(call("GET","/api/tasks/$id"))
            val events=call("GET","/api/tasks/$id/events")
            "TASK\n"+task.toString(2)+"\n\nEVENTS\n"+events
        }
    }
    @Deprecated("Deprecated by Android; retained for speech recognition result")
    override fun onActivityResult(requestCode:Int,resultCode:Int,data:Intent?) {
        super.onActivityResult(requestCode,resultCode,data)
        if(requestCode==7201 && resultCode==RESULT_OK) {
            val spoken=data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull().orEmpty()
            if(spoken.isNotBlank()) {
                goal.setText(spoken)
                getSharedPreferences("samurai_launcher",0).edit().putString("voice_draft",spoken).apply()
            }
        }
    }
    override fun onDestroy(){io.shutdownNow();super.onDestroy()}
}
