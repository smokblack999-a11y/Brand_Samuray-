package com.samuraios.app

import android.app.AlertDialog
import android.content.Intent
import android.graphics.Color
import android.media.AudioManager
import android.media.ToneGenerator
import android.graphics.Typeface
import android.graphics.BitmapFactory
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.LayerDrawable
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.speech.RecognizerIntent
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.*
import androidx.activity.ComponentActivity
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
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
    private val soundGenerator by lazy { ToneGenerator(AudioManager.STREAM_SYSTEM, 72) }
    private val depthViews=mutableListOf<DeckDepthIconView>()
    private fun depthIcon(kind:DeckDepthIconView.Kind,packOverride:String?=null):DeckDepthIconView {
        val view=DeckDepthIconView(this,kind,packOverride,c().accent)
        depthViews.add(view)
        if(lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)) view.onResume()
        return view
    }

    private fun playUiSound(kind:String="CLICK", force:Boolean=false) {
        val prefs=getSharedPreferences("samurai_launcher",0)
        if(!force && !prefs.getBoolean("sound_fx_enabled",true)) return
        val volume=prefs.getInt("sound_fx_volume",62).coerceIn(0,100)
        if(volume==0) return
        val tone=when(kind) {
            "NAV" -> ToneGenerator.TONE_PROP_ACK
            "SUCCESS" -> ToneGenerator.TONE_PROP_PROMPT
            "ALERT" -> ToneGenerator.TONE_PROP_NACK
            "BOOT" -> ToneGenerator.TONE_PROP_BEEP2
            else -> ToneGenerator.TONE_PROP_BEEP
        }
        runCatching { soundGenerator.stopTone(); soundGenerator.startTone(tone,(35+volume*0.75f).toInt()) }
    }

    private data class C(val bg:Int,val panel:Int,val raised:Int,val accent:Int,val text:Int,val muted:Int)

    private data class QuickIcon(val id:String,val ru:String,val en:String,val tag:String,val kind:DeckDepthIconView.Kind)
    private fun quickIcons() = listOf(
        QuickIcon("ENGINE", "Движок", "Engine", "RUNTIME", DeckDepthIconView.Kind.ENGINE),
        QuickIcon("DEVICE", "Устройство", "Device", "ANDROID", DeckDepthIconView.Kind.DEVICE)
    )
    private fun quickIconOrder(prefs:android.content.SharedPreferences):List<String> {
        val valid=quickIcons().map{it.id}
        val saved=prefs.getString("quick_icon_order","")?.split(",")?.filter{it in valid}.orEmpty()
        return (saved+valid).distinct()
    }
    private fun premiumCoverFrame(p:C):LayerDrawable {
        val prefs=getSharedPreferences("samurai_launcher",0)
        val style=prefs.getString("cover_frame_style","FORGED") ?: "FORGED"
        val weight=prefs.getInt("cover_frame_weight",3).coerceIn(1,6)
        val inset=dp((weight+2).coerceAtLeast(3))
        val outer=GradientDrawable().apply {
            cornerRadius=dp(25).toFloat()
            setColor(Color.TRANSPARENT)
            when(style) {
                "AURORA" -> setStroke(dp(weight),p.accent)
                "CORNER" -> setStroke(dp(1),0x00FFFFFF)
                "ROYAL" -> setStroke(dp(weight+1),0xFFFFD78A.toInt())
                else -> setStroke(dp(weight),p.accent)
            }
        }
        val mid=GradientDrawable().apply {
            cornerRadius=dp(22).toFloat()
            setColor(Color.TRANSPARENT)
            when(style) {
                "AURORA" -> setStroke(dp(2),0xAA71F6F0.toInt())
                "CORNER" -> setStroke(dp(1),p.accent)
                "ROYAL" -> setStroke(dp(1),0xCCFFF0C2.toInt())
                else -> setStroke(dp(2),0xCCB7D8E8.toInt())
            }
        }
        val inner=GradientDrawable().apply {
            cornerRadius=dp(19).toFloat()
            setColor(Color.TRANSPARENT)
            setStroke(dp(1),if(style=="ROYAL") 0x88D69B43.toInt() else 0x88FFFFFF.toInt())
        }
        val layers=when(style) {
            "CORNER" -> arrayOf<android.graphics.drawable.Drawable>(
                android.graphics.drawable.InsetDrawable(outer,dp(4)),
                android.graphics.drawable.InsetDrawable(mid,dp(9))
            )
            "AURORA" -> arrayOf<android.graphics.drawable.Drawable>(
                outer,android.graphics.drawable.InsetDrawable(mid,dp(3)),
                android.graphics.drawable.InsetDrawable(inner,dp(8))
            )
            "ROYAL" -> arrayOf<android.graphics.drawable.Drawable>(
                outer,android.graphics.drawable.InsetDrawable(mid,dp(4)),
                android.graphics.drawable.InsetDrawable(inner,dp(8))
            )
            else -> arrayOf<android.graphics.drawable.Drawable>(
                outer,android.graphics.drawable.InsetDrawable(mid,dp(4)),
                android.graphics.drawable.InsetDrawable(inner,dp(9))
            )
        }
        return LayerDrawable(layers).apply {
            if(style=="CORNER") {
                // Corner style is intentionally restrained; accent corner blocks are drawn by the host preview.
            }
        }
    }
    private fun frameStyleDialog() {
        val prefs=getSharedPreferences("samurai_launcher",0)
        val styles=listOf(
            "FORGED" to s("КОВАНЫЙ МЕТАЛЛ","FORGED METAL"),
            "AURORA" to s("НЕОНОВАЯ АУРОРА","NEON AURORA"),
            "CORNER" to s("УГЛОВОЙ ЭКЗОКАРКАС","CORNER EXOFRAME"),
            "ROYAL" to s("ЗОЛОТОЙ ПРЕМИУМ","ROYAL GOLD")
        )
        val current=prefs.getString("cover_frame_style","FORGED") ?: "FORGED"
        AlertDialog.Builder(this)
            .setTitle(s("ВЫБОР РАМКИ","FRAME STYLE"))
            .setSingleChoiceItems(styles.map{it.second}.toTypedArray(),styles.indexOfFirst{it.first==current}.coerceAtLeast(0)){dialog,which->
                prefs.edit().putString("cover_frame_style",styles[which].first).apply()
                dialog.dismiss()
                render()
            }
            .setNegativeButton(s("ЗАКРЫТЬ","CLOSE"),null)
            .show()
    }
    private fun iconFrameStyleDialog() {
        val prefs=getSharedPreferences("samurai_launcher",0)
        val values=listOf("KATANA","SHOGUN","VOID","PRISM","AETHER","TITANIUM")
        val labels=listOf(
            s("KATANA · КЛИНОК СВЕТА","KATANA · LIGHT BLADE"),
            s("SHOGUN · ГЕРБ ИМПЕРАТОРА","SHOGUN · IMPERIAL CREST"),
            s("VOID · ЧЁРНАЯ ОРБИТА","VOID · BLACK ORBIT"),
            s("PRISM · СПЕКТРАЛЬНЫЙ СРЕЗ","PRISM · SPECTRAL CUT"),
            s("AETHER · ЭНЕРГОКОЛЬЦО","AETHER · AETHER RING"),
            s("TITANIUM · ПРЕЦИЗИОННЫЙ СПЛАВ","TITANIUM · PRECISION ALLOY")
        )
        val current=prefs.getString("icon_frame_style","KATANA") ?: "KATANA"
        AlertDialog.Builder(this)
            .setTitle(s("ЭКСКЛЮЗИВНЫЕ РАМКИ 3D-ИКОНОК","EXCLUSIVE 3D ICON FRAMES"))
            .setSingleChoiceItems(labels.toTypedArray(),values.indexOf(current).coerceAtLeast(0)){dialog,which->
                prefs.edit().putString("icon_frame_style",values[which]).apply()
                dialog.dismiss()
                render()
            }
            .setNegativeButton(s("ЗАКРЫТЬ","CLOSE"),null)
            .show()
    }

    private fun iconFrameStrengthDialog() {
        val prefs=getSharedPreferences("samurai_launcher",0)
        var strength=prefs.getInt("icon_frame_strength",82).coerceIn(0,100)
        val panel=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(dp(20),dp(8),dp(20),dp(8))}
        val label=txt("",12f,c().accent,true)
        val bar=SeekBar(this).apply{
            max=100
            progress=strength
            progressTintList=android.content.res.ColorStateList.valueOf(c().accent)
            thumbTintList=android.content.res.ColorStateList.valueOf(c().accent)
        }
        fun update(){label.text=s("ЯРКОСТЬ РАМКИ: $strength%","FRAME INTENSITY: $strength%")}
        update()
        bar.setOnSeekBarChangeListener(object:SeekBar.OnSeekBarChangeListener{
            override fun onProgressChanged(seekBar:SeekBar?,value:Int,fromUser:Boolean){strength=value;update()}
            override fun onStartTrackingTouch(seekBar:SeekBar?){}
            override fun onStopTrackingTouch(seekBar:SeekBar?){}
        })
        panel.addView(label);panel.addView(bar)
        AlertDialog.Builder(this).setTitle(s("СИЛА КОНТУРА ИКОНОК","ICON FRAME INTENSITY"))
            .setView(panel)
            .setNegativeButton(s("ОТМЕНА","CANCEL"),null)
            .setPositiveButton(s("ПРИМЕНИТЬ","APPLY")){_,_->prefs.edit().putInt("icon_frame_strength",strength).apply();render()}
            .show()
    }

    private fun frameWeightDialog() {
        val prefs=getSharedPreferences("samurai_launcher",0)
        val panel=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(dp(20),dp(8),dp(20),dp(8))}
        val value=txt("",12f,c().accent,true)
        var weight=prefs.getInt("cover_frame_weight",3).coerceIn(1,6)
        val bar=SeekBar(this).apply{max=5;progress=weight-1}
        fun update(){value.text=s("ТОЛЩИНА РАМКИ: $weight","FRAME WEIGHT: $weight")}
        bar.setOnSeekBarChangeListener(object:SeekBar.OnSeekBarChangeListener{
            override fun onProgressChanged(seekBar:SeekBar?,progress:Int,fromUser:Boolean){weight=progress+1;update()}
            override fun onStartTrackingTouch(seekBar:SeekBar?){}
            override fun onStopTrackingTouch(seekBar:SeekBar?){}
        })
        update();panel.addView(value);panel.addView(bar)
        AlertDialog.Builder(this).setTitle(s("РЕГУЛИРОВКА РАМКИ","FRAME ADJUSTMENT"))
            .setView(panel).setPositiveButton(s("ПРИМЕНИТЬ","APPLY")){_,_->prefs.edit().putInt("cover_frame_weight",weight).apply();render()}
            .setNegativeButton(s("ОТМЕНА","CANCEL"),null).show()
    }
    private fun manageQuickAccessIcons() {
        val prefs=getSharedPreferences("samurai_launcher",0)
        val specs=quickIcons()
        val order=quickIconOrder(prefs).toMutableList()
        val hidden=prefs.getString("quick_icon_hidden","")?.split(",")?.filter{it.isNotBlank()}?.toMutableSet() ?: mutableSetOf()
        var iconSize=prefs.getInt("quick_icon_size",48).coerceIn(34,64)
        val form=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(dp(16),dp(8),dp(16),dp(8))}
        val rows=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL}
        val sizeLabel=txt("",11f,c().accent,true)
        val sizeBar=SeekBar(this).apply{max=30;progress=iconSize-34}
        fun rebuildRows() {
            rows.removeAllViews()
            order.forEachIndexed { index,id ->
                val spec=specs.first{it.id==id}
                val row=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL;setPadding(0,dp(5),0,dp(5))}
                val check=CheckBox(this).apply {
                    text=if(prefs.getString("language","RU")=="RU")spec.ru else spec.en
                    isChecked=id !in hidden
                    setTextColor(c().text)
                    typeface=selectedTypeface()
                    setOnCheckedChangeListener{_,checked->if(checked)hidden.remove(id) else hidden.add(id)}
                }
                row.addView(check,LinearLayout.LayoutParams(0,-2,1f))
                val up=button("↑"){if(index>0){java.util.Collections.swap(order,index,index-1);rebuildRows()}}
                val down=button("↓"){if(index<order.lastIndex){java.util.Collections.swap(order,index,index+1);rebuildRows()}}
                row.addView(up,LinearLayout.LayoutParams(dp(42),dp(38)).apply{marginEnd=dp(5)})
                row.addView(down,LinearLayout.LayoutParams(dp(42),dp(38)))
                rows.addView(row)
            }
        }
        sizeLabel.text=s("РАЗМЕР ЗНАЧКОВ: $iconSize dp","ICON SIZE: $iconSize dp")
        sizeBar.setOnSeekBarChangeListener(object:SeekBar.OnSeekBarChangeListener{
            override fun onProgressChanged(bar:SeekBar?,value:Int,fromUser:Boolean){iconSize=34+value;sizeLabel.text=s("РАЗМЕР ЗНАЧКОВ: $iconSize dp","ICON SIZE: $iconSize dp")}
            override fun onStartTrackingTouch(bar:SeekBar?){}
            override fun onStopTrackingTouch(bar:SeekBar?){}
        })
        rebuildRows()
        form.addView(txt(s("ВИДИМОСТЬ И ПОРЯДОК","VISIBILITY & ORDER"),10f,c().accent,true))
        form.addView(rows)
        form.addView(View(this).apply{setBackgroundColor(c().raised)},LinearLayout.LayoutParams(-1,dp(1)).apply{topMargin=dp(8);bottomMargin=dp(8)})
        form.addView(sizeLabel)
        form.addView(sizeBar)
        AlertDialog.Builder(this).setTitle(s("НАСТРОЙКА БЫСТРЫХ ИКОНОК","QUICK ICON SETTINGS"))
            .setView(ScrollView(this).apply{addView(form)})
            .setNegativeButton(s("ОТМЕНА","CANCEL"),null)
            .setPositiveButton(s("СОХРАНИТЬ","SAVE")){_,_->
                prefs.edit().putString("quick_icon_order",order.joinToString(","))
                    .putString("quick_icon_hidden",hidden.joinToString(","))
                    .putInt("quick_icon_size",iconSize).apply()
                render()
            }.show()
    }
    private fun c(): C {
        val prefs=getSharedPreferences("samurai_launcher",0)
        return when (prefs.getString("theme","OBSIDIAN")) {
            "VIOLET" -> C(Color.rgb(12,8,25),Color.rgb(25,16,43),Color.rgb(39,24,62),Color.rgb(180,125,255),Color.rgb(247,242,255),Color.rgb(160,147,181))
            "CRIMSON" -> C(Color.rgb(20,7,16),Color.rgb(37,13,28),Color.rgb(53,18,37),Color.rgb(255,91,119),Color.rgb(255,242,244),Color.rgb(180,145,155))
            "VENOM" -> C(Color.rgb(3,10,8),Color.rgb(7,25,18),Color.rgb(12,43,28),Color.rgb(190,255,0),Color.rgb(239,255,224),Color.rgb(139,177,132))
            "VENOM_DEEP" -> C(Color.rgb(1,5,4),Color.rgb(4,16,12),Color.rgb(8,31,22),Color.rgb(174,255,0),Color.rgb(235,255,241),Color.rgb(112,157,132))
            "DEEP_ABYSS" -> C(Color.rgb(3,7,18),Color.rgb(7,15,32),Color.rgb(13,27,51),Color.rgb(66,220,205),Color.rgb(232,246,255),Color.rgb(126,157,184))

            "CYBER_AURORA" -> C(Color.rgb(3,8,20),Color.rgb(10,20,48),Color.rgb(20,39,75),Color.rgb(0,255,210),Color.rgb(236,250,255),Color.rgb(126,185,211))
            "NEON_TIDE" -> C(Color.rgb(2,12,18),Color.rgb(5,30,43),Color.rgb(9,54,68),Color.rgb(0,238,255),Color.rgb(230,255,255),Color.rgb(110,185,195))
            "ULTRAVIOLET" -> C(Color.rgb(10,4,25),Color.rgb(27,10,55),Color.rgb(48,18,85),Color.rgb(214,72,255),Color.rgb(255,242,255),Color.rgb(184,140,210))
            "PRISM" -> C(Color.rgb(10,6,24),Color.rgb(27,16,52),Color.rgb(48,25,80),Color.rgb(255,70,180),Color.rgb(255,246,252),Color.rgb(190,155,205))
            "SOLAR_FLARE" -> C(Color.rgb(22,7,5),Color.rgb(49,17,12),Color.rgb(76,29,18),Color.rgb(255,105,25),Color.rgb(255,247,229),Color.rgb(215,165,130))
            "TOXIC_CIRCUIT" -> C(Color.rgb(4,12,5),Color.rgb(13,34,10),Color.rgb(25,59,15),Color.rgb(194,255,0),Color.rgb(246,255,225),Color.rgb(165,194,115))
            "ARCTIC_FIRE" -> C(Color.rgb(3,12,25),Color.rgb(9,29,55),Color.rgb(16,48,82),Color.rgb(56,190,255),Color.rgb(241,250,255),Color.rgb(140,185,220))
            "MAGENTA_STORM" -> C(Color.rgb(18,4,22),Color.rgb(43,10,52),Color.rgb(68,17,83),Color.rgb(255,35,210),Color.rgb(255,241,255),Color.rgb(199,139,204))
            "EMERALD_PULSE" -> C(Color.rgb(2,15,12),Color.rgb(6,39,29),Color.rgb(10,65,46),Color.rgb(0,255,150),Color.rgb(229,255,242),Color.rgb(125,198,163))
            "BLUE_NOVA" -> C(Color.rgb(3,8,26),Color.rgb(10,21,58),Color.rgb(18,38,88),Color.rgb(65,105,255),Color.rgb(239,244,255),Color.rgb(147,165,220))
            "CUSTOM" -> C(colorPref("custom_bg","#060B17"),colorPref("custom_panel","#0D1527"),colorPref("custom_raised","#141F36"),colorPref("custom_accent","#41BEFF"),colorPref("custom_text","#F0F6FF"),colorPref("custom_muted","#8B9DB8"))
            else -> C(Color.rgb(6,11,23),Color.rgb(13,21,39),Color.rgb(20,31,54),Color.rgb(65,190,255),Color.rgb(240,246,255),Color.rgb(139,157,184))
        }
    }
    private fun colorPref(key:String,fallback:String):Int = runCatching { Color.parseColor(getSharedPreferences("samurai_launcher",0).getString(key,fallback)) }.getOrDefault(Color.parseColor(fallback))
    private fun pickImage(request:Int) {
        val intent=Intent(Intent.ACTION_OPEN_DOCUMENT).apply { addCategory(Intent.CATEGORY_OPENABLE); type="image/*"; addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION) }
        startActivityForResult(intent,request)
    }
    @Deprecated("Deprecated by Android; retained for broad API compatibility")
    override fun onActivityResult(requestCode:Int,resultCode:Int,data:Intent?) {
        super.onActivityResult(requestCode,resultCode,data)
        if(resultCode!=RESULT_OK) return
        if(requestCode==7103) {
            val spoken=data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull().orEmpty()
            if(spoken.isNotBlank()) {
                getSharedPreferences("samurai_launcher",0).edit().putString("voice_draft",spoken).apply()
                toast(s("Распознано и сохранено в черновик","Recognized and saved to draft"))
                if(page=="HOME") render()
            } else toast(s("Речь не распознана","Speech was not recognized"))
            return
        }
        val uri=data?.data ?: return
        runCatching { contentResolver.takePersistableUriPermission(uri,Intent.FLAG_GRANT_READ_URI_PERMISSION) }
        val key=when(requestCode){7101->"wallpaper_uri";7104->"home_cover_uri";else->"logo_uri"}
        getSharedPreferences("samurai_launcher",0).edit().putString(key,uri.toString()).apply()
        render()
    }
    private fun imageDrawable(key:String):BitmapDrawable? = runCatching {
        val raw=getSharedPreferences("samurai_launcher",0).getString(key,null) ?: return null
        val uri=Uri.parse(raw)
        val bounds=BitmapFactory.Options().apply{inJustDecodeBounds=true}
        contentResolver.openInputStream(uri)?.use{BitmapFactory.decodeStream(it,null,bounds)}
        require(bounds.outWidth>0 && bounds.outHeight>0) { "Invalid image" }
        var sample=1
        while(bounds.outWidth/sample>2048 || bounds.outHeight/sample>2048) sample*=2
        val options=BitmapFactory.Options().apply{inSampleSize=sample;inPreferredConfig=android.graphics.Bitmap.Config.RGB_565}
        val bitmap=contentResolver.openInputStream(uri)?.use{BitmapFactory.decodeStream(it,null,options)} ?: return null
        BitmapDrawable(resources,bitmap)
    }.getOrNull()
    private fun wallpaperBackground():LayerDrawable? {
        val image=imageDrawable("wallpaper_uri") ?: return null
        return LayerDrawable(arrayOf(image,ColorDrawable(0xB8080E1B.toInt())))
    }
    private fun s(ru:String,en:String)=if(getSharedPreferences("samurai_launcher",0).getString("language","RU")=="RU")ru else en
    private fun dp(v:Int)= (v*resources.displayMetrics.density).toInt()
    private fun pressFeedback(view:View){
        view.setOnTouchListener{v,event->
            when(event.actionMasked){
                android.view.MotionEvent.ACTION_DOWN->{
                    v.animate().cancel()
                    v.animate().scaleX(0.975f).scaleY(0.975f).setDuration(85).start()
                    v.elevation=dp(5).toFloat()
                }
                android.view.MotionEvent.ACTION_UP,android.view.MotionEvent.ACTION_CANCEL->{
                    v.animate().scaleX(1f).scaleY(1f).setDuration(170)
                        .setInterpolator(android.view.animation.OvershootInterpolator(1.15f)).start()
                    v.elevation=dp(1).toFloat()
                }
            }
            false
        }
    }
    private fun bg(color:Int,stroke:Int=Color.TRANSPARENT)=GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(color,color)).apply{cornerRadius=dp(17).toFloat();setStroke(dp(1),stroke)}
    private fun typefaceFor(family:String):Typeface {
        val bundled = when(family) {
            "ORBITRON" -> "fonts/orbitron.ttf"
            "EXO2" -> "fonts/exo2.ttf"
            "RAJDHANI" -> "fonts/rajdhani.ttf"
            "OXANIUM" -> "fonts/oxanium.ttf"
            "MONTSERRAT" -> "fonts/montserrat.ttf"
            else -> null
        }
        if (bundled != null) {
            val loaded = runCatching { Typeface.createFromAsset(assets, bundled) }.getOrNull()
            if (loaded != null) return loaded
        }
        return when(family) {
            "SANS_ROUNDED" -> Typeface.create("sans-serif-rounded",Typeface.NORMAL)
            "SANS_BLACK" -> Typeface.create("sans-serif-black",Typeface.NORMAL)
            "SANS_MEDIUM" -> Typeface.create("sans-serif-medium",Typeface.NORMAL)
            "CONDENSED" -> Typeface.create("sans-serif-condensed",Typeface.NORMAL)
            "SERIF" -> Typeface.create("serif",Typeface.NORMAL)
            "SERIF_BOLD" -> Typeface.create("serif",Typeface.BOLD)
            "MONOSPACE" -> Typeface.create("monospace",Typeface.NORMAL)
            "CASUAL" -> Typeface.create("casual",Typeface.NORMAL)
            "CURSIVE" -> Typeface.create("cursive",Typeface.NORMAL)
            "TECHNO" -> Typeface.create("sans-serif-condensed",Typeface.BOLD)
            "DISPLAY" -> Typeface.create("sans-serif-black",Typeface.BOLD)
            "ROUNDED_BOLD" -> Typeface.create("sans-serif-rounded",Typeface.BOLD)
            "ELEGANT" -> Typeface.create("serif",Typeface.BOLD_ITALIC)
            "DIN" -> Typeface.create("sans-serif-condensed",Typeface.BOLD_ITALIC)
            else -> Typeface.create("sans-serif",Typeface.NORMAL)
        }
    }
    private fun selectedTypeface():Typeface =
        typefaceFor(getSharedPreferences("samurai_launcher",0).getString("font_family","SANS") ?: "SANS")

    private fun glyph(name:String):String {
        val pack=getSharedPreferences("samurai_launcher",0).getString("icon_pack","NEON")
        return when(pack) {
            "MINIMAL" -> when(name){"home"->"⌂";"engine"->"⚙";"device"->"▢";"style"->"◇";else->"○"}
            "SAMURAI" -> when(name){"home"->"⚔";"engine"->"◆";"device"->"◈";"style"->"✥";else->"✦"}
            "MONO" -> when(name){"home"->"H";"engine"->"E";"device"->"D";"style"->"S";else->"+"}
            else -> when(name){"home"->"⌂";"engine"->"⛭";"device"->"▣";"style"->"✧";else->"⬡"}
        }
    }

    private fun homeSplash() {
        val p=c()
        val frame=FrameLayout(this).apply { background=bg(p.raised,p.accent); clipToOutline=true }
        imageDrawable("home_cover_uri")?.let { drawable ->
            frame.addView(ImageView(this).apply {
                setImageDrawable(drawable)
                scaleType=ImageView.ScaleType.CENTER_CROP
            },FrameLayout.LayoutParams(-1,-1))
        }
        frame.addView(View(this).apply { background=ColorDrawable(0x99050A16.toInt()) },FrameLayout.LayoutParams(-1,-1))
        val overlay=LinearLayout(this).apply {
            orientation=LinearLayout.VERTICAL
            gravity=Gravity.CENTER_VERTICAL
            setPadding(dp(18),dp(12),dp(18),dp(12))
        }
        overlay.addView(txt(glyph("card")+"  SAMURAI X10",12f,p.accent,true))
        overlay.addView(txt("COMMAND DECK",25f,p.text,true).apply { setShadowLayer(8f,0f,2f,Color.BLACK) })
        overlay.addView(txt(s("ДУМАЙ · ПРОВЕРЯЙ · ВЫПОЛНЯЙ","THINK · VERIFY · EXECUTE"),10f,p.text,true))
        frame.addView(overlay,FrameLayout.LayoutParams(-1,-1))
        // Main COMMAND DECK cover frame: independent overlay, controlled from Appearance Studio.
        frame.addView(View(this).apply {
            background=premiumCoverFrame(p)
            isClickable=false
            isFocusable=false
            importantForAccessibility=View.IMPORTANT_FOR_ACCESSIBILITY_NO
        },FrameLayout.LayoutParams(-1,-1))
        content.addView(frame,LinearLayout.LayoutParams(-1,dp(148)).apply { bottomMargin=dp(16) })
    }
    private fun txt(s:String,size:Float,color:Int,bold:Boolean=false)=TextView(this).apply{text=s;textSize=size;setTextColor(color);typeface=if(bold)Typeface.create(selectedTypeface(),Typeface.BOLD) else selectedTypeface()}
    private fun button(s:String,fn:()->Unit)=TextView(this).apply{
        text=s
        textSize=10.5f
        typeface=Typeface.create(selectedTypeface(),Typeface.BOLD)
        letterSpacing=0.055f
        gravity=Gravity.CENTER
        minHeight=dp(44)
        setPadding(dp(12),dp(8),dp(12),dp(8))
        setTextColor(c().text)
        setShadowLayer(3f,0f,1f,0x66000000)
        background=android.graphics.drawable.RippleDrawable(
            android.content.res.ColorStateList.valueOf(0x55FFFFFF),
            GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(c().raised,c().panel)).apply{
                cornerRadius=dp(14).toFloat()
                setStroke(dp(1),0x887FBDD8.toInt())
            },null
        )
        elevation=dp(2).toFloat()
        setOnClickListener{playUiSound();fn()}
        pressFeedback(this)
    }
    override fun onCreate(savedInstanceState:Bundle?){installSplashScreen();super.onCreate(savedInstanceState);healthText=s("ДВИЖОК НЕ ПРОВЕРЕН","ENGINE NOT CHECKED");render();refresh()}
    override fun onPause(){depthViews.forEach{runCatching{it.onPause()}};super.onPause()}
    override fun onResume(){super.onResume();depthViews.forEach{runCatching{it.onResume()}}}
    override fun onDestroy(){depthViews.forEach{runCatching{it.onPause()}};depthViews.clear();io.shutdownNow();runCatching{soundGenerator.release()};super.onDestroy()}

    private fun render(){
        depthViews.forEach{runCatching{it.onPause()}}
        depthViews.clear()
        val p=c()
        val root=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(dp(17),dp(17),dp(17),dp(9));setBackground(wallpaperBackground() ?: ColorDrawable(p.bg))}
        val head=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL}
        val logo=imageDrawable("logo_uri")
        if(logo!=null) head.addView(ImageView(this).apply{setImageDrawable(logo);scaleType=ImageView.ScaleType.CENTER_CROP;background=bg(p.raised,p.accent);clipToOutline=true},LinearLayout.LayoutParams(dp(42),dp(42)).apply{marginEnd=dp(10)})
        val brand=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL}
        val nick=getSharedPreferences("samurai_launcher",0).getString("nickname","SAMURAI").orEmpty().ifBlank{"SAMURAI"}
        brand.addView(txt(nick,22f,p.text,true));brand.addView(txt("X10  /  COMMAND DECK",10f,p.accent,true))
        head.addView(brand,LinearLayout.LayoutParams(0,-2,1f))
        headerStatus=txt(healthText,9f,p.muted,true);head.addView(headerStatus)
        val themeShortcut=FrameLayout(this).apply{
            background=GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(p.raised,p.panel)).apply{cornerRadius=dp(12).toFloat();setStroke(dp(1),if(page=="COLOR")p.accent else 0x665B879E)}
            contentDescription=s("Открыть цветовые темы","Open color themes")
            setOnClickListener{playUiSound("NAV");page="COLOR";render()}
            addView(depthIcon(DeckDepthIconView.Kind.PALETTE),FrameLayout.LayoutParams(dp(34),dp(34),Gravity.CENTER))
        }
        head.addView(themeShortcut,LinearLayout.LayoutParams(dp(44),dp(42)).apply{marginStart=dp(7)})
        head.addView(button(getSharedPreferences("samurai_launcher",0).getString("language","RU")!!){val prefs=getSharedPreferences("samurai_launcher",0);prefs.edit().putString("language",if(prefs.getString("language","RU")=="RU")"EN" else "RU").apply();render()},LinearLayout.LayoutParams(dp(48),dp(40)).apply{marginStart=dp(8)})
        root.addView(head)
        root.addView(View(this).apply{setBackgroundColor(p.raised)},LinearLayout.LayoutParams(-1,dp(1)).apply{topMargin=dp(14);bottomMargin=dp(14)})
        content=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL}
        root.addView(ScrollView(this).apply{isFillViewport=true;addView(content)},LinearLayout.LayoutParams(-1,0,1f))
        val nav=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL}
        fun navItem(tab:String,label:String,kind:DeckDepthIconView.Kind):View {
            val selected=page==tab
            return LinearLayout(this).apply{
                orientation=LinearLayout.VERTICAL
                gravity=Gravity.CENTER
                setPadding(dp(3),dp(5),dp(3),dp(4))
                background=GradientDrawable(GradientDrawable.Orientation.TL_BR,
                    intArrayOf(if(selected)p.raised else p.panel,p.bg)).apply{
                    cornerRadius=dp(13).toFloat()
                    setStroke(dp(1),if(selected)p.accent else 0x334A7180)
                }
                setOnClickListener{playUiSound("NAV");page=tab;render()}
                pressFeedback(this)
                addView(depthIcon(kind),LinearLayout.LayoutParams(dp(31),dp(31)))
                addView(txt(label,7.5f,if(selected)p.accent else p.muted,true).apply{
                    gravity=Gravity.CENTER
                    maxLines=1
                    setPadding(0,dp(2),0,0)
                    letterSpacing=0.015f
                })
            }
        }
        val tabs=listOf(
            Triple("HOME",s("ГЛАВНАЯ","HOME"),DeckDepthIconView.Kind.HOME),
            Triple("ENGINE",s("ДВИЖОК","ENGINE"),DeckDepthIconView.Kind.ENGINE),
            Triple("DEVICE",s("УСТР.","DEVICE"),DeckDepthIconView.Kind.DEVICE),
            Triple("STYLE",s("ДИЗАЙН","STYLE"),DeckDepthIconView.Kind.PALETTE),
            Triple("PRO","PRO",DeckDepthIconView.Kind.MODULES)
        )
        tabs.forEachIndexed{index,item->
            nav.addView(navItem(item.first,item.second,item.third),
                LinearLayout.LayoutParams(0,dp(64),1f).apply{if(index<tabs.lastIndex)marginEnd=dp(4)})
        }
        root.addView(nav);setContentView(root)
        val motionEnabled=getSharedPreferences("samurai_launcher",0).getBoolean("forge_motion",true)
        root.alpha=0f
        root.translationY=if(motionEnabled)dp(12).toFloat() else 0f
        root.scaleX=if(motionEnabled)0.992f else 1f
        root.scaleY=if(motionEnabled)0.992f else 1f
        root.animate().alpha(1f).translationY(0f).scaleX(1f).scaleY(1f)
            .setDuration(if(motionEnabled)260L else 100L)
            .setInterpolator(android.view.animation.DecelerateInterpolator(1.6f)).start()
        when(page){"ENGINE"->enginePage();"DEVICE"->devicePage();"STYLE"->stylePage();"COLOR"->themePage();"PRO"->proPage();else->homePage()}
    }
    private fun heading(k:String,t:String,d:String){
        val p=c()
        val wrap=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(0,dp(5),0,dp(17))}
        val eyebrow=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL}
        eyebrow.addView(View(this).apply{background=GradientDrawable().apply{cornerRadius=dp(3).toFloat();setColor(p.accent)}},LinearLayout.LayoutParams(dp(3),dp(14)).apply{marginEnd=dp(8)})
        eyebrow.addView(txt(k.uppercase(),9f,p.accent,true))
        wrap.addView(eyebrow)
        wrap.addView(txt(t,29f,p.text,true).apply{setPadding(0,dp(7),0,dp(5))})
        wrap.addView(SamuraiSigilUnderlineView(this,p.accent),LinearLayout.LayoutParams(dp(132),dp(8)).apply{bottomMargin=dp(6)})
        wrap.addView(txt(d,12f,p.muted))
        content.addView(wrap)
    }
    private fun semanticIconKind(title:String):DeckDepthIconView.Kind {
        val t=title.uppercase()
        return when {
            t.contains("ДВИЖ") || t.contains("ENGINE") || t.contains("RUNTIME") -> DeckDepthIconView.Kind.ENGINE
            t.contains("УСТРОЙ") || t.contains("DEVICE") || t.contains("ANDROID") -> DeckDepthIconView.Kind.DEVICE
            t.contains("ЗАДАЧ") || t.contains("TASK") || t.contains("QUEUE") -> DeckDepthIconView.Kind.TASKS
            t.contains("БЕЗОП") || t.contains("SECURITY") || t.contains("SHIELD") -> DeckDepthIconView.Kind.SHIELD
            t.contains("МОДУЛ") || t.contains("MODULE") -> DeckDepthIconView.Kind.MODULES
            t.contains("ЛОГ") || t.contains("LOG") || t.contains("ЖУРНАЛ") -> DeckDepthIconView.Kind.LOGS
            t.contains("СТИЛ") || t.contains("STYLE") || t.contains("ПАЛИТ") -> DeckDepthIconView.Kind.PALETTE
            t.contains("PRO") -> DeckDepthIconView.Kind.MODULES
            else -> DeckDepthIconView.Kind.HOME
        }
    }
    private fun card(title:String,detail:String,tag:String,fn:(()->Unit)?=null){
        val p=c()
        val prefs=getSharedPreferences("samurai_launcher",0)
        val enabled=prefs.getBoolean("side_rail_enabled",true)
        val strength=prefs.getInt("side_rail_strength",78).coerceIn(0,100)
        val railWidth=prefs.getInt("side_rail_width",7).coerceIn(3,14)
        val railStyle=prefs.getString("side_rail_style","FORGED") ?: "FORGED"
        val alpha=(strength*2.25f).toInt().coerceIn(0,225)
        val railColors=when(railStyle){
            "NEON" -> intArrayOf(Color.argb(alpha,p.accent.let{Color.red(it)},p.accent.let{Color.green(it)},p.accent.let{Color.blue(it)}),Color.argb((alpha*0.34f).toInt(),Color.red(p.accent),Color.green(p.accent),Color.blue(p.accent)),Color.argb(alpha,Color.red(p.accent),Color.green(p.accent),Color.blue(p.accent)))
            "TITANIUM" -> intArrayOf(0xFFE6F0F7.toInt(),0xFF667D91.toInt(),0xFF26394C.toInt(),0xFFB6C8D7.toInt())
            else -> intArrayOf(0xFFE2E8EC.toInt(),0xFF64717D.toInt(),0xFF1B2733.toInt(),0xFF91A4B4.toInt())
        }
        val frame=FrameLayout(this).apply{
            background=GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(p.raised,p.panel)).apply{
                cornerRadius=dp(19).toFloat()
                setStroke(dp(1),0x554A7180)
            }
            clipToOutline=true
            if(fn!=null)setOnClickListener{playUiSound("NAV");fn()}
            pressFeedback(this)
        }
        val body=LinearLayout(this).apply{
            orientation=LinearLayout.VERTICAL
            setPadding(dp(14),dp(13),dp(if(enabled)railWidth+23 else 14),dp(13))
        }
        val row=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL}
        val iconDock=FrameLayout(this).apply{
            background=GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(p.raised,p.bg)).apply{
                shape=GradientDrawable.RECTANGLE
                cornerRadius=dp(17).toFloat()
                setStroke(dp(1),0x667FBDD8)
            }
            elevation=dp(4).toFloat()
            addView(depthIcon(semanticIconKind(title)),FrameLayout.LayoutParams(dp(58),dp(58),Gravity.CENTER))
        }
        row.addView(iconDock,LinearLayout.LayoutParams(dp(66),dp(66)).apply{marginEnd=dp(13)})
        val labels=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL}
        labels.addView(txt(title,16f,p.text,true).apply{setLetterSpacing(0.015f)})
        labels.addView(txt(tag.uppercase(),8.5f,p.accent,true).apply{setPadding(0,dp(5),0,0);setLetterSpacing(0.10f)})
        labels.addView(SamuraiSigilUnderlineView(this,p.accent),LinearLayout.LayoutParams(dp(86),dp(7)).apply{topMargin=dp(3)})
        row.addView(labels,LinearLayout.LayoutParams(0,-2,1f))
        body.addView(row)
        body.addView(txt(detail,12f,p.muted).apply{setPadding(0,dp(9),0,0)})
        frame.addView(body,FrameLayout.LayoutParams(-1,-2))
        frame.addView(View(this).apply{
            background=GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT,intArrayOf(p.accent,0x007FBDD8,0x007FBDD8))
            setAlpha(0.82f)
        },FrameLayout.LayoutParams(-1,dp(2),Gravity.TOP))
        if(enabled && strength>0){
            val rail=View(this).apply{
                background=GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,railColors).apply{
                    cornerRadius=dp(railWidth/2).toFloat()
                    setStroke(dp(1),0x667FBDD8)
                }
                setAlpha((0.35f+strength/154f).coerceIn(0.35f,1f))
                elevation=dp(5).toFloat()
            }
            frame.addView(rail,FrameLayout.LayoutParams(dp(railWidth),-1,Gravity.END).apply{
                topMargin=dp(11);bottomMargin=dp(11);rightMargin=dp(9)
            })
            frame.addView(View(this).apply{
                setBackgroundColor(if(railStyle=="NEON")p.accent else 0x99DCEAF4.toInt())
                setAlpha((strength/150f).coerceIn(0f,0.66f))
            },FrameLayout.LayoutParams(dp(1),-1,Gravity.END).apply{topMargin=dp(17);bottomMargin=dp(17);rightMargin=dp(9+railWidth+2)})
        }
        content.addView(frame,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(9)})
    }
    private fun homePage(){
        val p=c()
        val prefs=getSharedPreferences("samurai_launcher",0)
        val device=DeviceAgentConfig.load(this)
        val engineReady=health.optBoolean("ok")
        val tasksCount=tasks.length()
        val top=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL}
        top.addView(txt("SAMURAI  /  X10 COMMAND SYSTEM",10f,p.accent,true))
        top.addView(txt(s("Пульт управления","COMMAND DECK"),30f,p.text,true).apply{setPadding(0,dp(5),0,dp(2))})
        top.addView(txt(s("Автономная среда · контроль · исполнение","Autonomous workspace · control · execution"),12f,p.muted).apply{setPadding(0,0,0,dp(14))})
        content.addView(top)

        val hero=FrameLayout(this).apply{
            background=GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(p.raised,p.panel,p.bg)).apply{cornerRadius=dp(25).toFloat();setStroke(dp(1),p.accent)}
            clipToOutline=true
        }
        // The selected home cover must be rendered on the HOME hero, not only in Appearance Studio.
        imageDrawable("home_cover_uri")?.let { cover ->
            hero.addView(ImageView(this).apply {
                setImageDrawable(cover)
                scaleType=ImageView.ScaleType.CENTER_CROP
                contentDescription=s("Обложка главного экрана","Home screen cover")
            },FrameLayout.LayoutParams(-1,-1))
            hero.addView(View(this).apply {
                background=ColorDrawable(0xA9000814.toInt())
            },FrameLayout.LayoutParams(-1,-1))
        }
        val glow=View(this).apply{
            background=GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(0x553ED9CE,0x00101828,0x00000000)).apply{cornerRadius=dp(100).toFloat()}
        }
        hero.addView(glow,FrameLayout.LayoutParams(dp(190),dp(190),Gravity.TOP or Gravity.END).apply{rightMargin=dp(-38);topMargin=dp(-55)})
        val heroBody=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(dp(18),dp(18),dp(18),dp(17))}
        val statusRow=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL}
        val status=txt(if(engineReady)"●  ENGINE ONLINE" else "●  ENGINE NOT VERIFIED",9f,if(engineReady)0xFF75F0B0.toInt() else p.muted,true)
        statusRow.addView(status,LinearLayout.LayoutParams(0,-2,1f))
        statusRow.addView(txt("X10 / CORE",9f,p.accent,true))
        heroBody.addView(statusRow)
        heroBody.addView(txt(prefs.getString("nickname","SAMURAI")?.uppercase() ?: "SAMURAI",25f,p.text,true).apply{setPadding(0,dp(13),0,dp(2))})
        heroBody.addView(txt(s("ДУМАЙ  ·  ПРОВЕРЯЙ  ·  ВЫПОЛНЯЙ","THINK  ·  VERIFY  ·  EXECUTE"),10f,p.accent,true))
        heroBody.addView(txt(s("Единая точка управления движком и устройством.","One control surface for the engine and device."),12f,p.muted).apply{setPadding(0,dp(10),0,dp(15))})
        val heroActions=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL}
        heroActions.addView(button(s("ОТКРЫТЬ ENGINE  ↗","OPEN ENGINE  ↗")){page="ENGINE";render()},LinearLayout.LayoutParams(0,dp(44),1f).apply{marginEnd=dp(7)})
        heroActions.addView(button(s("ОБНОВИТЬ","REFRESH")){refresh()},LinearLayout.LayoutParams(dp(112),dp(44)))
        heroBody.addView(heroActions)
        hero.addView(heroBody,FrameLayout.LayoutParams(-1,-2))
        hero.addView(PremiumCoverFrameView(this, prefs.getString("cover_frame_style","FORGED") ?: "FORGED", prefs.getInt("cover_frame_weight",3), p.accent),FrameLayout.LayoutParams(-1,-1))
        hero.addView(ForgeAmbientView(this,p.accent).apply{
            isClickable=false
            isFocusable=false
            importantForAccessibility=View.IMPORTANT_FOR_ACCESSIBILITY_NO
        },FrameLayout.LayoutParams(-1,-1))
        content.addView(hero,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(14)})

        // SAMURAI X / FORGE CORE — animated command-deck centerpiece.
        val forgePanel=LinearLayout(this).apply{
            orientation=LinearLayout.HORIZONTAL
            gravity=Gravity.CENTER_VERTICAL
            setPadding(dp(10),dp(9),dp(13),dp(9))
            background=GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(p.raised,p.panel, p.bg)).apply{
                cornerRadius=dp(23).toFloat()
                setStroke(dp(1),0x665B879E)
            }
        }
        forgePanel.addView(ForgeCoreView(this,p.accent),LinearLayout.LayoutParams(dp(154),dp(154)).apply{marginEnd=dp(8)})
        val forgeInfo=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL}
        forgeInfo.addView(txt("SAMURAI X",9f,p.accent,true))
        forgeInfo.addView(txt("FORGE CORE",17f,p.text,true).apply{setPadding(0,dp(4),0,dp(3))})
        forgeInfo.addView(txt(s("ЭНЕРГЕТИЧЕСКОЕ ЯДРО","ENERGY REACTOR"),8f,p.muted,true))
        forgeInfo.addView(txt(s("Живые орбиты · импульс · световые слои","Live orbits · pulse · light layers"),9f,p.muted).apply{setPadding(0,dp(7),0,dp(8))})
        val forgeProfiles=listOf("QUALITY","BALANCED","PERFORMANCE")
        fun forgeProfileLabel(value:String)=when(value){
            "QUALITY"->s("КАЧЕСТВО","QUALITY")
            "PERFORMANCE"->s("ЭКОНОМИЯ","PERFORMANCE")
            else->s("БАЛАНС","BALANCED")
        }
        val forgeMode=txt(forgeProfileLabel(prefs.getString("forge_profile","BALANCED")?:"BALANCED"),10f,p.accent,true).apply{
            gravity=Gravity.CENTER
            setPadding(dp(9),dp(9),dp(9),dp(9))
            background=GradientDrawable().apply{cornerRadius=dp(12).toFloat();setColor(0x332E829B);setStroke(dp(1),0x8860C9DE.toInt())}
            setOnClickListener{
                val current=prefs.getString("forge_profile","BALANCED")?:"BALANCED"
                val next=forgeProfiles[(forgeProfiles.indexOf(current).coerceAtLeast(0)+1)%forgeProfiles.size]
                prefs.edit().putString("forge_profile",next).apply()
                text=forgeProfileLabel(next)
                playUiSound("NAV")
            }
        }
        forgeInfo.addView(forgeMode,LinearLayout.LayoutParams(-1,dp(38)))
        forgeInfo.addView(txt(s("Нажми режим для смены нагрузки","Tap mode to change rendering load"),8f,p.muted).apply{setPadding(0,dp(6),0,0)})
        forgePanel.addView(forgeInfo,LinearLayout.LayoutParams(0,-2,1f))
        content.addView(forgePanel,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(15)})

        content.addView(txt(s("СИСТЕМНАЯ СВОДКА","SYSTEM OVERVIEW"),10f,p.accent,true).apply{setPadding(0,dp(3),0,dp(9))})
        val metrics=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL}
        fun metric(label:String,value:String,sub:String,accent:Int):View{
            return LinearLayout(this).apply{
                orientation=LinearLayout.VERTICAL
                setPadding(dp(13),dp(13),dp(9),dp(12))
                background=GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(p.panel,p.raised)).apply{cornerRadius=dp(17).toFloat();setStroke(dp(1),0x334A7180)}
                addView(txt(label,9f,p.muted,true))
                addView(txt(value,20f,accent,true).apply{setPadding(0,dp(5),0,dp(1))})
                addView(txt(sub,9f,p.muted))
            }
        }
        metrics.addView(metric("ENGINE",if(engineReady)"ONLINE" else "UNKNOWN",if(healthText.length>24)healthText.take(23)+"…" else healthText,if(engineReady)0xFF75F0B0.toInt() else p.muted),LinearLayout.LayoutParams(0,-2,1f).apply{marginEnd=dp(7)})
        metrics.addView(metric("TASK QUEUE",tasksCount.toString(),s("Загружено задач","Tasks loaded"),p.accent),LinearLayout.LayoutParams(0,-2,1f).apply{marginEnd=dp(7)})
        metrics.addView(metric("DEVICE AGENT",if(device.baseUrl.isBlank())"OFF" else "SET",s("Конфигурация","Configuration"),if(device.baseUrl.isBlank())p.muted else p.accent),LinearLayout.LayoutParams(0,-2,1f))
        content.addView(metrics,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(17)})

        content.addView(txt(s("БЫСТРЫЙ ДОСТУП","QUICK ACCESS"),10f,p.accent,true).apply{setPadding(0,0,0,dp(9))})
        fun shortcut(kind:DeckDepthIconView.Kind,title:String,tag:String,size:Int,action:()->Unit):View{
            val tile=LinearLayout(this).apply{
                orientation=LinearLayout.VERTICAL
                gravity=Gravity.CENTER_HORIZONTAL
                setPadding(dp(8),dp(12),dp(8),dp(11))
                background=GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(p.raised,p.panel)).apply{cornerRadius=dp(18).toFloat();setStroke(dp(1),0x664A7180)}
                setOnClickListener{playUiSound("NAV");action()}
            }
            tile.addView(depthIcon(kind),LinearLayout.LayoutParams(dp(size),dp(size)))
            tile.addView(txt(title,11f,p.text,true).apply{gravity=Gravity.CENTER;setPadding(0,dp(6),0,dp(2))})
            tile.addView(txt(tag,8f,p.accent,true).apply{gravity=Gravity.CENTER})
            return tile
        }
        val iconSize=prefs.getInt("quick_icon_size",48).coerceIn(34,64)
        val hidden=prefs.getString("quick_icon_hidden","")?.split(",")?.toSet() ?: emptySet()
        val specs=quickIcons().associateBy{it.id}
        val visible=quickIconOrder(prefs).filter{it !in hidden}.mapNotNull{specs[it]}
        visible.chunked(3).forEach { group ->
            val row=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL}
            group.forEachIndexed { index,spec ->
                val title=if(prefs.getString("language","RU")=="RU")spec.ru else spec.en
                row.addView(shortcut(spec.kind,title,spec.tag,iconSize){
                    when(spec.id){"ENGINE"->{page="ENGINE";render()} "DEVICE"->{page="DEVICE";render()} "STYLE"->{page="STYLE";render()}}
                },LinearLayout.LayoutParams(0,-2,1f).apply{if(index<group.lastIndex)marginEnd=dp(7)})
            }
            if(group.size<3) repeat(3-group.size){row.addView(View(this),LinearLayout.LayoutParams(0,1,1f))}
            content.addView(row,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(8)})
        }
        content.addView(button(s("НАСТРОИТЬ ИКОНКИ · ВИДИМОСТЬ · ПОРЯДОК · РАЗМЕР","CUSTOMIZE ICONS · VISIBILITY · ORDER · SIZE")){manageQuickAccessIcons()},LinearLayout.LayoutParams(-1,dp(42)).apply{bottomMargin=dp(12)})

        val appearance=LinearLayout(this).apply{
            orientation=LinearLayout.HORIZONTAL
            gravity=Gravity.CENTER_VERTICAL
            setPadding(dp(15),dp(14),dp(15),dp(14))
            background=GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(p.raised,p.panel,p.bg)).apply{
                cornerRadius=dp(21).toFloat()
                setStroke(dp(1),p.accent)
            }
            setOnClickListener{page="STYLE";render()}
        }
        appearance.addView(depthIcon(DeckDepthIconView.Kind.PALETTE),LinearLayout.LayoutParams(dp(68),dp(68)).apply{marginEnd=dp(14)})
        val appearanceText=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL}
        appearanceText.addView(txt(s("СТУДИЯ ОФОРМЛЕНИЯ","APPEARANCE STUDIO"),10f,p.accent,true))
        appearanceText.addView(txt(s("Иконки · цвета · шрифты","Icons · colors · typefaces"),14f,p.text,true).apply{setPadding(0,dp(5),0,dp(3))})
        appearanceText.addView(txt(s("Отдельное пространство настройки интерфейса","A dedicated space to customize the interface"),10f,p.muted))
        appearance.addView(appearanceText,LinearLayout.LayoutParams(0,-2,1f))
        appearance.addView(txt("↗",22f,p.accent,true))
        content.addView(appearance,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(13)})

        card("SAMURAI PRO",s("Премиальный центр управления: звуки, системные параметры и быстрый доступ к функциям.","Premium control center: sound effects, system settings and quick access to features."),"PRO CONTROL") { page="PRO";render() }

        val voicePanel=LinearLayout(this).apply{
            orientation=LinearLayout.VERTICAL
            setPadding(dp(14),dp(13),dp(14),dp(13))
            background=GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(p.panel,p.bg)).apply{cornerRadius=dp(18).toFloat();setStroke(dp(1),p.raised)}
        }
        val voiceHeader=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL}
        voiceHeader.addView(txt(s("КОМАНДНАЯ СТРОКА","COMMAND INPUT"),10f,p.accent,true),LinearLayout.LayoutParams(0,-2,1f))
        voiceHeader.addView(txt("VOICE / TEXT",8f,p.muted,true))
        voicePanel.addView(voiceHeader)
        val voiceInput=EditText(this).apply{
            typeface=selectedTypeface()
            hint=s("Введите команду или используйте голос…","Enter a command or use voice…")
            setText(prefs.getString("voice_draft",""))
            setTextColor(p.text);setHintTextColor(p.muted);textSize=13f;typeface=selectedTypeface();minLines=1;maxLines=3
            setPadding(dp(11),dp(10),dp(11),dp(10));background=bg(p.raised,0x334A7180)
            addTextChangedListener(object:android.text.TextWatcher{
                override fun beforeTextChanged(s:CharSequence?,start:Int,count:Int,after:Int){}
                override fun onTextChanged(s:CharSequence?,start:Int,before:Int,count:Int){prefs.edit().putString("voice_draft",s?.toString().orEmpty()).apply()}
                override fun afterTextChanged(s:android.text.Editable?){}
            })
        }
        voicePanel.addView(voiceInput,LinearLayout.LayoutParams(-1,-2).apply{topMargin=dp(9);bottomMargin=dp(8)})
        val voiceActions=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL}
        voiceActions.addView(button(s("🎙 ГОЛОС","🎙 VOICE")){
            val intent=Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply{
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL,RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE,if(prefs.getString("language","RU")=="RU")"ru-RU" else "en-US")
                putExtra(RecognizerIntent.EXTRA_PROMPT,s("Скажите команду","Speak your command"))
            }
            try{startActivityForResult(intent,7103)}catch(_:Exception){toast(s("Нет доступного сервиса распознавания речи","No speech recognition service available"))}
        },LinearLayout.LayoutParams(0,dp(42),1f).apply{marginEnd=dp(7)})
        voiceActions.addView(button(s("ОЧИСТИТЬ","CLEAR")){voiceInput.setText("");prefs.edit().remove("voice_draft").apply()},LinearLayout.LayoutParams(dp(105),dp(42)))
        voicePanel.addView(voiceActions)
        content.addView(voicePanel,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(13)})

        val legacy=button(s("ДОПОЛНИТЕЛЬНЫЕ ИНСТРУМЕНТЫ  ↗","MORE TOOLS  ↗")){startActivity(Intent(this,MainActivity::class.java))}
        content.addView(legacy,LinearLayout.LayoutParams(-1,dp(43)))
    }
    private fun enginePage(){
        val p=c()
        val cfg=EngineConnectionConfig.load(this)
        val ready=health.optBoolean("ok")
        heading("RUNTIME / CONTROL PLANE",s("ЦЕНТР УПРАВЛЕНИЯ","ENGINE CONTROL"),s("Состояние подключения, планировщик, браузер и очередь задач.","Connection health, planner, browser runtime and task queue."))

        val hero=LinearLayout(this).apply{
            orientation=LinearLayout.VERTICAL
            setPadding(dp(17),dp(16),dp(17),dp(16))
            background=GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(p.raised,p.panel,p.bg)).apply{
                cornerRadius=dp(22).toFloat()
                setStroke(dp(1),if(ready)0x8875F0B0.toInt() else 0x554A7180)
            }
        }
        val top=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL}
        top.addView(depthIcon(DeckDepthIconView.Kind.ENGINE),LinearLayout.LayoutParams(dp(54),dp(54)).apply{marginEnd=dp(12)})
        val identity=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL}
        identity.addView(txt("SAMURAI AUTONOMOUS ENGINE",10f,p.accent,true))
        identity.addView(txt(if(ready)"CONNECTION RESPONDING" else "CONNECTION UNVERIFIED",15f,if(ready)0xFF75F0B0.toInt() else p.text,true).apply{setPadding(0,dp(4),0,0)})
        top.addView(identity,LinearLayout.LayoutParams(0,-2,1f))
        hero.addView(top)
        hero.addView(txt(healthText,11f,p.muted).apply{setPadding(0,dp(12),0,dp(13))})
        val actions=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL}
        actions.addView(button(s("ПОДКЛЮЧЕНИЕ","CONNECTION")){engineDialog()},LinearLayout.LayoutParams(0,dp(44),1f).apply{marginEnd=dp(7)})
        actions.addView(button(s("ПРОВЕРИТЬ","CHECK")){refresh()},LinearLayout.LayoutParams(0,dp(44),1f))
        hero.addView(actions)
        content.addView(hero,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(12)})

        val metrics=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL}
        fun metric(label:String,value:String,detail:String,accent:Int):View{
            return LinearLayout(this).apply{
                orientation=LinearLayout.VERTICAL
                setPadding(dp(12),dp(12),dp(8),dp(12))
                background=GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(p.panel,p.raised)).apply{cornerRadius=dp(16).toFloat();setStroke(dp(1),0x334A7180)}
                addView(txt(label,8f,p.muted,true))
                addView(txt(value,17f,accent,true).apply{setPadding(0,dp(5),0,dp(2))})
                addView(txt(detail,9f,p.muted))
            }
        }
        metrics.addView(metric("PLANNER",if(health.optBoolean("planner_configured"))"READY" else "UNKNOWN",s("Конфигурация","Configuration"),if(health.optBoolean("planner_configured"))p.accent else p.muted),LinearLayout.LayoutParams(0,-2,1f).apply{marginEnd=dp(7)})
        metrics.addView(metric("BROWSER",if(health.has("browser"))health.optString("browser").uppercase().take(12) else "UNKNOWN",s("Среда браузера","Browser runtime"),p.accent),LinearLayout.LayoutParams(0,-2,1f))
        content.addView(metrics,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(13)})

        heading("ENDPOINT / AUTH",s("ПОДКЛЮЧЕНИЕ","CONNECTION"),s("Токен не отображается. Здесь виден только факт его сохранения.","The token is never displayed; only its stored state is shown."))
        card("ENGINE ENDPOINT",if(cfg.baseUrl.isBlank())s("HTTPS-адрес не настроен.","HTTPS endpoint is not configured.") else cfg.baseUrl,"HTTPS")
        card("API CREDENTIAL",if(cfg.apiToken.isBlank())s("Токен не сохранён","Token not stored") else s("Токен сохранён локально","Token stored locally"),if(cfg.apiToken.isBlank())"MISSING" else "STORED")
        content.addView(button(s("ОТКРЫТЬ КОНСОЛЬ ЗАДАЧ  ↗","OPEN TASK CONSOLE  ↗")){startActivity(Intent(this,EngineTaskConsoleActivity::class.java))},LinearLayout.LayoutParams(-1,dp(48)).apply{topMargin=dp(2);bottomMargin=dp(15)})

        heading("TASK PIPELINE",s("ОЧЕРЕДЬ ЗАДАЧ","TASK QUEUE"),s("Загружено: ","Loaded: ")+tasks.length())
        if(cfg.apiToken.isBlank()){
            card(s("ТРЕБУЕТСЯ ДОСТУП","AUTH REQUIRED"),s("Сохрани API token, чтобы запросить список задач.","Save the API token to request the task list."),"BLOCKED")
        }else if(tasks.length()==0){
            card(s("ОЧЕРЕДЬ ПУСТА","QUEUE EMPTY"),s("Задачи не загружены или список пуст. Обнови состояние движка.","No tasks loaded or the queue is empty. Refresh engine status."),"0 TASKS")
        }else{
            for(i in 0 until minOf(tasks.length(),25)){
                val task=tasks.optJSONObject(i)?:continue
                val title=task.optString("name","Untitled").ifBlank{"Untitled"}
                val id=task.optString("id","—")
                val state=task.optString("status","unknown").uppercase()
                val row=LinearLayout(this).apply{
                    orientation=LinearLayout.HORIZONTAL
                    gravity=Gravity.CENTER_VERTICAL
                    setPadding(dp(13),dp(12),dp(13),dp(12))
                    background=bg(p.panel,0x334A7180)
                }
                row.addView(View(this).apply{background=GradientDrawable().apply{cornerRadius=dp(3).toFloat();setColor(p.accent)}},LinearLayout.LayoutParams(dp(3),dp(38)).apply{marginEnd=dp(11)})
                val labels=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL}
                labels.addView(txt(title,13f,p.text,true))
                labels.addView(txt("ID: "+id,9f,p.muted).apply{setPadding(0,dp(3),0,0)})
                row.addView(labels,LinearLayout.LayoutParams(0,-2,1f))
                row.addView(txt(state,9f,p.accent,true))
                content.addView(row,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(7)})
            }
        }
    }
    private fun devicePage(){
        val p=c()
        val d=DeviceAgentConfig.load(this)
        heading("ANDROID / DEVICE BRIDGE",s("АГЕНТ УСТРОЙСТВА","DEVICE AGENT"),s("Отдельный канал связи с Android. Наблюдение и выполнение управляются независимо.","Dedicated Android channel. Observation and command execution are configured independently."))

        val configured=d.baseUrl.isNotBlank()&&d.token.isNotBlank()
        val hero=LinearLayout(this).apply{
            orientation=LinearLayout.VERTICAL
            setPadding(dp(17),dp(16),dp(17),dp(16))
            background=GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(p.raised,p.panel,p.bg)).apply{
                cornerRadius=dp(22).toFloat()
                setStroke(dp(1),if(configured)p.accent else 0x554A7180)
            }
        }
        val top=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL}
        top.addView(depthIcon(DeckDepthIconView.Kind.DEVICE),LinearLayout.LayoutParams(dp(56),dp(56)).apply{marginEnd=dp(12)})
        val labels=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL}
        labels.addView(txt("ANDROID DEVICE BRIDGE",10f,p.accent,true))
        labels.addView(txt(if(configured)s("КОНФИГУРАЦИЯ СОХРАНЕНА","CONFIGURATION STORED") else s("ТРЕБУЕТ НАСТРОЙКИ","SETUP REQUIRED"),14f,p.text,true).apply{setPadding(0,dp(4),0,0)})
        top.addView(labels,LinearLayout.LayoutParams(0,-2,1f))
        hero.addView(top)
        hero.addView(txt(s("ID устройства: ","Device ID: ")+d.deviceId,10f,p.muted).apply{setPadding(0,dp(12),0,dp(12))})
        hero.addView(button(s("НАСТРОИТЬ DEVICE AGENT","CONFIGURE DEVICE AGENT")){deviceDialog()},LinearLayout.LayoutParams(-1,dp(45)))
        content.addView(hero,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(13)})

        heading("PERMISSIONS / CHANNELS",s("КАНАЛЫ УСТРОЙСТВА","DEVICE CHANNELS"),s("Это сохранённые настройки. Они сами по себе не подтверждают активность службы или успешное выполнение команд.","These are saved settings, not proof that the service is active or commands execute successfully."))
        fun channel(title:String,detail:String,enabled:Boolean,kind:DeckDepthIconView.Kind){
            val row=LinearLayout(this).apply{
                orientation=LinearLayout.HORIZONTAL
                gravity=Gravity.CENTER_VERTICAL
                setPadding(dp(13),dp(12),dp(13),dp(12))
                background=GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(p.panel,p.raised)).apply{cornerRadius=dp(17).toFloat();setStroke(dp(1),0x334A7180)}
            }
            row.addView(depthIcon(kind),LinearLayout.LayoutParams(dp(43),dp(43)).apply{marginEnd=dp(11)})
            val text=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL}
            text.addView(txt(title,13f,p.text,true))
            text.addView(txt(detail,10f,p.muted).apply{setPadding(0,dp(3),0,0)})
            row.addView(text,LinearLayout.LayoutParams(0,-2,1f))
            row.addView(txt(if(enabled)"ON" else "OFF",10f,if(enabled)p.accent else p.muted,true))
            content.addView(row,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(8)})
        }
        channel(s("НАБЛЮДЕНИЕ ИНТЕРФЕЙСА","INTERFACE OBSERVATION"),s("Передача accessibility-дерева","Accessibility tree reporting"),d.observationsEnabled,DeckDepthIconView.Kind.DEVICE)
        channel(s("ВЫПОЛНЕНИЕ КОМАНД","COMMAND EXECUTION"),s("Получение команд для Android","Receiving Android commands"),d.executionEnabled,DeckDepthIconView.Kind.SHIELD)

        heading("ANDROID ACCESSIBILITY",s("СИСТЕМНЫЙ ДОСТУП","SYSTEM ACCESS"),s("Проверь разрешение службы отдельно в настройках Android.","Verify the accessibility service separately in Android settings."))
        content.addView(button(s("ОТКРЫТЬ НАСТРОЙКИ СПЕЦИАЛЬНЫХ ВОЗМОЖНОСТЕЙ  ↗","OPEN ACCESSIBILITY SETTINGS  ↗")){startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))},LinearLayout.LayoutParams(-1,dp(48)).apply{bottomMargin=dp(9)})
        content.addView(txt(s("Рекомендация: сначала проверь подключение и доступы. Не включай выполнение команд, пока не проверена безопасность сценариев.","Recommended: verify connectivity and permissions first. Keep command execution disabled until the command flow has been security-tested."),11f,p.muted).apply{setPadding(dp(2),dp(5),dp(2),dp(12))})
    }
    private fun proPage(){
        val p=c()
        val prefs=getSharedPreferences("samurai_launcher",0)
        heading("SAMURAI X10 / PRO CONTROL",s("ПРОФЕССИОНАЛЬНЫЙ ЦЕНТР","PRO CONTROL CENTER"),s("Настройки отклика интерфейса и обзор системы. Без платных функций и скрытых подписок.","Interface response controls and system overview. No paid features or hidden subscriptions."))

        val hero=LinearLayout(this).apply{
            orientation=LinearLayout.VERTICAL
            setPadding(dp(17),dp(17),dp(17),dp(17))
            background=GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(p.raised,p.panel,p.bg)).apply{cornerRadius=dp(22).toFloat();setStroke(dp(1),p.accent)}
        }
        hero.addView(txt("X10  /  PRO MODE",10f,p.accent,true))
        hero.addView(txt("CONTROL WITHOUT NOISE",20f,p.text,true).apply{setPadding(0,dp(7),0,dp(5))})
        hero.addView(txt(s("Ключевые параметры собраны в одном экране. Все изменения сохраняются локально на устройстве.","Core controls in one screen. Changes are stored locally on this device."),12f,p.muted))
        content.addView(hero,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(14)})

        heading("AUDIO / FEEDBACK",s("ЗВУКОВОЙ ОТКЛИК","SOUND FEEDBACK"),s("Короткие цифровые сигналы для действий, переключений и статусов.","Short digital cues for actions, navigation and status feedback."))
        val soundPanel=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(dp(14),dp(12),dp(14),dp(12));background=bg(p.panel,p.raised)}
        val soundToggle=CheckBox(this).apply{
            text=s("ДЕРЗКИЕ ЗВУКОВЫЕ ЭФФЕКТЫ","BOLD SOUND EFFECTS")
            setTextColor(p.text);typeface=Typeface.create(selectedTypeface(),Typeface.BOLD)
            isChecked=prefs.getBoolean("sound_fx_enabled",true)
            buttonTintList=android.content.res.ColorStateList.valueOf(p.accent)
            setOnCheckedChangeListener{_,checked->prefs.edit().putBoolean("sound_fx_enabled",checked).apply();if(checked)playUiSound("SUCCESS",true)}
        }
        soundPanel.addView(soundToggle)
        val volume=prefs.getInt("sound_fx_volume",62).coerceIn(0,100)
        val volumeLabel=txt("",10f,p.accent,true)
        val volumeBar=SeekBar(this).apply{max=100;progress=volume;progressTintList=android.content.res.ColorStateList.valueOf(p.accent);thumbTintList=android.content.res.ColorStateList.valueOf(p.accent)}
        fun updateVolumeLabel(){volumeLabel.text=s("ГРОМКОСТЬ: ${volumeBar.progress}%","EFFECT LEVEL: ${volumeBar.progress}%")}
        updateVolumeLabel()
        volumeBar.setOnSeekBarChangeListener(object:SeekBar.OnSeekBarChangeListener{
            override fun onProgressChanged(bar:SeekBar?,value:Int,fromUser:Boolean){updateVolumeLabel()}
            override fun onStartTrackingTouch(bar:SeekBar?){}
            override fun onStopTrackingTouch(bar:SeekBar?){prefs.edit().putInt("sound_fx_volume",volumeBar.progress).apply()}
        })
        soundPanel.addView(volumeLabel,LinearLayout.LayoutParams(-1,-2).apply{topMargin=dp(8)})
        soundPanel.addView(volumeBar)
        soundPanel.addView(button(s("ПРОСЛУШАТЬ ЭФФЕКТ","TEST SOUND")){playUiSound("BOOT",true)},LinearLayout.LayoutParams(-1,dp(44)).apply{topMargin=dp(8)})
        content.addView(soundPanel,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(15)})

        heading("SYSTEM / SNAPSHOT",s("СОСТОЯНИЕ СИСТЕМЫ","SYSTEM SNAPSHOT"),s("Текущие данные приложения. Статус движка не подменяется визуальной индикацией.","Live app data. Engine status is not replaced with decorative indicators."))
        fun statusLine(label:String,value:String){
            val line=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL;setPadding(dp(13),dp(12),dp(13),dp(12));background=bg(p.panel,p.raised)}
            line.addView(txt(label,10f,p.muted,true),LinearLayout.LayoutParams(0,-2,1f))
            line.addView(txt(value,11f,p.text,true))
            content.addView(line,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(7)})
        }
        statusLine("ENGINE",if(health.optBoolean("ok"))"ONLINE" else "NOT VERIFIED")
        statusLine("TASK QUEUE",tasks.length().toString())
        statusLine("AUDIO",if(prefs.getBoolean("sound_fx_enabled",true))"ENABLED" else "MUTED")
        statusLine("ICON PACK",prefs.getString("icon_pack","NEON") ?: "NEON")
        content.addView(button(s("ОБНОВИТЬ СИСТЕМНЫЕ ДАННЫЕ","REFRESH SYSTEM DATA")){refresh();playUiSound("SUCCESS")},LinearLayout.LayoutParams(-1,dp(46)).apply{topMargin=dp(8);bottomMargin=dp(14)})
        content.addView(button(s("← НАЗАД НА ГЛАВНУЮ","← BACK TO HOME")){page="HOME";render()},LinearLayout.LayoutParams(-1,dp(46)))
    }

    private fun icon3dSettings(){
        val prefs=getSharedPreferences("samurai_launcher",0)
        val p=c()
        val panel=LinearLayout(this).apply{
            orientation=LinearLayout.VERTICAL
            setPadding(dp(14),dp(12),dp(14),dp(12))
            background=bg(p.panel,p.raised)
        }
        val motion=CheckBox(this).apply{
            text=s("ЖИВОЕ ВРАЩЕНИЕ 3D","LIVE 3D ROTATION")
            setTextColor(p.text)
            typeface=Typeface.create(selectedTypeface(),Typeface.BOLD)
            buttonTintList=android.content.res.ColorStateList.valueOf(p.accent)
            isChecked=prefs.getBoolean("icon_3d_motion",false)
            setOnCheckedChangeListener{_,checked->
                prefs.edit().putBoolean("icon_3d_motion",checked).apply()
                render()
            }
        }
        panel.addView(motion)
        panel.addView(txt(s("Анимация повышает нагрузку на графику и расход батареи. По умолчанию выключена.","Animation increases GPU load and battery use. Off by default."),10f,p.muted))
        fun addTuning(key:String,title:String,default:Int){
            val label=txt("",10f,p.accent,true)
            val bar=SeekBar(this).apply{
                max=100
                progress=prefs.getInt(key,default).coerceIn(0,100)
                progressTintList=android.content.res.ColorStateList.valueOf(p.accent)
                thumbTintList=android.content.res.ColorStateList.valueOf(p.accent)
            }
            fun update(){label.text="$title: ${bar.progress}%"}
            update()
            bar.setOnSeekBarChangeListener(object:SeekBar.OnSeekBarChangeListener{
                override fun onProgressChanged(seekBar:SeekBar?,value:Int,fromUser:Boolean){update()}
                override fun onStartTrackingTouch(seekBar:SeekBar?){}
                override fun onStopTrackingTouch(seekBar:SeekBar?){
                    prefs.edit().putInt(key,bar.progress).apply()
                    render()
                }
            })
            panel.addView(label,LinearLayout.LayoutParams(-1,-2).apply{topMargin=dp(9)})
            panel.addView(bar)
        }
        addTuning("icon_3d_glow",s("СВЕЧЕНИЕ И КОНТРОВЫЙ СВЕТ","RIM LIGHT / GLOW"),72)
        addTuning("icon_3d_depth",s("ГЛУБИНА ОБЪЁМА","3D DEPTH"),75)
        panel.addView(button(s("МАТЕРИАЛ 3D · ВЫБРАТЬ","3D MATERIAL · SELECT")){
            val values=listOf("TITANIUM","OBSIDIAN","GLASS")
            val labels=listOf(
                s("Титан · холодный полированный металл","Titanium · polished cool metal"),
                s("Обсидиан · тёмный глянцевый сплав","Obsidian · dark glossy alloy"),
                s("Стекло · мягкие отражения","Glass · soft reflections")
            )
            val current=prefs.getString("icon_3d_material","TITANIUM")
            AlertDialog.Builder(this)
                .setTitle(s("МАТЕРИАЛ ОБЪЁМНЫХ ИКОНОК","3D ICON MATERIAL"))
                .setSingleChoiceItems(labels.toTypedArray(),values.indexOf(current).coerceAtLeast(0)){dialog,which->
                    prefs.edit().putString("icon_3d_material",values[which]).apply()
                    dialog.dismiss()
                    render()
                }
                .setNegativeButton(s("ОТМЕНА","CANCEL"),null)
                .show()
        },LinearLayout.LayoutParams(-1,dp(44)).apply{topMargin=dp(10)})
        content.addView(panel,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(16)})
    }

    private fun sidePanelSettings(){
        val prefs=getSharedPreferences("samurai_launcher",0)
        val p=c()
        val panel=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(dp(16),dp(8),dp(16),dp(8))}
        val enabled=CheckBox(this).apply{
            text=s("БОКОВОЙ 3D-КОНТУР","SIDE 3D RAIL")
            setTextColor(p.text);buttonTintList=android.content.res.ColorStateList.valueOf(p.accent)
            isChecked=prefs.getBoolean("side_rail_enabled",true)
        }
        panel.addView(enabled)
        val styleValues=listOf("FORGED","TITANIUM","NEON")
        val styleLabels=listOf(s("КОВАНЫЙ МЕТАЛЛ","FORGED METAL"),s("ТИТАНОВЫЙ СПЛАВ","TITANIUM ALLOY"),s("НЕОНОВАЯ КРОМКА","NEON EDGE"))
        val styleButton=button(s("МАТЕРИАЛ БОКОВОЙ ГРАНИ","SIDE EDGE MATERIAL")){
            val current=prefs.getString("side_rail_style","FORGED")
            AlertDialog.Builder(this).setTitle(s("МАТЕРИАЛ БОКОВОЙ ГРАНИ","SIDE EDGE MATERIAL"))
                .setSingleChoiceItems(styleLabels.toTypedArray(),styleValues.indexOf(current).coerceAtLeast(0)){dialog,which->
                    prefs.edit().putString("side_rail_style",styleValues[which]).apply()
                    dialog.dismiss();render()
                }.setNegativeButton(s("ОТМЕНА","CANCEL"),null).show()
        }
        panel.addView(styleButton,LinearLayout.LayoutParams(-1,dp(42)).apply{topMargin=dp(6)})
        var strength=prefs.getInt("side_rail_strength",78).coerceIn(0,100)
        val strengthLabel=txt("",10f,p.accent,true)
        val strengthBar=SeekBar(this).apply{max=100;progress=strength;progressTintList=android.content.res.ColorStateList.valueOf(p.accent);thumbTintList=android.content.res.ColorStateList.valueOf(p.accent)}
        fun updateStrength(){strengthLabel.text=s("ЯРКОСТЬ КРОМКИ: $strength%","EDGE INTENSITY: $strength%")}
        updateStrength()
        strengthBar.setOnSeekBarChangeListener(object:SeekBar.OnSeekBarChangeListener{
            override fun onProgressChanged(bar:SeekBar?,value:Int,fromUser:Boolean){strength=value;updateStrength()}
            override fun onStartTrackingTouch(bar:SeekBar?){}
            override fun onStopTrackingTouch(bar:SeekBar?){}
        })
        var width=prefs.getInt("side_rail_width",7).coerceIn(3,14)
        val widthLabel=txt("",10f,p.accent,true)
        val widthBar=SeekBar(this).apply{max=11;progress=width-3;progressTintList=android.content.res.ColorStateList.valueOf(p.accent);thumbTintList=android.content.res.ColorStateList.valueOf(p.accent)}
        fun updateWidth(){widthLabel.text=s("ТОЛЩИНА ГРАНИ: $width dp","EDGE WIDTH: $width dp")}
        updateWidth()
        widthBar.setOnSeekBarChangeListener(object:SeekBar.OnSeekBarChangeListener{
            override fun onProgressChanged(bar:SeekBar?,value:Int,fromUser:Boolean){width=value+3;updateWidth()}
            override fun onStartTrackingTouch(bar:SeekBar?){}
            override fun onStopTrackingTouch(bar:SeekBar?){}
        })
        panel.addView(strengthLabel,LinearLayout.LayoutParams(-1,-2).apply{topMargin=dp(10)})
        panel.addView(strengthBar)
        panel.addView(widthLabel,LinearLayout.LayoutParams(-1,-2).apply{topMargin=dp(8)})
        panel.addView(widthBar)
        panel.addView(txt(s("Настройки влияют на боковую грань карточек. Вращение 3D остаётся выключенным отдельно для экономии батареи.","Controls the side edge on cards. 3D rotation remains a separate setting to preserve battery."),10f,p.muted))
        AlertDialog.Builder(this).setTitle(s("БОКОВОЙ ДИЗАЙН · X10","SIDE DESIGN · X10")).setView(panel)
            .setNegativeButton(s("ОТМЕНА","CANCEL"),null)
            .setPositiveButton(s("ПРИМЕНИТЬ","APPLY")){_,_->
                prefs.edit().putBoolean("side_rail_enabled",enabled.isChecked)
                    .putInt("side_rail_strength",strength).putInt("side_rail_width",width).apply()
                render()
            }.show()
    }

    private fun themePage(){
        val p=c()
        val prefs=getSharedPreferences("samurai_launcher",0)
        val selected=prefs.getString("theme","OBSIDIAN") ?: "OBSIDIAN"
        heading("COLOR SYSTEM / X10",s("ЦВЕТОВАЯ СИСТЕМА","COLOR SYSTEM"),s("16 готовых цветовых тем и отдельная настройка собственной палитры.","16 curated color themes plus a custom palette editor."))
        val preview=LinearLayout(this).apply{
            orientation=LinearLayout.VERTICAL
            setPadding(dp(17),dp(15),dp(17),dp(15))
            background=GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(p.raised,p.panel,p.bg)).apply{cornerRadius=dp(22).toFloat();setStroke(dp(1),p.accent)}
        }
        val previewTop=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL}
        previewTop.addView(depthIcon(DeckDepthIconView.Kind.PALETTE),LinearLayout.LayoutParams(dp(54),dp(54)).apply{marginEnd=dp(12)})
        val previewNames=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL}
        previewNames.addView(txt(s("ТЕКУЩАЯ ТЕМА","ACTIVE THEME"),9f,p.accent,true))
        previewNames.addView(txt(selected,17f,p.text,true).apply{setPadding(0,dp(4),0,0)})
        previewTop.addView(previewNames,LinearLayout.LayoutParams(0,-2,1f))
        preview.addView(previewTop)
        preview.addView(txt(s("SAMURAI X10  ·  ДУМАЙ. ПРОВЕРЯЙ. ВЫПОЛНЯЙ.","SAMURAI X10  ·  THINK. VERIFY. EXECUTE."),13f,p.text,true).apply{typeface=selectedTypeface();setPadding(0,dp(13),0,dp(11))})
        val sample=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL}
        listOf(p.bg,p.panel,p.raised,p.accent,p.text,p.muted).forEach{color->
            sample.addView(View(this).apply{background=GradientDrawable().apply{cornerRadius=dp(7).toFloat();setColor(color);setStroke(dp(1),0x557F9BAF)}},LinearLayout.LayoutParams(0,dp(23),1f).apply{marginEnd=dp(5)})
        }
        preview.addView(sample)
        content.addView(preview,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(17)})

        heading("COLOR SPECTRUM · X10",s("НАСЫЩЕННЫЕ ЦВЕТОВЫЕ СИСТЕМЫ","SATURATED COLOR SYSTEMS"),s("16 глубоких неоновых тем. В каждой — собственный спектр из шести выразительных оттенков.","16 deep neon themes. Each has its own spectrum of six vivid tones."))
        val themes=listOf(
            Triple("OBSIDIAN",s("Графит · электрический синий","Graphite · electric blue"),intArrayOf(Color.rgb(6,11,23),Color.rgb(20,31,54),Color.rgb(65,190,255),Color.rgb(0,255,220),Color.rgb(145,95,255),Color.rgb(240,246,255))),
            Triple("VIOLET",s("Аметист · холодный циан","Amethyst · cold cyan"),intArrayOf(Color.rgb(12,8,25),Color.rgb(39,24,62),Color.rgb(180,125,255),Color.rgb(0,225,255),Color.rgb(255,70,190),Color.rgb(247,242,255))),
            Triple("CRIMSON",s("Бордо · раскалённый алый","Burgundy · hot crimson"),intArrayOf(Color.rgb(20,7,16),Color.rgb(53,18,37),Color.rgb(255,45,90),Color.rgb(255,125,35),Color.rgb(255,0,150),Color.rgb(255,242,244))),
            Triple("VENOM",s("Ядовитый лайм · изумруд","Toxic lime · emerald"),intArrayOf(Color.rgb(3,10,8),Color.rgb(12,43,28),Color.rgb(190,255,0),Color.rgb(0,255,130),Color.rgb(0,220,210),Color.rgb(239,255,224))),
            Triple("VENOM_DEEP",s("Чёрный нефрит · кислотный лайм","Black jade · acid lime"),intArrayOf(Color.rgb(1,5,4),Color.rgb(8,31,22),Color.rgb(174,255,0),Color.rgb(0,255,95),Color.rgb(0,200,150),Color.rgb(235,255,241))),
            Triple("DEEP_ABYSS",s("Индиго · ледяная бирюза","Indigo · ice teal"),intArrayOf(Color.rgb(3,7,18),Color.rgb(13,27,51),Color.rgb(66,220,205),Color.rgb(0,255,230),Color.rgb(50,120,255),Color.rgb(232,246,255))),
            Triple("CYBER_AURORA",s("Северное сияние · бирюза и лайм","Aurora · teal and lime"),intArrayOf(Color.rgb(3,8,20),Color.rgb(10,20,48),Color.rgb(0,255,210),Color.rgb(60,255,125),Color.rgb(120,100,255),Color.rgb(236,250,255))),
            Triple("NEON_TIDE",s("Морская глубина · электрический циан","Ocean depth · electric cyan"),intArrayOf(Color.rgb(2,12,18),Color.rgb(5,30,43),Color.rgb(0,238,255),Color.rgb(0,150,255),Color.rgb(0,255,190),Color.rgb(230,255,255))),
            Triple("ULTRAVIOLET",s("Ультрафиолет · фуксия","Ultraviolet · fuchsia"),intArrayOf(Color.rgb(10,4,25),Color.rgb(27,10,55),Color.rgb(214,72,255),Color.rgb(255,35,190),Color.rgb(75,80,255),Color.rgb(255,242,255))),
            Triple("PRISM",s("Призма · спектр розового и синего","Prism · pink and blue spectrum"),intArrayOf(Color.rgb(10,6,24),Color.rgb(27,16,52),Color.rgb(255,70,180),Color.rgb(80,90,255),Color.rgb(0,230,255),Color.rgb(255,246,252))),
            Triple("SOLAR_FLARE",s("Плазма · огонь и золото","Plasma · fire and gold"),intArrayOf(Color.rgb(22,7,5),Color.rgb(49,17,12),Color.rgb(255,105,25),Color.rgb(255,205,35),Color.rgb(255,55,90),Color.rgb(255,247,229))),
            Triple("TOXIC_CIRCUIT",s("Токсичный контур · кислотные тона","Toxic circuit · acid tones"),intArrayOf(Color.rgb(4,12,5),Color.rgb(13,34,10),Color.rgb(194,255,0),Color.rgb(70,255,0),Color.rgb(0,255,150),Color.rgb(246,255,225))),
            Triple("ARCTIC_FIRE",s("Арктика · лёд и лазурь","Arctic · ice and azure"),intArrayOf(Color.rgb(3,12,25),Color.rgb(9,29,55),Color.rgb(56,190,255),Color.rgb(0,255,255),Color.rgb(95,120,255),Color.rgb(241,250,255))),
            Triple("MAGENTA_STORM",s("Магента · неоновая буря","Magenta · neon storm"),intArrayOf(Color.rgb(18,4,22),Color.rgb(43,10,52),Color.rgb(255,35,210),Color.rgb(150,45,255),Color.rgb(255,90,125),Color.rgb(255,241,255))),
            Triple("EMERALD_PULSE",s("Изумруд · энергия зелёного","Emerald · green energy"),intArrayOf(Color.rgb(2,15,12),Color.rgb(6,39,29),Color.rgb(0,255,150),Color.rgb(0,230,190),Color.rgb(145,255,0),Color.rgb(229,255,242))),
            Triple("BLUE_NOVA",s("Синяя сверхновая · кобальт","Blue nova · cobalt"),intArrayOf(Color.rgb(3,8,26),Color.rgb(10,21,58),Color.rgb(65,105,255),Color.rgb(0,210,255),Color.rgb(150,70,255),Color.rgb(239,244,255)))
        )
        fun themeTile(item:Triple<String,String,IntArray>):View{
            val id=item.first
            val active=selected==id
            val tile=LinearLayout(this).apply{
                orientation=LinearLayout.VERTICAL
                setPadding(dp(12),dp(12),dp(12),dp(12))
                background=GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(if(active)p.raised else p.panel,p.bg)).apply{cornerRadius=dp(17).toFloat();setStroke(dp(if(active)2 else 1),if(active)p.accent else 0x334A7180)}
                setOnClickListener{prefs.edit().putString("theme",id).apply();render()}
            }
            val titleRow=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL}
            titleRow.addView(txt(id,12f,p.text,true),LinearLayout.LayoutParams(0,-2,1f))
            if(active)titleRow.addView(txt("✓",14f,p.accent,true))
            tile.addView(titleRow)
            tile.addView(txt(item.second,10f,p.muted).apply{setPadding(0,dp(4),0,dp(9));minLines=2})
            val swatches=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;clipToOutline=true;background=GradientDrawable().apply{cornerRadius=dp(6).toFloat()}}
            swatches.background=GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT,item.third).apply{cornerRadius=dp(7).toFloat()}
            tile.addView(swatches,LinearLayout.LayoutParams(-1,dp(15)))
            val toneDots=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL}
            item.third.drop(2).forEach{color->toneDots.addView(View(this).apply{background=GradientDrawable().apply{shape=GradientDrawable.OVAL;setColor(color);setStroke(dp(1),0x557FFFFFFFL.toInt())}},LinearLayout.LayoutParams(dp(13),dp(13)).apply{marginEnd=dp(5);topMargin=dp(7)})}
            tile.addView(toneDots)
            return tile
        }
        for(i in themes.indices step 2){
            val row=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL}
            row.addView(themeTile(themes[i]),LinearLayout.LayoutParams(0,-2,1f).apply{marginEnd=dp(7)})
            if(i+1<themes.size)row.addView(themeTile(themes[i+1]),LinearLayout.LayoutParams(0,-2,1f))
            content.addView(row,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(8)})
        }
        content.addView(button(s("СОБСТВЕННАЯ ПАЛИТРА · HSV / 6 ЦВЕТОВ","CUSTOM PALETTE · HSV / 6 COLORS")){paletteDialog()},LinearLayout.LayoutParams(-1,dp(48)).apply{topMargin=dp(4);bottomMargin=dp(16)})

    }

    private fun stylePage(){
        val p=c()
        val prefs=getSharedPreferences("samurai_launcher",0)
        heading("PERSONALIZATION / X10",s("СТУДИЯ ОФОРМЛЕНИЯ","APPEARANCE STUDIO"),s("Типографика, 3D-иконки, рамки, обложка и элементы интерфейса.","Typography, 3D icons, frames, cover and interface elements."))
        val themeShortcut=LinearLayout(this).apply{
            orientation=LinearLayout.HORIZONTAL
            gravity=Gravity.CENTER_VERTICAL
            setPadding(dp(13),dp(10),dp(13),dp(10))
            background=GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(p.raised,p.panel,p.bg)).apply{cornerRadius=dp(18).toFloat();setStroke(dp(1),p.accent)}
            setOnClickListener{page="COLOR";render()}
            addView(depthIcon(DeckDepthIconView.Kind.PALETTE),LinearLayout.LayoutParams(dp(48),dp(48)).apply{marginEnd=dp(11)})
            val labels=LinearLayout(this@LauncherActivity).apply{orientation=LinearLayout.VERTICAL}
            labels.addView(txt(s("ЦВЕТОВЫЕ ТЕМЫ","COLOR THEMES"),9f,p.accent,true))
            labels.addView(txt(prefs.getString("theme","OBSIDIAN") ?: "OBSIDIAN",15f,p.text,true).apply{setPadding(0,dp(3),0,0)})
            addView(labels,LinearLayout.LayoutParams(0,-2,1f))
            addView(txt("↗",22f,p.accent,true))
        }
        content.addView(themeShortcut,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(16)})

        val preview=LinearLayout(this).apply{
            orientation=LinearLayout.VERTICAL
            setPadding(dp(17),dp(15),dp(17),dp(15))
            background=GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(p.raised,p.panel,p.bg)).apply{cornerRadius=dp(22).toFloat();setStroke(dp(1),p.accent)}
        }
        val previewTop=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL}
        previewTop.addView(depthIcon(DeckDepthIconView.Kind.PALETTE),LinearLayout.LayoutParams(dp(54),dp(54)).apply{marginEnd=dp(12)})
        val previewNames=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL}
        previewNames.addView(txt(s("ТЕКУЩАЯ ТЕМА","ACTIVE THEME"),9f,p.accent,true))
        previewNames.addView(txt(selected,17f,p.text,true).apply{setPadding(0,dp(4),0,0)})
        previewTop.addView(previewNames,LinearLayout.LayoutParams(0,-2,1f))
        preview.addView(previewTop)
        preview.addView(txt(s("SAMURAI X10  ·  ДУМАЙ. ПРОВЕРЯЙ. ВЫПОЛНЯЙ.","SAMURAI X10  ·  THINK. VERIFY. EXECUTE."),13f,p.text,true).apply{typeface=selectedTypeface();setPadding(0,dp(13),0,dp(11))})
        val sample=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL}
        listOf(p.bg,p.panel,p.raised,p.accent,p.text,p.muted).forEach{color->
            sample.addView(View(this).apply{background=GradientDrawable().apply{cornerRadius=dp(7).toFloat();setColor(color);setStroke(dp(1),0x557F9BAF)}},LinearLayout.LayoutParams(0,dp(23),1f).apply{marginEnd=dp(5)})
        }
        preview.addView(sample)
        content.addView(preview,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(17)})

        heading("COLOR SPECTRUM · X10",s("НАСЫЩЕННЫЕ ЦВЕТОВЫЕ СИСТЕМЫ","SATURATED COLOR SYSTEMS"),s("16 глубоких неоновых тем. В каждой — собственный спектр из шести выразительных оттенков.","16 deep neon themes. Each has its own spectrum of six vivid tones."))
        val themes=listOf(
            Triple("OBSIDIAN",s("Графит · электрический синий","Graphite · electric blue"),intArrayOf(Color.rgb(6,11,23),Color.rgb(20,31,54),Color.rgb(65,190,255),Color.rgb(0,255,220),Color.rgb(145,95,255),Color.rgb(240,246,255))),
            Triple("VIOLET",s("Аметист · холодный циан","Amethyst · cold cyan"),intArrayOf(Color.rgb(12,8,25),Color.rgb(39,24,62),Color.rgb(180,125,255),Color.rgb(0,225,255),Color.rgb(255,70,190),Color.rgb(247,242,255))),
            Triple("CRIMSON",s("Бордо · раскалённый алый","Burgundy · hot crimson"),intArrayOf(Color.rgb(20,7,16),Color.rgb(53,18,37),Color.rgb(255,45,90),Color.rgb(255,125,35),Color.rgb(255,0,150),Color.rgb(255,242,244))),
            Triple("VENOM",s("Ядовитый лайм · изумруд","Toxic lime · emerald"),intArrayOf(Color.rgb(3,10,8),Color.rgb(12,43,28),Color.rgb(190,255,0),Color.rgb(0,255,130),Color.rgb(0,220,210),Color.rgb(239,255,224))),
            Triple("VENOM_DEEP",s("Чёрный нефрит · кислотный лайм","Black jade · acid lime"),intArrayOf(Color.rgb(1,5,4),Color.rgb(8,31,22),Color.rgb(174,255,0),Color.rgb(0,255,95),Color.rgb(0,200,150),Color.rgb(235,255,241))),
            Triple("DEEP_ABYSS",s("Индиго · ледяная бирюза","Indigo · ice teal"),intArrayOf(Color.rgb(3,7,18),Color.rgb(13,27,51),Color.rgb(66,220,205),Color.rgb(0,255,230),Color.rgb(50,120,255),Color.rgb(232,246,255))),
            Triple("CYBER_AURORA",s("Северное сияние · бирюза и лайм","Aurora · teal and lime"),intArrayOf(Color.rgb(3,8,20),Color.rgb(10,20,48),Color.rgb(0,255,210),Color.rgb(60,255,125),Color.rgb(120,100,255),Color.rgb(236,250,255))),
            Triple("NEON_TIDE",s("Морская глубина · электрический циан","Ocean depth · electric cyan"),intArrayOf(Color.rgb(2,12,18),Color.rgb(5,30,43),Color.rgb(0,238,255),Color.rgb(0,150,255),Color.rgb(0,255,190),Color.rgb(230,255,255))),
            Triple("ULTRAVIOLET",s("Ультрафиолет · фуксия","Ultraviolet · fuchsia"),intArrayOf(Color.rgb(10,4,25),Color.rgb(27,10,55),Color.rgb(214,72,255),Color.rgb(255,35,190),Color.rgb(75,80,255),Color.rgb(255,242,255))),
            Triple("PRISM",s("Призма · спектр розового и синего","Prism · pink and blue spectrum"),intArrayOf(Color.rgb(10,6,24),Color.rgb(27,16,52),Color.rgb(255,70,180),Color.rgb(80,90,255),Color.rgb(0,230,255),Color.rgb(255,246,252))),
            Triple("SOLAR_FLARE",s("Плазма · огонь и золото","Plasma · fire and gold"),intArrayOf(Color.rgb(22,7,5),Color.rgb(49,17,12),Color.rgb(255,105,25),Color.rgb(255,205,35),Color.rgb(255,55,90),Color.rgb(255,247,229))),
            Triple("TOXIC_CIRCUIT",s("Токсичный контур · кислотные тона","Toxic circuit · acid tones"),intArrayOf(Color.rgb(4,12,5),Color.rgb(13,34,10),Color.rgb(194,255,0),Color.rgb(70,255,0),Color.rgb(0,255,150),Color.rgb(246,255,225))),
            Triple("ARCTIC_FIRE",s("Арктика · лёд и лазурь","Arctic · ice and azure"),intArrayOf(Color.rgb(3,12,25),Color.rgb(9,29,55),Color.rgb(56,190,255),Color.rgb(0,255,255),Color.rgb(95,120,255),Color.rgb(241,250,255))),
            Triple("MAGENTA_STORM",s("Магента · неоновая буря","Magenta · neon storm"),intArrayOf(Color.rgb(18,4,22),Color.rgb(43,10,52),Color.rgb(255,35,210),Color.rgb(150,45,255),Color.rgb(255,90,125),Color.rgb(255,241,255))),
            Triple("EMERALD_PULSE",s("Изумруд · энергия зелёного","Emerald · green energy"),intArrayOf(Color.rgb(2,15,12),Color.rgb(6,39,29),Color.rgb(0,255,150),Color.rgb(0,230,190),Color.rgb(145,255,0),Color.rgb(229,255,242))),
            Triple("BLUE_NOVA",s("Синяя сверхновая · кобальт","Blue nova · cobalt"),intArrayOf(Color.rgb(3,8,26),Color.rgb(10,21,58),Color.rgb(65,105,255),Color.rgb(0,210,255),Color.rgb(150,70,255),Color.rgb(239,244,255)))
        )
        fun themeTile(item:Triple<String,String,IntArray>):View{
            val id=item.first
            val active=selected==id
            val tile=LinearLayout(this).apply{
                orientation=LinearLayout.VERTICAL
                setPadding(dp(12),dp(12),dp(12),dp(12))
                background=GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(if(active)p.raised else p.panel,p.bg)).apply{cornerRadius=dp(17).toFloat();setStroke(dp(if(active)2 else 1),if(active)p.accent else 0x334A7180)}
                setOnClickListener{prefs.edit().putString("theme",id).apply();render()}
            }
            val titleRow=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL}
            titleRow.addView(txt(id,12f,p.text,true),LinearLayout.LayoutParams(0,-2,1f))
            if(active)titleRow.addView(txt("✓",14f,p.accent,true))
            tile.addView(titleRow)
            tile.addView(txt(item.second,10f,p.muted).apply{setPadding(0,dp(4),0,dp(9));minLines=2})
            val swatches=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;clipToOutline=true;background=GradientDrawable().apply{cornerRadius=dp(6).toFloat()}}
            swatches.background=GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT,item.third).apply{cornerRadius=dp(7).toFloat()}
            tile.addView(swatches,LinearLayout.LayoutParams(-1,dp(15)))
            val toneDots=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL}
            item.third.drop(2).forEach{color->toneDots.addView(View(this).apply{background=GradientDrawable().apply{shape=GradientDrawable.OVAL;setColor(color);setStroke(dp(1),0x557FFFFFFFL.toInt())}},LinearLayout.LayoutParams(dp(13),dp(13)).apply{marginEnd=dp(5);topMargin=dp(7)})}
            tile.addView(toneDots)
            return tile
        }
        for(i in themes.indices step 2){
            val row=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL}
            row.addView(themeTile(themes[i]),LinearLayout.LayoutParams(0,-2,1f).apply{marginEnd=dp(7)})
            if(i+1<themes.size)row.addView(themeTile(themes[i+1]),LinearLayout.LayoutParams(0,-2,1f))
            content.addView(row,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(8)})
        }
        content.addView(button(s("СОБСТВЕННАЯ ПАЛИТРА · HSV / 6 ЦВЕТОВ","CUSTOM PALETTE · HSV / 6 COLORS")){paletteDialog()},LinearLayout.LayoutParams(-1,dp(48)).apply{topMargin=dp(4);bottomMargin=dp(16)})

    }

    private fun stylePage(){
        val p=c()
        val prefs=getSharedPreferences("samurai_launcher",0)
        heading("PERSONALIZATION / X10",s("СТУДИЯ ОФОРМЛЕНИЯ","APPEARANCE STUDIO"),s("Типографика, 3D-иконки, рамки, обложка и элементы интерфейса.","Typography, 3D icons, frames, cover and interface elements."))
        val themeShortcut=LinearLayout(this).apply{
            orientation=LinearLayout.HORIZONTAL
            gravity=Gravity.CENTER_VERTICAL
            setPadding(dp(13),dp(10),dp(13),dp(10))
            background=GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(p.raised,p.panel,p.bg)).apply{cornerRadius=dp(18).toFloat();setStroke(dp(1),p.accent)}
            setOnClickListener{page="COLOR";render()}
            addView(depthIcon(DeckDepthIconView.Kind.PALETTE),LinearLayout.LayoutParams(dp(48),dp(48)).apply{marginEnd=dp(11)})
            val labels=LinearLayout(this@LauncherActivity).apply{orientation=LinearLayout.VERTICAL}
            labels.addView(txt(s("ЦВЕТОВЫЕ ТЕМЫ","COLOR THEMES"),9f,p.accent,true))
            labels.addView(txt(prefs.getString("theme","OBSIDIAN") ?: "OBSIDIAN",15f,p.text,true).apply{setPadding(0,dp(3),0,0)})
            addView(labels,LinearLayout.LayoutParams(0,-2,1f))
            addView(txt("↗",22f,p.accent,true))
        }
        content.addView(themeShortcut,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(16)})
        heading("TYPE / ICONOGRAPHY",s("ТИПОГРАФИКА И ЗНАКИ","TYPE & ICONOGRAPHY"),s("Предпросмотр шрифтов и выбор набора значков интерфейса.","Preview bundled typefaces and choose the interface icon pack."))
        val typeRow=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL;setPadding(dp(13),dp(12),dp(13),dp(12));background=bg(p.panel,p.raised)}
        typeRow.addView(depthIcon(DeckDepthIconView.Kind.MODULES),LinearLayout.LayoutParams(dp(43),dp(43)).apply{marginEnd=dp(11)})
        val typeLabels=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL}
        typeLabels.addView(txt(s("АКТИВНЫЙ ШРИФТ","ACTIVE TYPEFACE"),9f,p.accent,true))
        typeLabels.addView(txt(prefs.getString("font_family","SANS") ?: "SANS",14f,p.text,true))
        typeLabels.addView(txt("SAMURAI X10  ·  AaБб  012345",11f,p.muted).apply{typeface=selectedTypeface();setPadding(0,dp(3),0,0)})
        typeRow.addView(typeLabels,LinearLayout.LayoutParams(0,-2,1f))
        typeRow.setOnClickListener{fontDialog()}
        content.addView(typeRow,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(8)})
        content.addView(button(s("ВЫБРАТЬ ШРИФТЫ · LIVE PREVIEW","CHOOSE TYPEFACE · LIVE PREVIEW")){fontDialog()},LinearLayout.LayoutParams(-1,dp(44)).apply{bottomMargin=dp(8)})
        content.addView(button(s("НАБОР ИКОНОК · ВЫБРАТЬ","ICON PACK · SELECT")){iconDialog()},LinearLayout.LayoutParams(-1,dp(44)).apply{bottomMargin=dp(16)})
        heading("TRUE 3D / MATERIAL LAB",s("НАСТРОЙКА ЭКСКЛЮЗИВНОГО 3D","EXCLUSIVE 3D CONTROL"),s("Регулируй объём, контровой свет, материал и вращение каждой 3D-иконки.","Tune depth, rim lighting, materials and rotation for 3D icons."))
        icon3dSettings()
        content.addView(button(s("ЭКСКЛЮЗИВНАЯ РАМКА КАЖДОЙ ИКОНКИ · 6 СТИЛЕЙ","EXCLUSIVE FRAME FOR EVERY ICON · 6 STYLES")){iconFrameStyleDialog()},LinearLayout.LayoutParams(-1,dp(44)).apply{bottomMargin=dp(7)})
        content.addView(button(s("ИНТЕНСИВНОСТЬ КОНТУРА ИКОНОК","ICON FRAME INTENSITY")){iconFrameStrengthDialog()},LinearLayout.LayoutParams(-1,dp(44)).apply{bottomMargin=dp(8)})
        val iconFramePreview=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER;setPadding(dp(8),dp(8),dp(8),dp(8));background=bg(p.panel,p.raised)}
        listOf(DeckDepthIconView.Kind.HOME,DeckDepthIconView.Kind.ENGINE,DeckDepthIconView.Kind.SHIELD,DeckDepthIconView.Kind.MODULES).forEachIndexed{index,kind->
            iconFramePreview.addView(depthIcon(kind),LinearLayout.LayoutParams(dp(54),dp(54)).apply{if(index<3)marginEnd=dp(7)})
        }
        content.addView(iconFramePreview,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(16)})
        heading("SIDE ARMOR / X10",s("БОКОВЫЕ 3D-ПАНЕЛИ","SIDE 3D PANELS"),s("Металлическая боковая грань, контурная подсветка и точная регулировка толщины.","Machined side rail, rim lighting and adjustable edge thickness."))
        content.addView(button(s("НАСТРОИТЬ БОКОВЫЕ ГРАНИ","CUSTOMIZE SIDE EDGES")){sidePanelSettings()},LinearLayout.LayoutParams(-1,dp(44)).apply{bottomMargin=dp(16)})
        content.addView(button(s("НАСТРОИТЬ БЫСТРЫЕ ИКОНКИ","CUSTOMIZE QUICK ICONS")){manageQuickAccessIcons()},LinearLayout.LayoutParams(-1,dp(44)).apply{bottomMargin=dp(8)})
        heading("FRAME / MATERIAL",s("РАМКА И МАТЕРИАЛ","FRAME & MATERIAL"),s("Выбери форму рамки и настрой её толщину. Изменения применяются к обложке и верхнему блоку.","Choose a frame design and adjust its thickness. Applies to the cover and hero panel."))
        val framePreview=FrameLayout(this).apply{
            background=GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(p.raised,p.panel,p.bg)).apply{cornerRadius=dp(18).toFloat()}
            addView(txt("SAMURAI X10  ·  PREMIUM FRAME",12f,p.text,true).apply{gravity=Gravity.CENTER},FrameLayout.LayoutParams(-1,dp(74)))
            addView(View(this@LauncherActivity).apply{background=premiumCoverFrame(p);isClickable=false},FrameLayout.LayoutParams(-1,-1))
        }
        content.addView(framePreview,LinearLayout.LayoutParams(-1,dp(74)).apply{bottomMargin=dp(8)})
        content.addView(button(s("ВЫБРАТЬ ДИЗАЙН РАМКИ","CHOOSE FRAME DESIGN")){frameStyleDialog()},LinearLayout.LayoutParams(-1,dp(44)).apply{bottomMargin=dp(7)})
        content.addView(button(s("ТОЛЩИНА И ВЫРАЖЕННОСТЬ РАМКИ","FRAME THICKNESS & DEPTH")){frameWeightDialog()},LinearLayout.LayoutParams(-1,dp(44)).apply{bottomMargin=dp(16)})

        heading("IDENTITY / BACKDROP",s("ОБЛОЖКА И ИДЕНТИЧНОСТЬ","COVER & IDENTITY"),s("Измени никнейм, обложку, логотип и фон. Изображения выбираются из файлов устройства.","Change the nickname, cover, logo and wallpaper using images from your device."))
        val cover=imageDrawable("home_cover_uri")
        val coverFrame=FrameLayout(this).apply{
            background=bg(p.panel,p.raised);clipToOutline=true
        }
        if(cover!=null)coverFrame.addView(ImageView(this).apply{setImageDrawable(cover);scaleType=ImageView.ScaleType.CENTER_CROP},FrameLayout.LayoutParams(-1,-1))
        val coverOverlay=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;gravity=Gravity.BOTTOM;setPadding(dp(13),dp(13),dp(13),dp(12));background=ColorDrawable(0x99040A14.toInt())}
        coverOverlay.addView(txt(s("ПРЕДПРОСМОТР ОБЛОЖКИ","COVER PREVIEW"),9f,Color.WHITE,true))
        coverOverlay.addView(txt(prefs.getString("nickname","SAMURAI") ?: "SAMURAI",19f,Color.WHITE,true))
        coverFrame.addView(coverOverlay,FrameLayout.LayoutParams(-1,-1))
        coverFrame.addView(View(this).apply{background=premiumCoverFrame(p);isClickable=false;isFocusable=false},FrameLayout.LayoutParams(-1,-1))
        if(cover==null)coverFrame.addView(txt(s("Обложка ещё не выбрана","No cover image selected"),12f,p.muted).apply{gravity=Gravity.CENTER},FrameLayout.LayoutParams(-1,-1))
        content.addView(coverFrame,LinearLayout.LayoutParams(-1,dp(116)).apply{bottomMargin=dp(9)})
        content.addView(button(s("ИЗМЕНИТЬ НИКНЕЙМ","EDIT NICKNAME")){nicknameDialog()},LinearLayout.LayoutParams(-1,dp(44)).apply{bottomMargin=dp(7)})
        content.addView(button(s("ВЫБРАТЬ ОБЛОЖКУ ГЛАВНОГО ЭКРАНА","SELECT HOME COVER")){pickImage(7104)},LinearLayout.LayoutParams(-1,dp(44)).apply{bottomMargin=dp(7)})
        content.addView(button(s("ВЫБРАТЬ ЛОГОТИП В ШАПКЕ","SELECT HEADER LOGO")){pickImage(7102)},LinearLayout.LayoutParams(-1,dp(44)).apply{bottomMargin=dp(7)})
        content.addView(button(s("УСТАНОВИТЬ ФОНОВОЕ ИЗОБРАЖЕНИЕ","SET WALLPAPER")){pickImage(7101)},LinearLayout.LayoutParams(-1,dp(44)).apply{bottomMargin=dp(16)})

        heading("RESET / SAFETY",s("СБРОС НАСТРОЕК","RESET OPTIONS"),s("Сброс выполняется только после отдельного подтверждения.","Reset requires a separate confirmation."))
        content.addView(button(s("СБРОСИТЬ ФОН И ЛОГОТИП","RESET WALLPAPER + LOGO")){getSharedPreferences("samurai_launcher",0).edit().remove("wallpaper_uri").remove("logo_uri").remove("home_cover_uri").apply();render()},LinearLayout.LayoutParams(-1,dp(44)).apply{bottomMargin=dp(8)})
        content.addView(button(s("СБРОСИТЬ ВСЁ ОФОРМЛЕНИЕ","RESET ALL APPEARANCE")){AlertDialog.Builder(this).setMessage(s("Вернуть стандартную тему и удалить пользовательские настройки внешнего вида?","Reset theme and remove custom appearance settings?")).setNegativeButton(s("Отмена","Cancel"),null).setPositiveButton(s("Сбросить","Reset")){_,_->prefs.edit().remove("theme").remove("nickname").remove("wallpaper_uri").remove("home_cover_uri").remove("logo_uri").remove("custom_bg").remove("custom_panel").remove("custom_raised").remove("custom_accent").remove("custom_text").remove("custom_muted").remove("font_family").remove("icon_pack").remove("icon_frame_style").remove("icon_frame_strength").apply();render()}.show()},LinearLayout.LayoutParams(-1,dp(44)))
    }
    private fun nicknameDialog(){
        val input=EditText(this).apply{typeface=selectedTypeface();setSingleLine(true);setText(getSharedPreferences("samurai_launcher",0).getString("nickname","SAMURAI"));hint=s("Никнейм","Nickname")}
        AlertDialog.Builder(this).setTitle(s("Имя лаунчера","Launcher name")).setView(input).setNegativeButton(s("Отмена","Cancel"),null).setPositiveButton(s("Сохранить","Save")){_,_->getSharedPreferences("samurai_launcher",0).edit().putString("nickname",input.text.toString().trim().take(24).ifBlank{"SAMURAI"}).apply();render()}.show()
    }
    private fun fontDialog(){
        val choices=listOf(
            "ORBITRON" to s("Orbitron · футуристичный дисплей","Orbitron · futuristic display"),
            "EXO2" to s("Exo 2 · технологичный интерфейс","Exo 2 · technical interface"),
            "RAJDHANI" to s("Rajdhani · узкий спортивный","Rajdhani · condensed sport"),
            "OXANIUM" to s("Oxanium · геометрический sci-fi","Oxanium · geometric sci-fi"),
            "MONTSERRAT" to s("Montserrat · чистый современный","Montserrat · clean modern"),
            "SANS" to s("Системный · нейтральный","System · neutral")
        )
        val prefs=getSharedPreferences("samurai_launcher",0)
        val current=prefs.getString("font_family","SANS")
        val list=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(dp(16),dp(6),dp(16),dp(6))}
        val scroll=ScrollView(this).apply{addView(list)}
        val dialog=AlertDialog.Builder(this).setTitle(s("Шрифт · живой предпросмотр","Font · live preview")).setView(scroll).setNegativeButton(s("Закрыть","Close"),null).create()
        choices.forEach { (id,label) ->
            val item=LinearLayout(this).apply{
                orientation=LinearLayout.VERTICAL
                setPadding(dp(12),dp(10),dp(12),dp(10))
                background=bg(if(id==current)c().raised else c().panel,if(id==current)c().accent else c().raised)
                setOnClickListener{prefs.edit().putString("font_family",id).apply();dialog.dismiss();render()}
            }
            item.addView(txt(label,11f,c().muted,true))
            item.addView(TextView(this).apply{
                text="SAMURAI X10  ·  AaБб  012345"
                textSize=20f
                setTextColor(c().text)
                typeface=typefaceFor(id)
                setPadding(0,dp(5),0,0)
            })
            list.addView(item,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(7)})
        }
        dialog.show()
    }

    private fun applySystemIcon(pack:String) {
        val aliases=listOf("NEON" to "LauncherIconNeon","MINIMAL" to "LauncherIconMinimal","SAMURAI" to "LauncherIconSamurai","MONO" to "LauncherIconMono")
        val target=aliases.firstOrNull{it.first==pack} ?: error("Unknown icon pack")
        val pm=packageManager
        // Enable target first, then disable other entries.
        pm.setComponentEnabledSetting(android.content.ComponentName(this,"$packageName.${target.second}"),android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_ENABLED,android.content.pm.PackageManager.DONT_KILL_APP)
        aliases.filter{it.first!=pack}.forEach { (_,className) ->
            pm.setComponentEnabledSetting(android.content.ComponentName(this,"$packageName.$className"),android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_DISABLED,android.content.pm.PackageManager.DONT_KILL_APP)
        }
    }

    private fun iconDialog(){
        val packs=listOf(
            Triple("NEON",s("NEON / ПЛАЗМА","NEON / PLASMA"),s("Холодный свет и яркие акценты","Cold light and vivid accents")),
            Triple("MINIMAL",s("MINIMAL / ТИТАН","MINIMAL / TITANIUM"),s("Сдержанный металл и чистые формы","Restrained metal and clean forms")),
            Triple("SAMURAI",s("SAMURAI / КРАСНЫЙ КОД","SAMURAI / RED CODE"),s("Боевой янтарь и раскалённый красный","Warrior amber and hot crimson")),
            Triple("MONO",s("MONO / МОНОХРОМ","MONO / MONOCHROME"),s("Стальной монохром без лишнего цвета","Steel monochrome, no excess color"))
        )
        val prefs=getSharedPreferences("samurai_launcher",0)
        val current=prefs.getString("icon_pack","NEON") ?: "NEON"
        val grid=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(dp(13),dp(8),dp(13),dp(8))}
        val dialog=AlertDialog.Builder(this)
            .setTitle(s("3D ICON ARMORY · X10","3D ICON ARMORY · X10"))
            .setView(ScrollView(this).apply{isFillViewport=true;addView(grid)})
            .setNegativeButton(s("ЗАКРЫТЬ","CLOSE"),null).create()
        val previewViews=mutableListOf<DeckDepthIconView>()
        dialog.setOnDismissListener{
            previewViews.forEach{view->runCatching{view.onPause()};depthViews.remove(view)}
            previewViews.clear()
        }
        packs.chunked(2).forEach{group->
            val row=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL}
            group.forEachIndexed{index,item->
                val selected=item.first==current
                val tile=LinearLayout(this).apply{
                    orientation=LinearLayout.VERTICAL
                    gravity=Gravity.CENTER
                    setPadding(dp(8),dp(10),dp(8),dp(10))
                    background=GradientDrawable(GradientDrawable.Orientation.TL_BR,
                        intArrayOf(if(selected)c().raised else c().panel,c().bg)).apply{
                        cornerRadius=dp(18).toFloat()
                        setStroke(dp(if(selected)2 else 1),if(selected)c().accent else 0x557FBDD8)
                    }
                    setOnClickListener{
                        prefs.edit().putString("icon_pack",item.first).apply()
                        runCatching{applySystemIcon(item.first)}.onFailure{
                            toast(s("Внутренние иконки изменены; значок Android не обновился: ","Interface icons changed; Android icon did not refresh: ")+(it.message ?: ""))
                        }
                        dialog.dismiss()
                        render()
                    }
                }
                val previewIcon=depthIcon(DeckDepthIconView.Kind.SHIELD,item.first)
                previewViews.add(previewIcon)
                tile.addView(previewIcon,LinearLayout.LayoutParams(dp(76),dp(76)))
                tile.addView(txt(item.second,10f,if(selected)c().accent else c().text,true).apply{gravity=Gravity.CENTER;setPadding(0,dp(4),0,dp(2))})
                tile.addView(txt(item.third,8.5f,c().muted).apply{gravity=Gravity.CENTER;minLines=2;maxLines=2})
                if(selected)tile.addView(txt("✓  "+s("АКТИВЕН","ACTIVE"),8f,c().accent,true).apply{setPadding(0,dp(5),0,0)})
                row.addView(tile,LinearLayout.LayoutParams(0,-2,1f).apply{if(index<group.lastIndex)marginEnd=dp(8)})
            }
            if(group.size<2)row.addView(View(this),LinearLayout.LayoutParams(0,dp(1),1f))
            grid.addView(row,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(8)})
        }
        dialog.show()
    }

    private fun paletteDialog(){
        val fields=listOf(
            Triple("custom_bg",s("Фон","Background"),"#060B17"),
            Triple("custom_panel",s("Панели","Panels"),"#0D1527"),
            Triple("custom_raised",s("Карточки и кнопки","Cards and buttons"),"#141F36"),
            Triple("custom_accent",s("Акцент","Accent"),"#41BEFF"),
            Triple("custom_text",s("Основной текст","Primary text"),"#F0F6FF"),
            Triple("custom_muted",s("Вторичный текст","Secondary text"),"#8B9DB8")
        )
        val prefs=getSharedPreferences("samurai_launcher",0)
        val form=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(dp(16),dp(8),dp(16),dp(8))}
        fields.forEach{(key,label,fallback)->
            val color=runCatching{Color.parseColor(prefs.getString(key,fallback))}.getOrDefault(Color.parseColor(fallback))
            val row=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL;setPadding(0,dp(7),0,dp(7))}
            val swatch=View(this).apply{background=GradientDrawable().apply{shape=GradientDrawable.RECTANGLE;cornerRadius=dp(9).toFloat();setColor(color);setStroke(dp(1),c().muted)}}
            row.addView(swatch,LinearLayout.LayoutParams(dp(42),dp(42)).apply{marginEnd=dp(12)})
            val names=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL}
            names.addView(txt(label,13f,c().text,true))
            names.addView(txt(String.format("#%06X",0xFFFFFF and color),10f,c().muted))
            row.addView(names,LinearLayout.LayoutParams(0,-2,1f))
            row.addView(button(s("ВЫБРАТЬ","PICK")){showColorPicker(key,label,fallback)})
            row.setOnClickListener{showColorPicker(key,label,fallback)}
            form.addView(row)
            form.addView(View(this).apply{setBackgroundColor(c().raised)},LinearLayout.LayoutParams(-1,dp(1)))
        }
        AlertDialog.Builder(this).setTitle(s("ЦВЕТОВАЯ ПАЛИТРА · ПРЕДПРОСМОТР","COLOR PALETTE · LIVE PREVIEW"))
            .setMessage(s("Выбери цвет визуально. Каждый оттенок можно настроить отдельно.","Choose each color visually and adjust it independently."))
            .setView(ScrollView(this).apply{addView(form)}).setPositiveButton(s("ГОТОВО","DONE"),null).show()
    }

    private fun showColorPicker(key:String,label:String,fallback:String){
        val prefs=getSharedPreferences("samurai_launcher",0)
        val initial=runCatching{Color.parseColor(prefs.getString(key,fallback))}.getOrDefault(Color.parseColor(fallback))
        val hsv=FloatArray(3);Color.colorToHSV(initial,hsv)
        val panel=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(dp(18),dp(8),dp(18),dp(8))}
        val preview=TextView(this).apply{
            text=s("ЖИВОЙ ПРЕДПРОСМОТР","LIVE PREVIEW")
            typeface=Typeface.create(selectedTypeface(),Typeface.BOLD)
            textSize=18f;gravity=Gravity.CENTER;setTextColor(Color.WHITE)
            setPadding(dp(8),dp(18),dp(8),dp(18))
            elevation=dp(3).toFloat()
        }
        val hex=txt("",11f,c().text,true).apply{gravity=Gravity.CENTER;setPadding(0,dp(7),0,dp(4))}
        val hexInput=EditText(this).apply{
            hint="#41BEFF"
            setSingleLine(true)
            gravity=Gravity.CENTER
            textSize=14f
            typeface=Typeface.create("monospace",Typeface.BOLD)
            setTextColor(c().text);setHintTextColor(c().muted)
            inputType=InputType.TYPE_CLASS_TEXT
            background=bg(c().raised,c().accent)
            setPadding(dp(12),dp(9),dp(12),dp(9))
            contentDescription=s("HEX-код цвета","Color HEX code")
        }
        var syncingHex=false
        fun update(){
            val color=Color.HSVToColor(hsv)
            preview.background=GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(color,Color.rgb(Color.red(color)/2,Color.green(color)/2,Color.blue(color)/2))).apply{
                cornerRadius=dp(15).toFloat();setStroke(dp(1),Color.WHITE)
            }
            hex.text=String.format("#%06X   RGB %d, %d, %d",0xFFFFFF and color,Color.red(color),Color.green(color),Color.blue(color))
            if(!hexInput.hasFocus()){
                syncingHex=true
                hexInput.setText(String.format("#%06X",0xFFFFFF and color))
                syncingHex=false
            }
        }
        hexInput.addTextChangedListener(object:android.text.TextWatcher{
            override fun beforeTextChanged(value:CharSequence?,start:Int,count:Int,after:Int){}
            override fun onTextChanged(value:CharSequence?,start:Int,before:Int,count:Int){
                if(syncingHex)return
                val raw=value?.toString()?.trim().orEmpty()
                if(raw.matches(Regex("#?[0-9A-Fa-f]{6}"))){
                    runCatching{Color.parseColor(if(raw.startsWith("#"))raw else "#$raw")}.onSuccess{Color.colorToHSV(it,hsv);update()}
                }
            }
            override fun afterTextChanged(value:android.text.Editable?){}
        })
        panel.addView(preview,LinearLayout.LayoutParams(-1,dp(82)))
        panel.addView(hex)
        panel.addView(hexInput,LinearLayout.LayoutParams(-1,dp(46)).apply{bottomMargin=dp(9)})
        panel.addView(View(this).apply{background=GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT,intArrayOf(Color.RED,Color.YELLOW,Color.GREEN,Color.CYAN,Color.BLUE,Color.MAGENTA,Color.RED)).apply{cornerRadius=dp(5).toFloat()}},LinearLayout.LayoutParams(-1,dp(13)).apply{bottomMargin=dp(5)})
        val presetRow=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER}
        listOf(0xFF41BEFF.toInt(),0xFF00E6B8.toInt(),0xFFC65CFF.toInt(),0xFFFF4F78.toInt(),0xFFFFB84D.toInt(),0xFFEAF4FF.toInt(),0xFF101827.toInt()).forEach{preset->
            presetRow.addView(View(this).apply{
                background=GradientDrawable().apply{shape=GradientDrawable.OVAL;setColor(preset);setStroke(dp(1),0x887FBDD8.toInt())}
                setOnClickListener{hexInput.clearFocus();Color.colorToHSV(preset,hsv);update()}
                contentDescription=String.format("#%06X",0xFFFFFF and preset)
            },LinearLayout.LayoutParams(dp(29),dp(29)).apply{marginEnd=dp(7);topMargin=dp(6);bottomMargin=dp(8)})
        }
        panel.addView(presetRow)
        fun slider(title:String,maxValue:Int,progress:Int,change:(Int)->Unit){
            panel.addView(txt(title,11f,c().text,true))
            val seek=SeekBar(this).apply{max=maxValue;this.progress=progress}
            seek.setOnSeekBarChangeListener(object:SeekBar.OnSeekBarChangeListener{
                override fun onProgressChanged(bar:SeekBar?,value:Int,fromUser:Boolean){change(value);update()}
                override fun onStartTrackingTouch(bar:SeekBar?){}
                override fun onStopTrackingTouch(bar:SeekBar?){}
            })
            panel.addView(seek,LinearLayout.LayoutParams(-1,dp(38)))
        }
        slider(s("ОТТЕНОК · ЦВЕТОВАЯ ШКАЛА","HUE · COLOR SPECTRUM"),360,hsv[0].toInt()){hsv[0]=it.toFloat()}
        slider(s("НАСЫЩЕННОСТЬ","SATURATION"),100,(hsv[1]*100).toInt()){hsv[1]=it/100f}
        slider(s("ЯРКОСТЬ","BRIGHTNESS"),100,(hsv[2]*100).toInt()){hsv[2]=it/100f}
        update()
        AlertDialog.Builder(this).setTitle(label).setView(ScrollView(this).apply{addView(panel)})
            .setNegativeButton(s("ОТМЕНА","CANCEL"),null)
            .setPositiveButton(s("ПРИМЕНИТЬ","APPLY")){_,_->
                val color=Color.HSVToColor(hsv)
                prefs.edit().putString(key,String.format("#%06X",0xFFFFFF and color)).putString("theme","CUSTOM").apply()
                render()
            }.show()
    }

    private fun engineDialog(){
        val old=EngineConnectionConfig.load(this);val form=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(dp(20),dp(8),dp(20),0)}
        val url=EditText(this).apply{typeface=selectedTypeface();hint="https://engine.example";setSingleLine(true);setText(old.baseUrl);inputType=InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI}
        val token=EditText(this).apply{typeface=selectedTypeface();hint="SAMURAI_API_TOKEN";setSingleLine(true);setText(old.apiToken);inputType=InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD}
        form.addView(url);form.addView(token)
        AlertDialog.Builder(this).setTitle(s("Подключение движка","Engine connection")).setView(form).setNegativeButton(s("Отмена","Cancel"),null).setPositiveButton(s("Сохранить","Save")){_,_->runCatching{EngineConnectionConfig.save(this,EngineConnection(url.text.toString().trim(),token.text.toString()))}.onSuccess{toast(s("Настройки движка сохранены","Engine settings saved"));refresh();page="ENGINE";render()}.onFailure{toast(s("Ошибка: ","Error: ")+it.message)}}.show()
    }
    private fun deviceDialog(){
        val old=DeviceAgentConfig.load(this);val form=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(dp(20),dp(8),dp(20),0)}
        val url=EditText(this).apply{hint="https://engine.example";setSingleLine(true);setText(old.baseUrl);inputType=InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI}
        val token=EditText(this).apply{typeface=selectedTypeface();hint="SAMURAI_DEVICE_AGENT_TOKEN";setSingleLine(true);setText(old.token);inputType=InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD}
        val observe=Switch(this).apply{text=s("Отправлять дерево интерфейса","Send accessibility tree");isChecked=old.observationsEnabled}
        val execute=Switch(this).apply{text=s("Получать команды устройства","Receive device commands");isChecked=old.executionEnabled}
        form.addView(txt(s("Токен устройства отдельный от основного API-токена.","Device token is separate from the main API token."),12f,c().muted));form.addView(url);form.addView(token);form.addView(observe);form.addView(execute)
        AlertDialog.Builder(this).setTitle(s("Агент устройства","Device Agent")).setView(form).setNegativeButton(s("Отмена","Cancel"),null).setPositiveButton(s("Сохранить","Save")){_,_->runCatching{DeviceAgentConfig.save(this,old.copy(baseUrl=url.text.toString().trim().trimEnd('/'),token=token.text.toString(),observationsEnabled=observe.isChecked,executionEnabled=execute.isChecked))}.onSuccess{toast(s("Настройки устройства сохранены","Device settings saved"));page="DEVICE";render()}.onFailure{toast(s("Ошибка: ","Error: ")+it.message)}}.show()
    }
    private fun refresh(){
        val cfg=EngineConnectionConfig.load(this)
        if(cfg.baseUrl.isBlank()){healthText=s("URL ДВИЖКА НЕ ЗАДАН","ENGINE URL NOT SET");health=JSONObject();tasks=JSONArray();if(::headerStatus.isInitialized)headerStatus.text=healthText;return}
        healthText=s("ПРОВЕРКА ДВИЖКА","CHECKING ENGINE");if(::headerStatus.isInitialized)headerStatus.text=healthText
        io.execute{
            var h=JSONObject();var list=JSONArray();var msg=s("ДВИЖОК НЕДОСТУПЕН","ENGINE UNREACHABLE")
            try{h=JSONObject(request(cfg.baseUrl,"/api/health",null));msg=if(h.optBoolean("ok"))s("ДВИЖОК HTTP OK · v","ENGINE HTTP OK · v")+h.optString("version","?") else s("ОШИБКА СОСТОЯНИЯ","HEALTH INVALID");if(cfg.apiToken.isNotBlank())list=JSONArray(request(cfg.baseUrl,"/api/tasks",cfg.apiToken))else msg+=" · "+s("НЕТ API TOKEN","API TOKEN MISSING")}catch(e:Exception){msg=s("ОШИБКА ДВИЖКА · ","ENGINE ERROR · ")+(e.message?:e.javaClass.simpleName)}
            val fh=h;val fl=list;val fm=msg;main.post{health=fh;tasks=fl;healthText=fm;if(::headerStatus.isInitialized)render()}
        }
    }
    private fun request(base:String,path:String,token:String?):String{
        val con=(URL(base.trimEnd('/')+path).openConnection() as HttpURLConnection).apply{requestMethod="GET";connectTimeout=5000;readTimeout=8000;instanceFollowRedirects=false;useCaches=false;setRequestProperty("Accept","application/json");setRequestProperty("Cache-Control","no-store");if(!token.isNullOrBlank())setRequestProperty("Authorization","Bearer "+token)}
        try{val code=con.responseCode;if(code !in 200..299)throw IllegalStateException("HTTP "+code);return con.inputStream.bufferedReader().use{it.readText()}}finally{con.disconnect()}
    }
    private fun toast(s:String)=Toast.makeText(this,s,Toast.LENGTH_SHORT).show()
}
