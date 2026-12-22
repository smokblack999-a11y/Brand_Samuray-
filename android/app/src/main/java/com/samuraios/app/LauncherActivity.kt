package com.samuraios.app

import android.app.AlertDialog
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.*
import androidx.activity.ComponentActivity
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

class LauncherActivity : ComponentActivity() {
    private val io = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private lateinit var content: LinearLayout
    private lateinit var headerStatus: TextView
    private var page = "HOME"
    private var health = JSONObject()
    private var tasks = JSONArray()
    private var healthText = "ENGINE NOT CHECKED"

    private data class C(val bg:Int,val panel:Int,val raised:Int,val accent:Int,val text:Int,val muted:Int)
    private fun c(): C = when (getSharedPreferences("samurai_launcher",0).getString("theme","OBSIDIAN")) {
        "VIOLET" -> C(Color.rgb(12,8,25),Color.rgb(25,16,43),Color.rgb(39,24,62),Color.rgb(180,125,255),Color.rgb(247,242,255),Color.rgb(160,147,181))
        "CRIMSON" -> C(Color.rgb(20,7,16),Color.rgb(37,13,28),Color.rgb(53,18,37),Color.rgb(255,91,119),Color.rgb(255,242,244),Color.rgb(180,145,155))
        else -> C(Color.rgb(6,11,23),Color.rgb(13,21,39),Color.rgb(20,31,54),Color.rgb(65,190,255),Color.rgb(240,246,255),Color.rgb(139,157,184))
    }
    private fun dp(v:Int)= (v*resources.displayMetrics.density).toInt()
    private fun bg(color:Int,stroke:Int=Color.TRANSPARENT)=GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(color,color)).apply{cornerRadius=dp(17).toFloat();setStroke(dp(1),stroke)}
    private fun txt(s:String,size:Float,color:Int,bold:Boolean=false)=TextView(this).apply{text=s;textSize=size;setTextColor(color);if(bold)setTypeface(typeface,Typeface.BOLD)}
    private fun button(s:String,fn:()->Unit)=Button(this).apply{text=s;textSize=11f;isAllCaps=false;setTextColor(c().text);background=bg(c().raised,c().accent);setOnClickListener{fn()}}
    override fun onCreate(savedInstanceState:Bundle?){super.onCreate(savedInstanceState);render();refresh()}
    override fun onDestroy(){io.shutdownNow();super.onDestroy()}

    private fun render(){
        val p=c()
        val root=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(dp(17),dp(17),dp(17),dp(9));setBackgroundColor(p.bg)}
        val head=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL}
        val brand=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL}
        brand.addView(txt("SAMURAI",24f,p.text,true));brand.addView(txt("X10  /  COMMAND DECK",10f,p.accent,true))
        head.addView(brand,LinearLayout.LayoutParams(0,-2,1f))
        headerStatus=txt(healthText,9f,p.muted,true);head.addView(headerStatus)
        root.addView(head)
        root.addView(View(this).apply{setBackgroundColor(p.raised)},LinearLayout.LayoutParams(-1,dp(1)).apply{topMargin=dp(14);bottomMargin=dp(14)})
        content=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL}
        root.addView(ScrollView(this).apply{isFillViewport=true;addView(content)},LinearLayout.LayoutParams(-1,0,1f))
        val nav=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL}
        listOf("HOME","ENGINE","DEVICE","STYLE").forEach{tab->nav.addView(button(tab){page=tab;render()},LinearLayout.LayoutParams(0,dp(47),1f).apply{marginEnd=dp(4)})}
        root.addView(nav);setContentView(root)
        when(page){"ENGINE"->enginePage();"DEVICE"->devicePage();"STYLE"->stylePage();else->homePage()}
    }
    private fun heading(k:String,t:String,d:String){
        val p=c();content.addView(txt(k,10f,p.accent,true));content.addView(txt(t,31f,p.text,true).apply{setPadding(0,dp(7),0,dp(5))});content.addView(txt(d,13f,p.muted).apply{setPadding(0,0,0,dp(17))})
    }
    private fun card(title:String,detail:String,tag:String,fn:(()->Unit)?=null){
        val p=c();val box=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(dp(15),dp(14),dp(15),dp(14));background=bg(p.panel,p.raised);if(fn!=null)setOnClickListener{fn()}}
        val row=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL}
        row.addView(txt(title,16f,p.text,true),LinearLayout.LayoutParams(0,-2,1f));row.addView(txt(tag,9f,p.accent,true));box.addView(row)
        box.addView(txt(detail,12f,p.muted).apply{setPadding(0,dp(7),0,0)})
        content.addView(box,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(9)})
    }
    private fun homePage(){
        val p=c();heading("AUTONOMOUS OPERATING SYSTEM","COMMAND\nCENTER","Управление движком, Android и рабочими модулями.")
        val hero=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(dp(17),dp(17),dp(17),dp(17));background=bg(p.raised,p.accent)}
        hero.addView(txt("X10THINK",11f,p.accent,true));hero.addView(txt("Think. Verify. Execute.",22f,p.text,true).apply{setPadding(0,dp(8),0,dp(5))})
        hero.addView(txt("Статусы поступают из Engine API. Интерфейс не подменяет состояние сервера.",12f,p.muted))
        hero.addView(button("OPEN ENGINE  →"){page="ENGINE";render()},LinearLayout.LayoutParams(-2,dp(45)).apply{topMargin=dp(14)})
        content.addView(hero,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(13)})
        card("AUTONOMOUS ENGINE",healthText,if(health.optBoolean("ok"))"HTTP CHECK" else "UNKNOWN"){page="ENGINE";render()}
        val d=DeviceAgentConfig.load(this)
        card("ANDROID DEVICE AGENT","Endpoint: "+if(d.baseUrl.isBlank())"not configured" else "configured"+" · observe "+if(d.observationsEnabled)"ON" else "OFF"+" · execute "+if(d.executionEnabled)"ON" else "OFF","DEVICE"){page="DEVICE";render()}
        card("LEGACY TOOLS","Камера, локальная галерея и Telegram из прежнего экрана.","OPEN"){startActivity(Intent(this,MainActivity::class.java))}
    }
    private fun enginePage(){
        val p=c();val cfg=EngineConnectionConfig.load(this)
        heading("RUNTIME / API","ENGINE","Подключение к реальному SAMURAI Autonomous Engine.")
        card("CONNECTION",if(cfg.baseUrl.isBlank())"HTTPS endpoint не настроен." else cfg.baseUrl,if(cfg.apiToken.isBlank())"TOKEN MISSING" else "TOKEN STORED")
        content.addView(button("CONFIGURE ENGINE URL + API TOKEN"){engineDialog()},LinearLayout.LayoutParams(-1,dp(47)).apply{bottomMargin=dp(7)})
        content.addView(button("REFRESH ENGINE + TASKS"){refresh()},LinearLayout.LayoutParams(-1,dp(47)).apply{bottomMargin=dp(12)})
        card("HEALTH",healthText,if(health.optBoolean("ok"))"HTTP OK" else "UNKNOWN")
        if(health.length()>0){card("PLANNER",if(health.optBoolean("planner_configured"))"Configured" else "Not configured","LIVE");card("BROWSER",health.optString("browser","Not reported"),"LIVE")}
        content.addView(txt("TASK QUEUE",10f,p.accent,true).apply{setPadding(0,dp(8),0,dp(9))})
        if(cfg.apiToken.isBlank())content.addView(txt("Сохрани основной API token, чтобы загрузить задачи.",13f,p.muted))
        else if(tasks.length()==0)content.addView(txt("Задачи не загружены или список пуст.",13f,p.muted))
        else for(i in 0 until minOf(tasks.length(),25)){val t=tasks.optJSONObject(i)?:continue;card(t.optString("name","Untitled"),"ID: "+t.optString("id")+"\nStatus: "+t.optString("status"),t.optString("status","?").uppercase())}
    }
    private fun devicePage(){
        val p=c();val d=DeviceAgentConfig.load(this)
        heading("ANDROID / ACCESSIBILITY","DEVICE AGENT","Отдельный канал устройства. Наблюдение и выполнение независимы.")
        card("DEVICE ID",d.deviceId,"LOCAL");card("ENGINE",if(d.baseUrl.isBlank())"HTTPS endpoint not configured" else d.baseUrl,"HTTPS")
        card("OBSERVATION",if(d.observationsEnabled)"Enabled" else "Disabled",if(d.observationsEnabled)"ON" else "OFF")
        card("COMMAND EXECUTION",if(d.executionEnabled)"Enabled" else "Disabled",if(d.executionEnabled)"ON" else "OFF")
        content.addView(button("CONFIGURE DEVICE AGENT"){deviceDialog()},LinearLayout.LayoutParams(-1,dp(47)).apply{bottomMargin=dp(7)})
        content.addView(button("ANDROID ACCESSIBILITY SETTINGS"){startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))},LinearLayout.LayoutParams(-1,dp(47)))
        content.addView(txt("Для первого запуска оставь оба переключателя OFF.",12f,p.muted).apply{setPadding(0,dp(12),0,0)})
    }
    private fun stylePage(){
        val p=c();heading("PERSONALIZATION","VISUAL MODE","Три глубокие цветовые схемы. Выбор сохраняется локально.")
        listOf("OBSIDIAN" to "Graphite / electric blue","VIOLET" to "Deep violet / cyan","CRIMSON" to "Dark burgundy / red").forEach{(id,desc)->
            val box=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(dp(15),dp(14),dp(15),dp(14));background=bg(p.panel,p.raised);setOnClickListener{getSharedPreferences("samurai_launcher",0).edit().putString("theme",id).apply();render()}}
            box.addView(txt(id,16f,p.text,true));box.addView(txt(desc,11f,p.muted));content.addView(box,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(9)})
        }
    }
    private fun engineDialog(){
        val old=EngineConnectionConfig.load(this);val form=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(dp(20),dp(8),dp(20),0)}
        val url=EditText(this).apply{hint="https://engine.example";setSingleLine(true);setText(old.baseUrl);inputType=InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI}
        val token=EditText(this).apply{hint="SAMURAI_API_TOKEN";setSingleLine(true);setText(old.apiToken);inputType=InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD}
        form.addView(url);form.addView(token)
        AlertDialog.Builder(this).setTitle("Engine connection").setView(form).setNegativeButton("Cancel",null).setPositiveButton("Save"){_,_->runCatching{EngineConnectionConfig.save(this,EngineConnection(url.text.toString().trim(),token.text.toString()))}.onSuccess{toast("Engine settings saved");refresh();page="ENGINE";render()}.onFailure{toast("Error: "+it.message)}}.show()
    }
    private fun deviceDialog(){
        val old=DeviceAgentConfig.load(this);val form=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(dp(20),dp(8),dp(20),0)}
        val url=EditText(this).apply{hint="https://engine.example";setSingleLine(true);setText(old.baseUrl);inputType=InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI}
        val token=EditText(this).apply{hint="SAMURAI_DEVICE_AGENT_TOKEN";setSingleLine(true);setText(old.token);inputType=InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD}
        val observe=Switch(this).apply{text="Send accessibility tree";isChecked=old.observationsEnabled}
        val execute=Switch(this).apply{text="Receive device commands";isChecked=old.executionEnabled}
        form.addView(txt("Device token is separate from the main API token.",12f,c().muted));form.addView(url);form.addView(token);form.addView(observe);form.addView(execute)
        AlertDialog.Builder(this).setTitle("Device Agent").setView(form).setNegativeButton("Cancel",null).setPositiveButton("Save"){_,_->runCatching{DeviceAgentConfig.save(this,old.copy(baseUrl=url.text.toString().trim().trimEnd('/'),token=token.text.toString(),observationsEnabled=observe.isChecked,executionEnabled=execute.isChecked))}.onSuccess{toast("Device settings saved");page="DEVICE";render()}.onFailure{toast("Error: "+it.message)}}.show()
    }
    private fun refresh(){
        val cfg=EngineConnectionConfig.load(this)
        if(cfg.baseUrl.isBlank()){healthText="ENGINE URL NOT SET";health=JSONObject();tasks=JSONArray();if(::headerStatus.isInitialized)headerStatus.text=healthText;return}
        healthText="CHECKING ENGINE";if(::headerStatus.isInitialized)headerStatus.text=healthText
        io.execute{
            var h=JSONObject();var list=JSONArray();var msg="ENGINE UNREACHABLE"
            try{h=JSONObject(request(cfg.baseUrl,"/api/health",null));msg=if(h.optBoolean("ok"))"ENGINE HTTP OK · v"+h.optString("version","?") else "HEALTH INVALID";if(cfg.apiToken.isNotBlank())list=JSONArray(request(cfg.baseUrl,"/api/tasks",cfg.apiToken))else msg+=" · API TOKEN MISSING"}catch(e:Exception){msg="ENGINE ERROR · "+(e.message?:e.javaClass.simpleName)}
            val fh=h;val fl=list;val fm=msg;main.post{health=fh;tasks=fl;healthText=fm;if(::headerStatus.isInitialized)render()}
        }
    }
    private fun request(base:String,path:String,token:String?):String{
        val con=(URL(base.trimEnd('/')+path).openConnection() as HttpURLConnection).apply{requestMethod="GET";connectTimeout=5000;readTimeout=8000;instanceFollowRedirects=false;useCaches=false;setRequestProperty("Accept","application/json");setRequestProperty("Cache-Control","no-store");if(!token.isNullOrBlank())setRequestProperty("Authorization","Bearer "+token)}
        try{val code=con.responseCode;if(code !in 200..299)throw IllegalStateException("HTTP "+code);return con.inputStream.bufferedReader().use{it.readText()}}finally{con.disconnect()}
    }
    private fun toast(s:String)=Toast.makeText(this,s,Toast.LENGTH_SHORT).show()
}
