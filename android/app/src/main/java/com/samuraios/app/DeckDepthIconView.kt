package com.samuraios.app

import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.opengl.GLES20
import android.opengl.GLSurfaceView
import android.opengl.Matrix
import android.util.Log
import kotlin.math.*

/**
 * Mesh-based semantic icon renderer.
 * Geometry is rendered by OpenGL ES 2.0 with perspective, depth, normals,
 * diffuse/specular lighting and real 3D primitives (not Canvas extrusion).
 */
class DeckDepthIconView(context: Context, private val kind: Kind, packOverride: String? = null, frameAccent: Int = 0xFF5AD7F2.toInt()) : GLSurfaceView(context) {
    enum class Kind { HOME, ENGINE, DEVICE, TASKS, SHIELD, MODULES, LOGS, PALETTE }

    private val prefs = context.getSharedPreferences("samurai_launcher", Context.MODE_PRIVATE)
    private val pack = packOverride ?: (prefs.getString("icon_pack", "NEON") ?: "NEON")
    private val motion = prefs.getBoolean("icon_3d_motion", false)
    private val glow = prefs.getInt("icon_3d_glow", 72).coerceIn(0, 100) / 100f
    private val depth = prefs.getInt("icon_3d_depth", 75).coerceIn(0, 100) / 100f
    private val material = prefs.getString("icon_3d_material", "TITANIUM") ?: "TITANIUM"

    init {
        setEGLContextClientVersion(2)
        setEGLConfigChooser(8, 8, 8, 8, 16, 0)
        holder.setFormat(PixelFormat.TRANSLUCENT)
        val frameStyle = prefs.getString("icon_frame_style", "KATANA") ?: "KATANA"
        val frameStrength = prefs.getInt("icon_frame_strength", 82).coerceIn(0, 100) / 100f
        setRenderer(MeshRenderer(kind, pack, glow, depth, material, motion, frameStyle, frameStrength))
        renderMode = if (motion) RENDERMODE_CONTINUOUSLY else RENDERMODE_WHEN_DIRTY
        setZOrderOnTop(false)
        contentDescription = kind.name.lowercase()
        setBackgroundColor(Color.TRANSPARENT)
        requestRender()
    }

    private class MeshRenderer(private val kind: Kind, private val pack: String, private val glow: Float, private val depth: Float, private val material: String, private val motion: Boolean, private val frameStyle: String, private val frameStrength: Float) : GLSurfaceView.Renderer {
        private var program = 0
        private var pos = 0
        private var normal = 0
        private var mvpLoc = 0
        private var modelLoc = 0
        private var colorLoc = 0
        private var lightLoc = 0
        private var projection = FloatArray(16)
        private val view = FloatArray(16)
        private val model = FloatArray(16)
        private val mvp = FloatArray(16)
        private val pv = FloatArray(16)
        private val inverseModel = FloatArray(16)
        private val normalMatrix = FloatArray(16)
        private var glowLoc = 0
        private var metalLoc = 0
        private var normalLoc = 0
        private val stack = ArrayList<FloatArray>()
        private var angle = -17f

        private val accent: FloatArray = when (pack) {
            "SAMURAI" -> when(kind) {
                Kind.ENGINE -> rgb(255,111,61); Kind.DEVICE -> rgb(255,190,74)
                Kind.SHIELD -> rgb(255,79,91); Kind.PALETTE -> rgb(255,120,190)
                else -> rgb(255,75,64)
            }
            "MINIMAL" -> when(kind) {
                Kind.ENGINE -> rgb(128,190,220); Kind.DEVICE -> rgb(170,190,210)
                Kind.SHIELD -> rgb(150,205,190); Kind.PALETTE -> rgb(195,175,220)
                else -> rgb(190,207,222)
            }
            "MONO" -> rgb(220,225,232)
            else -> when(kind) {
                Kind.HOME -> rgb(255,190,76); Kind.ENGINE -> rgb(58,224,204)
                Kind.DEVICE -> rgb(85,165,255); Kind.TASKS -> rgb(111,226,142)
                Kind.SHIELD -> rgb(91,164,255); Kind.MODULES -> rgb(180,126,255)
                Kind.LOGS -> rgb(255,166,83); Kind.PALETTE -> rgb(255,102,190)
            }
        }

        override fun onSurfaceCreated(gl: javax.microedition.khronos.opengles.GL10?, config: javax.microedition.khronos.egl.EGLConfig?) {
            GLES20.glClearColor(0f,0f,0f,0f)
            GLES20.glEnable(GLES20.GL_DEPTH_TEST)
            GLES20.glEnable(GLES20.GL_CULL_FACE)
            GLES20.glCullFace(GLES20.GL_BACK)
            GLES20.glEnable(GLES20.GL_BLEND)
            GLES20.glBlendFunc(GLES20.GL_SRC_ALPHA,GLES20.GL_ONE_MINUS_SRC_ALPHA)
            val vertex = """
                uniform mat4 uMvp;
                uniform mat4 uModel;
                uniform mat4 uNormalMatrix;
                attribute vec3 aPosition;
                attribute vec3 aNormal;
                varying vec3 vNormal;
                varying vec3 vPosition;
                void main() {
                    vec4 world = uModel * vec4(aPosition,1.0);
                    vPosition = world.xyz;
                    vNormal = normalize((uNormalMatrix * vec4(aNormal,0.0)).xyz);
                    gl_Position = uMvp * vec4(aPosition,1.0);
                }
            """.trimIndent()
            val fragment = """
                precision mediump float;
                uniform vec4 uColor;
                uniform vec3 uLight;
                uniform float uGlow;
                uniform float uMetal;
                varying vec3 vNormal;
                varying vec3 vPosition;
                void main() {
                    vec3 n = normalize(vNormal);
                    vec3 l = normalize(uLight - vPosition);
                    vec3 v = normalize(vec3(0.0,0.0,4.0) - vPosition);
                    float diff = max(dot(n,l),0.0);
                    vec3 h = normalize(l+v);
                    float specPower = mix(18.0,72.0,uMetal);
                    float spec = pow(max(dot(n,h),0.0),specPower);
                    float rim = pow(1.0-max(dot(n,v),0.0),2.35);
                    float edge = pow(1.0-max(dot(n,v),0.0),5.0);
                    float ambient = mix(0.16,0.30,uMetal);
                    vec3 base = uColor.rgb * (ambient + 0.76*diff);
                    vec3 metalFlash = mix(vec3(0.82,0.91,1.0),uColor.rgb,0.34);
                    vec3 result = base + metalFlash*(0.22+0.72*uMetal)*spec
                                  + uColor.rgb*(0.08+0.46*uGlow)*rim
                                  + mix(vec3(0.24,0.55,0.72),uColor.rgb,0.62)*(0.12+0.42*uGlow)*edge;
                    gl_FragColor = vec4(result,uColor.a);
                }
            """.trimIndent()
            program = GLES20.glCreateProgram()
            val vs=shader(GLES20.GL_VERTEX_SHADER,vertex)
            val fs=shader(GLES20.GL_FRAGMENT_SHADER,fragment)
            if(vs==0 || fs==0){
                GLES20.glDeleteProgram(program)
                program=0
                return
            }
            GLES20.glAttachShader(program,vs)
            GLES20.glAttachShader(program,fs)
            GLES20.glLinkProgram(program)
            GLES20.glDeleteShader(vs)
            GLES20.glDeleteShader(fs)
            val linkStatus=IntArray(1)
            GLES20.glGetProgramiv(program,GLES20.GL_LINK_STATUS,linkStatus,0)
            if(linkStatus[0]==0){
                Log.e("Samurai3D","Program link failed: "+GLES20.glGetProgramInfoLog(program))
                GLES20.glDeleteProgram(program)
                program=0
                return
            }
            pos=GLES20.glGetAttribLocation(program,"aPosition")
            normal=GLES20.glGetAttribLocation(program,"aNormal")
            mvpLoc=GLES20.glGetUniformLocation(program,"uMvp")
            modelLoc=GLES20.glGetUniformLocation(program,"uModel")
            normalLoc=GLES20.glGetUniformLocation(program,"uNormalMatrix")
            glowLoc=GLES20.glGetUniformLocation(program,"uGlow")
            metalLoc=GLES20.glGetUniformLocation(program,"uMetal")
            colorLoc=GLES20.glGetUniformLocation(program,"uColor")
            lightLoc=GLES20.glGetUniformLocation(program,"uLight")
            Matrix.setLookAtM(view,0,0f,0f,4.4f,0f,0f,0f,0f,1f,0f)
        }

        override fun onSurfaceChanged(gl: javax.microedition.khronos.opengles.GL10?, width: Int, height: Int) {
            GLES20.glViewport(0,0,width,height)
            val ratio=width.toFloat()/height.coerceAtLeast(1)
            Matrix.frustumM(projection,0,-ratio*1.24f,ratio*1.24f,-1.24f,1.24f,2.5f,10f)
        }

        override fun onDrawFrame(gl: javax.microedition.khronos.opengles.GL10?) {
            GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT or GLES20.GL_DEPTH_BUFFER_BIT)
            if(program==0) return
            GLES20.glUseProgram(program)
            Matrix.setIdentityM(model,0)
            Matrix.rotateM(model,0,angle,0f,1f,0f)
            Matrix.rotateM(model,0,-9f,1f,0f,0f)
            Matrix.scaleM(model,0,1f,1f,0.86f+depth*0.28f)
            if (motion) angle = (angle + 0.32f) % 360f
            drawScene()
        }

        private fun drawScene() {
            drawForgedFrame()
            when(kind) {
                Kind.HOME -> {
                    box(0f,-0.18f,0f,0.94f,0.78f,0.58f,accent)
                    box(-0.43f,0.34f,0f,0.16f,0.82f,0.62f,accent,0f,0f,-39f)
                    box(0.43f,0.34f,0f,0.16f,0.82f,0.62f,accent,0f,0f,39f)
                    box(0f,-0.39f,0.32f,0.27f,0.43f,0.08f,rgb(15,34,55))
                    box(0f,-0.03f,0.35f,0.56f,0.035f,0.025f,rgb(230,245,255))
                    box(-0.48f,-0.18f,0.34f,0.035f,0.40f,0.035f,rgb(230,245,255))
                    box(0.48f,-0.18f,0.34f,0.035f,0.40f,0.035f,rgb(230,245,255))
                    sphere(0.17f,-0.25f,0.39f,0.035f,rgb(235,248,255))
                    sphere(-0.69f,-0.42f,0.08f,0.075f,rgb(20,48,67))
                    sphere(0.69f,-0.42f,0.08f,0.075f,rgb(20,48,67))
                }
                Kind.ENGINE -> {
                    torus(0f,0f,0f,0.63f,0.12f,rgb(145,177,201))
                    torus(0f,0f,0.10f,0.48f,0.075f,accent)
                    for(i in 0 until 8) {
                        val a=i*PI/4
                        box(cos(a).toFloat()*0.57f,sin(a).toFloat()*0.57f,0.02f,0.12f,0.25f,0.15f,accent,0f,0f,(i*45+22).toFloat())
                        sphere(cos(a).toFloat()*0.72f,sin(a).toFloat()*0.72f,0.05f,0.045f,rgb(225,242,255))
                    }
                    cylinder(0f,0f,0.10f,0.34f,0.23f,rgb(20,48,67))
                    cylinder(0f,0f,0.31f,0.22f,0.12f,rgb(105,139,164))
                    sphere(0f,0f,0.43f,0.16f,accent)
                    sphere(0f,0f,0.57f,0.065f,rgb(245,252,255))
                }
                Kind.DEVICE -> {
                    box(0f,0f,0f,0.70f,1.18f,0.20f,rgb(150,177,198))
                    box(0f,0.02f,0.125f,0.58f,0.99f,0.045f,rgb(8,23,40))
                    box(0f,0.35f,0.16f,0.36f,0.035f,0.018f,accent)
                    for(i in 0..2) box(-0.05f,-0.02f-i*0.17f,0.16f,0.35f-i*0.035f,0.035f,0.018f,rgb(205,226,242))
                    sphere(0f,0.48f,0.19f,0.055f,accent)
                    sphere(0f,0.48f,0.245f,0.025f,rgb(235,249,255))
                    box(0f,-0.49f,0.18f,0.18f,0.018f,0.018f,rgb(140,173,199))
                    box(-0.73f,0.27f,0f,0.055f,0.20f,0.12f,accent)
                    box(-0.73f,-0.04f,0f,0.055f,0.12f,0.12f,rgb(145,177,201))
                    sphere(0f,-0.53f,0.15f,0.045f,rgb(225,245,255))
                }
                Kind.TASKS -> {
                    box(0f,0f,0f,0.98f,1.20f,0.20f,rgb(178,203,222))
                    box(0f,0f,0.13f,0.88f,1.10f,0.035f,rgb(18,39,60))
                    for(i in 0..2) {
                        val y=0.34f-i*0.32f
                        box(-0.25f,y,0.18f,0.12f,0.12f,0.035f,accent)
                        box(-0.25f,y,0.215f,0.025f,0.065f,0.018f,rgb(245,252,255),0f,0f,-42f)
                        box(-0.21f,y-0.025f,0.22f,0.025f,0.09f,0.018f,rgb(245,252,255),0f,0f,42f)
                        box(0.18f,y,0.18f,0.48f,0.045f,0.025f,rgb(225,240,250))
                        box(0.18f,y-0.075f,0.18f,0.34f,0.018f,0.018f,rgb(94,135,166))
                    }
                }
                Kind.SHIELD -> {
                    shieldMesh(accent)
                    box(-0.78f,0.20f,0.19f,0.055f,0.62f,0.055f,rgb(205,225,242),0f,0f,-8f)
                    box(0.78f,0.20f,0.19f,0.055f,0.62f,0.055f,rgb(205,225,242),0f,0f,8f)
                    box(0f,-0.05f,0.205f,0.10f,0.49f,0.055f,rgb(245,252,255),0f,0f,-42f)
                    box(0.16f,-0.20f,0.215f,0.10f,0.32f,0.055f,rgb(245,252,255),0f,0f,42f)
                    sphere(0f,0.45f,0.20f,0.055f,rgb(245,252,255))
                }
                Kind.MODULES -> {
                    box(-0.27f,0.27f,0f,0.62f,0.62f,0.46f,accent)
                    box(0.31f,-0.29f,0.04f,0.62f,0.62f,0.46f,accent)
                    box(0.31f,0.32f,-0.04f,0.34f,0.34f,0.28f,rgb(30,57,82))
                    box(-0.30f,-0.31f,-0.04f,0.34f,0.34f,0.28f,rgb(30,57,82))
                    box(-0.27f,0.27f,0.25f,0.29f,0.045f,0.025f,rgb(240,250,255))
                    box(0.31f,-0.29f,0.29f,0.29f,0.045f,0.025f,rgb(240,250,255))
                    cylinder(0.0f,0.0f,0.12f,0.15f,0.24f,rgb(140,174,203))
                }
                Kind.LOGS -> {
                    box(0f,0f,0f,1.0f,1.22f,0.20f,rgb(34,58,79))
                    box(0f,0.49f,0.13f,0.70f,0.035f,0.025f,accent)
                    for(i in 0..3) {
                        val y=0.28f-i*0.25f
                        sphere(-0.34f,y,0.15f,0.055f,accent)
                        box(0.12f,y,0.15f,0.43f-i*0.04f,0.045f,0.035f,rgb(221,237,248))
                        box(0.12f,y-0.07f,0.15f,0.27f-i*0.025f,0.018f,0.025f,rgb(104,143,172))
                    }
                }
                Kind.PALETTE -> {
                    sphere(-0.27f,0.25f,0f,0.32f,rgb(255,88,87))
                    sphere(0.20f,0.32f,0.02f,0.30f,rgb(255,198,74))
                    sphere(-0.30f,-0.25f,0.02f,0.29f,rgb(83,220,151))
                    sphere(0.22f,-0.23f,0.03f,0.31f,rgb(77,177,255))
                    sphere(0f,0f,0.16f,0.16f,rgb(18,38,60))
                    torus(0f,0f,0.18f,0.52f,0.045f,accent)
                }
            }
            drawSculptedDetails()
        }

        /** High-detail metalwork layered over the semantic silhouette. */
        private fun drawSculptedDetails() {
            val chrome = rgb(174,194,211)
            val highlight = rgb(231,241,248)
            val darkSteel = rgb(29,43,58)
            val brass = when(frameStyle) {
                "VOID" -> rgb(137,119,224)
                "PRISM" -> rgb(75,202,231)
                "AETHER" -> rgb(88,219,184)
                "TITANIUM" -> rgb(194,211,226)
                "SHOGUN" -> rgb(226,169,83)
                else -> rgb(190,128,78)
            }
            when(kind) {
                Kind.ENGINE -> {
                    // Machined gear crown, hub rings and radial teeth.
                    torus(0f,0f,0.30f,0.79f,0.045f,chrome)
                    torus(0f,0f,0.34f,0.48f,0.035f,brass)
                    for(i in 0 until 12) {
                        val a=i*PI/6
                        val x=cos(a).toFloat()*0.79f
                        val y=sin(a).toFloat()*0.79f
                        box(x,y,0.23f,0.105f,0.15f,0.12f,chrome,0f,0f,(i*30).toFloat())
                        sphere(x,y,0.315f,0.027f,highlight)
                    }
                    cylinder(0f,0f,0.37f,0.29f,0.12f,darkSteel)
                    torus(0f,0f,0.46f,0.25f,0.025f,brass)
                    sphere(0f,0f,0.48f,0.13f,accent)
                    // Crossed forged wrench: rounded steel shaft, open jaw, collars and end cap.
                    cylinder(0.03f,-0.02f,0.59f,0.052f,0.36f,chrome,-39f)
                    sphere(0.03f,-0.02f,0.59f,0.058f,chrome)
                    sphere(0.44f,-0.52f,0.59f,0.060f,chrome)
                    sphere(-0.39f,0.47f,0.59f,0.082f,chrome)
                    cylinder(-0.49f,0.52f,0.59f,0.052f,0.115f,chrome,20f)
                    cylinder(-0.27f,0.34f,0.59f,0.052f,0.115f,chrome,-20f)
                    // Machined grip collar and a dark inset at the handle heel.
                    torus(0.34f,-0.43f,0.63f,0.071f,0.018f,brass)
                    sphere(0.39f,-0.43f,0.59f,0.052f,darkSteel)
                    torus(0.39f,-0.43f,0.635f,0.052f,0.012f,highlight)
                }
                Kind.HOME -> {
                    // Antique mechanical observatory / steam-engine housing.
                    box(0f,-0.52f,0.30f,0.79f,0.12f,0.13f,darkSteel)
                    box(0f,-0.43f,0.39f,0.70f,0.055f,0.045f,brass)
                    for(sx in listOf(-1f,1f)) {
                        torus(sx*0.62f,-0.35f,0.42f,0.22f,0.035f,brass)
                        torus(sx*0.62f,-0.35f,0.45f,0.12f,0.022f,chrome)
                        for(i in 0..3) sphere(sx*0.62f,-0.35f+i*0.07f,0.48f,0.018f,highlight)
                    }
                    cylinder(0f,0.70f,0.05f,0.22f,0.18f,brass)
                    torus(0f,0.70f,0.16f,0.22f,0.035f,chrome)
                    for(i in 0..5) {
                        val x=(i-2.5f)*0.20f
                        box(x,0.46f,0.34f,0.035f,0.16f,0.035f,brass,0f,0f,(i-2.5f)*7f)
                    }
                    // Riveted book-plinth under the machine.
                    for(sx in listOf(-1f,1f)) {
                        sphere(sx*0.72f,-0.64f,0.43f,0.035f,highlight)
                        box(sx*0.42f,-0.64f,0.30f,0.30f,0.025f,0.08f,brass)
                    }
                }
                Kind.DEVICE -> {
                    // Premium handset sculpture: machined rails, optical camera island and controls.
                    box(-0.72f,0f,0.19f,0.045f,1.08f,0.09f,brass)
                    box(0.72f,0f,0.19f,0.045f,1.08f,0.09f,brass)
                    // Camera island with three independent glass lenses and polished retaining rings.
                    box(0.38f,0.70f,0.275f,0.245f,0.235f,0.075f,darkSteel,0f,0f,-8f)
                    for((x,y) in listOf(Triple(0.30f,0.79f,0f),Triple(0.48f,0.63f,0f),Triple(0.29f,0.57f,0f))) {
                        torus(x,y,0.36f,0.073f,0.018f,chrome)
                        cylinder(x,y,0.37f,0.052f,0.025f,rgb(18,35,54))
                        sphere(x-0.012f,y+0.018f,0.405f,0.018f,rgb(49,130,181))
                        sphere(x+0.018f,y-0.018f,0.414f,0.009f,highlight)
                    }
                    sphere(0.53f,0.84f,0.37f,0.027f,rgb(239,202,123))
                    // Earpiece grille, lower speaker ports and charging connector.
                    box(-0.02f,0.91f,0.27f,0.22f,0.025f,0.035f,chrome)
                    for(i in 0..4) sphere(-0.10f+i*0.045f,-0.91f,0.27f,0.012f,highlight)
                    box(0f,-1.01f,0.20f,0.12f,0.035f,0.04f,darkSteel)
                    // Recessed power and volume controls, with raised polished caps.
                    box(-0.76f,0.15f,0.10f,0.045f,0.17f,0.10f,chrome)
                    box(-0.76f,-0.12f,0.10f,0.045f,0.11f,0.10f,brass)
                    box(0.76f,0.20f,0.10f,0.045f,0.13f,0.09f,chrome)
                    // Corner fasteners and side rail glints.
                    for(sx in listOf(-1f,1f)) for(y in listOf(-0.82f,0.82f)) {
                        sphere(sx*0.68f,y,0.25f,0.025f,highlight)
                    }
                    for(y in listOf(-0.55f,0.55f)) {
                        box(-0.72f,y,0.30f,0.018f,0.16f,0.025f,highlight)
                    }
                }
                Kind.TASKS -> {
                    // Forged mission clipboard: raised clamp, three inset task wells and machined hardware.
                    box(0f,0.02f,0.19f,0.78f,1.02f,0.105f,darkSteel,0f,0f,-2f)
                    box(0f,0.02f,0.255f,0.70f,0.94f,0.045f,brass,0f,0f,-2f)
                    box(0f,0.02f,0.285f,0.65f,0.89f,0.035f,rgb(20,37,54),0f,0f,-2f)
                    // Heavy spring clamp with a rolled hinge barrel and two end caps.
                    box(0f,0.88f,0.34f,0.38f,0.13f,0.085f,chrome)
                    cylinder(0f,0.88f,0.405f,0.075f,0.40f,brass,90f)
                    for(sx in listOf(-1f,1f)) {
                        sphere(sx*0.205f,0.88f,0.42f,0.052f,highlight)
                        box(sx*0.13f,0.78f,0.34f,0.045f,0.14f,0.06f,brass,0f,0f,sx*8f)
                    }
                    for((index,y) in listOf(0.43f,0.05f,-0.33f).withIndex()) {
                        // Recessed socket and thick raised checkmark, each with a real shadow step.
                        box(-0.43f,y,0.34f,0.17f,0.17f,0.055f,brass,0f,0f,8f)
                        box(-0.43f,y,0.385f,0.125f,0.125f,0.035f,darkSteel,0f,0f,8f)
                        box(-0.46f,y-0.005f,0.425f,0.035f,0.075f,0.025f,highlight,0f,0f,-42f)
                        box(-0.415f,y+0.018f,0.435f,0.035f,0.12f,0.025f,chrome,0f,0f,42f)
                        // Embossed task lines with a shorter secondary line.
                        box(0.12f,y+0.045f,0.35f,0.34f,0.035f,0.025f,highlight,0f,0f,-1f)
                        box(0.04f,y-0.045f,0.35f,0.25f,0.018f,0.02f,rgb(95,133,157))
                        sphere(0.48f,y+0.02f,0.38f,0.027f,if(index==0) rgb(110,235,160) else brass)
                    }
                    // Exposed corner bolts and lower serial plate.
                    for(sx in listOf(-1f,1f)) for(sy in listOf(-1f,1f)) {
                        sphere(sx*0.62f,sy*0.43f,0.34f,0.032f,chrome)
                    }
                    box(0f,-0.78f,0.34f,0.28f,0.055f,0.035f,brass)
                    for(i in 0..3) box(-0.09f+i*0.06f,-0.78f,0.37f,0.025f,0.018f,0.012f,highlight)
                }
                Kind.SHIELD -> {
                    // Multi-layer armored crest: beveled shoulder plates, raised chevron and central boss.
                    // Side armor plates form a shield silhouette rather than a circular decorative ring.
                    for(sx in listOf(-1f,1f)) {
                        box(sx*0.48f,0.28f,0.27f,0.22f,0.62f,0.09f,darkSteel,0f,0f,-sx*18f)
                        box(sx*0.43f,0.27f,0.33f,0.12f,0.54f,0.055f,brass,0f,0f,-sx*18f)
                        box(sx*0.31f,-0.20f,0.30f,0.18f,0.42f,0.07f,chrome,0f,0f,sx*34f)
                        sphere(sx*0.57f,0.48f,0.39f,0.045f,highlight)
                        sphere(sx*0.42f,-0.43f,0.38f,0.038f,brass)
                    }
                    // Crown ridge and a deep central inset.
                    box(0f,0.64f,0.30f,0.38f,0.11f,0.075f,chrome)
                    box(0f,0.12f,0.34f,0.30f,0.58f,0.075f,darkSteel)
                    box(-0.08f,0.08f,0.405f,0.095f,0.43f,0.055f,brass,0f,0f,-18f)
                    box(0.10f,-0.10f,0.42f,0.095f,0.35f,0.055f,highlight,0f,0f,42f)
                    // Raised center medallion and machined perimeter fasteners.
                    cylinder(0f,0.34f,0.44f,0.12f,0.055f,chrome)
                    sphere(0f,0.34f,0.49f,0.075f,highlight)
                    for(sx in listOf(-1f,1f)) for(y in listOf(0.18f,-0.18f)) {
                        sphere(sx*0.60f,y,0.39f,0.032f,chrome)
                    }
                    box(0f,-0.62f,0.27f,0.25f,0.075f,0.06f,brass,0f,0f,0f)
                }
                Kind.MODULES -> {
                    // Four independently machined modules linked through a raised central power/data hub.
                    for(sx in listOf(-1f,1f)) for(sy in listOf(-1f,1f)) {
                        val x=sx*0.34f; val y=sy*0.34f
                        torus(x,y,0.36f,0.22f,0.025f,chrome)
                        cylinder(x,y,0.38f,0.095f,0.06f,brass)
                        sphere(x,y,0.43f,0.045f,highlight)
                        // Raised socket collars make each module read as a replaceable hardware unit.
                        torus(x,y,0.31f,0.265f,0.018f,brass)
                        for(k in 0 until 4) {
                            val a=k*PI/2
                            sphere(x+cos(a).toFloat()*0.245f,y+sin(a).toFloat()*0.245f,0.34f,0.018f,highlight)
                        }
                    }
                    // Four armored data bridges converge on the central coupling.
                    box(0f,0.34f,0.29f,0.16f,0.23f,0.075f,chrome)
                    box(0f,-0.34f,0.29f,0.16f,0.23f,0.075f,chrome)
                    box(-0.34f,0f,0.29f,0.23f,0.16f,0.075f,chrome)
                    box(0.34f,0f,0.29f,0.23f,0.16f,0.075f,chrome)
                    torus(0f,0f,0.39f,0.19f,0.035f,brass)
                    cylinder(0f,0f,0.40f,0.13f,0.10f,darkSteel)
                    sphere(0f,0f,0.47f,0.085f,accent)
                    torus(0f,0f,0.49f,0.105f,0.018f,highlight)
                    // Eight perimeter locking lugs and visible fastener heads.
                    for(i in 0 until 8) {
                        val a=i*PI/4
                        val x=cos(a).toFloat()*0.78f
                        val y=sin(a).toFloat()*0.78f
                        box(x,y,0.22f,0.07f,0.12f,0.06f,chrome,0f,0f,(i*45).toFloat())
                        sphere(x,y,0.29f,0.027f,brass)
                    }
                }
                Kind.LOGS -> {
                    // Bound archive spine, brass corner guards and embossed index rails.
                    box(-0.72f,0f,0.20f,0.07f,1.12f,0.08f,brass)
                    for(y in listOf(0.78f,0.28f,-0.22f,-0.72f)) {
                        box(0.05f,y,0.20f,0.76f,0.018f,0.04f,brass)
                        sphere(-0.55f,y,0.25f,0.035f,chrome)
                        sphere(0.55f,y,0.25f,0.035f,highlight)
                    }
                    box(0f,0.62f,0.23f,0.92f,0.055f,0.06f,chrome)
                    // Archive binding: articulated spine rings, hinge pins and a raised index tab.
                    for(y in listOf(0.70f,0.23f,-0.24f,-0.71f)) {
                        torus(-0.72f,y,0.30f,0.072f,0.018f,chrome)
                        cylinder(-0.72f,y,0.315f,0.027f,0.035f,brass)
                        sphere(-0.72f,y,0.345f,0.018f,highlight)
                    }
                    box(0.34f,0.91f,0.24f,0.30f,0.10f,0.07f,brass,0f,0f,-7f)
                    box(0.34f,0.91f,0.285f,0.21f,0.045f,0.025f,highlight,0f,0f,-7f)
                    // Fine index graduations make the archive face read as a data ledger.
                    for(i in 0..5) {
                        val x=-0.22f+i*0.105f
                        box(x,-0.91f,0.245f,0.035f,0.055f,0.025f,if(i%2==0) brass else chrome)
                    }
                    for(y in listOf(0.78f,0.28f,-0.22f,-0.72f)) {
                        box(0.70f,y,0.24f,0.035f,0.10f,0.035f,brass)
                    }
                }
                Kind.PALETTE -> {
                    // One unified color-forge sigil: all sixteen launcher themes are visible in one icon.
                    // Layered alloy carrier with a recessed 4x4 enamel matrix.
                    box(0f,0f,0.18f,1.12f,1.12f,0.14f,darkSteel,0f,0f,-4f)
                    box(0f,0f,0.25f,1.02f,1.02f,0.075f,brass,0f,0f,-4f)
                    box(0f,0f,0.30f,0.94f,0.94f,0.055f,rgb(10,20,33),0f,0f,-4f)
                    // Exact accent colors from the sixteen selectable theme definitions in LauncherActivity.
                    // The 4x4 matrix is a visual index of the real theme set, not a decorative substitute palette.
                    // Ordered exactly as LauncherActivity.c(): default + 15 named presets.
                    val themeColors=listOf(
                        rgb(65,190,255), rgb(180,125,255), rgb(255,45,90), rgb(190,255,0),
                        rgb(174,255,0), rgb(66,220,205), rgb(0,255,210), rgb(0,238,255),
                        rgb(214,72,255), rgb(255,70,180), rgb(255,105,25), rgb(194,255,0),
                        rgb(56,190,255), rgb(255,35,210), rgb(0,255,150), rgb(65,105,255)
                    )
                    val coords=listOf(-0.33f,-0.11f,0.11f,0.33f)
                    var colorIndex=0
                    for(row in 0..3) for(col in 0..3) {
                        val x=coords[col]; val y=coords[3-row]; val color=themeColors[colorIndex++]
                        // Individual metal socket, raised enamel dome and specular glint.
                        torus(x,y,0.385f,0.082f,0.014f,chrome)
                        sphere(x,y,0.395f,0.064f,color)
                        sphere(x-0.022f,y+0.024f,0.445f,0.014f,highlight)
                    }
                    // Crown rail and four corner fasteners complete the single palette emblem.
                    box(0f,0.57f,0.29f,0.34f,0.045f,0.045f,chrome)
                    for(sx in listOf(-1f,1f)) for(sy in listOf(-1f,1f)) {
                        sphere(sx*0.48f,sy*0.48f,0.36f,0.026f,highlight)
                    }
                }
            }
        }

        /** True volumetric icon bezel: layered 3D rails, machined bevels and fasteners. */
        /** Forged 3D armor frame. Strength scales the actual geometry, not only its tint. */
        private fun drawForgedFrame() {
            val power = frameStrength.coerceIn(0f, 1f)
            if (power <= 0.01f) return
            val steel = rgb(26 + (power * 16).toInt(), 39 + (power * 17).toInt(), 55 + (power * 20).toInt())
            val dark = rgb(5, 10, 18)
            val shadow = rgb(10, 20, 31)
            val bright = when(frameStyle) {
                "SHOGUN" -> rgb(255,190,88)
                "VOID" -> rgb(145,126,255)
                "PRISM" -> rgb(90,224,255)
                "AETHER" -> rgb(108,255,218)
                "TITANIUM" -> rgb(190,211,229)
                else -> accent
            }
            val edge = when(frameStyle) {
                "SHOGUN" -> rgb(118,76,35)
                "VOID" -> rgb(58,45,105)
                "PRISM" -> rgb(30,92,120)
                "AETHER" -> rgb(25,100,86)
                "TITANIUM" -> rgb(75,95,115)
                else -> rgb(88,48,39)
            }
            fun dim(c: FloatArray, factor: Float): FloatArray =
                floatArrayOf(c[0] * factor, c[1] * factor, c[2] * factor, c[3])
            val rail = 0.055f + power * 0.045f
            val z = -0.08f + power * 0.035f

            // Rear chassis: recessed plate with a visible machined shoulder.
            box(0f,0f,-0.34f,1.13f,1.19f,0.075f,dark)
            box(0f,0f,-0.285f,1.075f,1.135f,0.035f,shadow)
            // Four substantial forged rails. They have a raised outer wall and an inner bevel.
            box(-1.015f,0f,z,rail,1.075f,0.19f,steel)
            box(1.015f,0f,z,rail,1.075f,0.19f,steel)
            box(0f,1.065f,z,1.015f,rail,0.19f,steel)
            box(0f,-1.065f,z,1.015f,rail,0.19f,steel)
            box(-0.955f,0f,0.075f,0.018f,0.91f,0.045f,bright)
            box(0.955f,0f,0.075f,0.018f,0.91f,0.045f,bright)
            box(0f,1.005f,0.075f,0.91f,0.018f,0.045f,bright)
            box(0f,-1.005f,0.075f,0.91f,0.018f,0.045f,bright)
            // Outer recessed channels and segmented armor inserts.
            box(-1.115f,0f,0.015f,0.018f,1.00f,0.055f,edge)
            box(1.115f,0f,0.015f,0.018f,1.00f,0.055f,edge)
            box(0f,1.165f,0.015f,1.025f,0.018f,0.055f,edge)
            box(0f,-1.165f,0.015f,1.025f,0.018f,0.055f,edge)
            // Side armor: stacked plates, recessed slots and luminous index marks.
            for (side in listOf(-1f, 1f)) {
                for (i in 0..2) {
                    val yy = (i - 1) * 0.48f
                    box(side * 1.015f, yy, 0.125f, 0.105f, 0.155f, 0.075f, edge, 0f, 0f, side * -8f)
                    box(side * 1.015f, yy, 0.17f, 0.052f, 0.018f, 0.018f, bright)
                    box(side * 1.015f, yy - 0.075f, 0.11f, 0.042f, 0.012f, 0.018f, dim(steel, 0.72f))
                }
                // Exposed hinge pins and micro-fasteners.
                sphere(side * 1.035f, 0.79f, 0.145f, 0.035f, rgb(215,229,241))
                sphere(side * 1.035f, -0.79f, 0.145f, 0.035f, rgb(215,229,241))
            }
            // Four corner clamp assemblies with nested bevel plates and screw heads.
            for (sx in listOf(-1f,1f)) for (sy in listOf(-1f,1f)) {
                val rz = if (sx == sy) -38f else 38f
                box(sx*0.91f,sy*0.99f,0.145f,0.205f,0.145f,0.12f,dark,0f,0f,rz)
                box(sx*0.91f,sy*0.99f,0.215f,0.155f,0.105f,0.075f,edge,0f,0f,rz)
                box(sx*0.91f,sy*0.99f,0.265f,0.082f,0.025f,0.025f,bright,0f,0f,rz)
                sphere(sx*1.025f,sy*1.075f,0.205f,0.032f,rgb(228,239,248))
                sphere(sx*0.82f,sy*0.91f,0.205f,0.018f,rgb(115,139,158))
            }
            // Family-specific silhouette and signature hardware.
            when(frameStyle) {
                "SHOGUN" -> {
                    // Twin horn guards and a raised central crest.
                    box(-0.73f,1.105f,0.18f,0.22f,0.075f,0.105f,bright,0f,0f,-24f)
                    box(0.73f,1.105f,0.18f,0.22f,0.075f,0.105f,bright,0f,0f,24f)
                    box(0f,1.115f,0.20f,0.16f,0.10f,0.11f,edge,0f,0f,45f)
                    box(0f,1.115f,0.265f,0.075f,0.035f,0.035f,bright,0f,0f,45f)
                    box(0f,-1.115f,0.18f,0.25f,0.06f,0.09f,bright,0f,0f,45f)
                }
                "VOID" -> {
                    // Floating orbital nodes and dark monolithic corner stones.
                    for (sx in listOf(-1f,1f)) {
                        torus(sx*1.015f,0.78f,0.20f,0.085f,0.012f,bright)
                        torus(sx*1.015f,-0.78f,0.20f,0.085f,0.012f,bright)
                    }
                    box(0f,1.12f,0.19f,0.22f,0.035f,0.08f,bright)
                    box(0f,-1.12f,0.19f,0.22f,0.035f,0.08f,bright)
                }
                "PRISM" -> {
                    // Faceted diamond plates at the four cardinal points.
                    box(0f,1.115f,0.19f,0.19f,0.055f,0.09f,bright,0f,0f,45f)
                    box(0f,-1.115f,0.19f,0.19f,0.055f,0.09f,bright,0f,0f,45f)
                    box(-1.105f,0f,0.19f,0.19f,0.055f,0.09f,bright,0f,0f,45f)
                    box(1.105f,0f,0.19f,0.19f,0.055f,0.09f,bright,0f,0f,45f)
                }
                "AETHER" -> {
                    // Suspended arc rings with luminous anchor stones.
                    torus(0f,1.115f,0.19f,0.13f,0.018f,bright)
                    torus(0f,-1.115f,0.19f,0.13f,0.018f,bright)
                    for (sx in listOf(-1f,1f)) {
                        sphere(sx*1.10f,0f,0.19f,0.065f,bright)
                    }
                }
                "TITANIUM" -> {
                    // Industrial hex-bolt crowns and double shoulder ribs.
                    for (sx in listOf(-1f,1f)) {
                        box(sx*0.58f,1.115f,0.19f,0.105f,0.045f,0.075f,bright,0f,0f,30f)
                        box(sx*0.58f,-1.115f,0.19f,0.105f,0.045f,0.075f,bright,0f,0f,30f)
                    }
                    box(0f,1.115f,0.17f,0.20f,0.025f,0.07f,edge)
                    box(0f,-1.115f,0.17f,0.20f,0.025f,0.07f,edge)
                }
                else -> {
                    // KATANA: blade-like rails with offset cutting-edge highlights.
                    box(-1.105f,0.22f,0.16f,0.035f,0.32f,0.065f,bright,0f,0f,8f)
                    box(1.105f,-0.22f,0.16f,0.035f,0.32f,0.065f,bright,0f,0f,8f)
                    box(0f,1.115f,0.18f,0.24f,0.035f,0.075f,bright,0f,0f,45f)
                    box(0f,-1.115f,0.18f,0.24f,0.035f,0.075f,bright,0f,0f,-45f)
                }
            }
        }

        private fun box(x:Float,y:Float,z:Float,sx:Float,sy:Float,sz:Float,c:FloatArray,rx:Float=0f,ry:Float=0f,rz:Float=0f) {
            val local=FloatArray(16); Matrix.setIdentityM(local,0)
            Matrix.translateM(local,0,x,y,z); Matrix.rotateM(local,0,rx,1f,0f,0f)
            Matrix.rotateM(local,0,ry,0f,1f,0f); Matrix.rotateM(local,0,rz,0f,0f,1f)
            Matrix.scaleM(local,0,sx,sy,sz); drawMesh(BeveledBox.data,BeveledBox.buffer,c,local)
        }
        private fun sphere(x:Float,y:Float,z:Float,r:Float,c:FloatArray) {
            val local=FloatArray(16); Matrix.setIdentityM(local,0); Matrix.translateM(local,0,x,y,z); Matrix.scaleM(local,0,r,r,r)
            drawMesh(Sphere.data,Sphere.buffer,c,local)
        }
        private fun cylinder(x:Float,y:Float,z:Float,r:Float,h:Float,c:FloatArray,rz:Float=0f) {
            val local=FloatArray(16); Matrix.setIdentityM(local,0); Matrix.translateM(local,0,x,y,z)
            Matrix.rotateM(local,0,rz,0f,0f,1f); Matrix.scaleM(local,0,r,h,r)
            drawMesh(Cylinder.data,Cylinder.buffer,c,local)
        }
        private fun torus(x:Float,y:Float,z:Float,r:Float,t:Float,c:FloatArray) {
            val local=FloatArray(16)
            Matrix.setIdentityM(local,0)
            Matrix.translateM(local,0,x,y,z)
            Matrix.rotateM(local,0,90f,1f,0f,0f)
            Matrix.scaleM(local,0,r,t*5f,r)
            drawMesh(Torus.data,Torus.buffer,c,local)
        }
        private fun shieldMesh(c:FloatArray) {
            val local=FloatArray(16)
            Matrix.setIdentityM(local,0)
            Matrix.scaleM(local,0,0.92f,0.98f,1f)
            drawMesh(Shield.data,Shield.buffer,c,local)
        }
        private fun drawMesh(data:FloatArray,buffer:java.nio.FloatBuffer,c:FloatArray,local:FloatArray) {
            val world=FloatArray(16); Matrix.multiplyMM(world,0,model,0,local,0)
            Matrix.multiplyMM(pv,0,projection,0,view,0)
            Matrix.multiplyMM(mvp,0,pv,0,world,0)
            if (!Matrix.invertM(inverseModel,0,world,0)) return
            Matrix.transposeM(normalMatrix,0,inverseModel,0)
            GLES20.glUniformMatrix4fv(mvpLoc,1,false,mvp,0)
            GLES20.glUniformMatrix4fv(modelLoc,1,false,world,0)
            GLES20.glUniformMatrix4fv(normalLoc,1,false,normalMatrix,0)
            GLES20.glUniform1f(glowLoc,glow)
            GLES20.glUniform1f(metalLoc,when(material){"GLASS"->0.28f;"OBSIDIAN"->0.72f;else->1.0f})
            GLES20.glUniform4f(colorLoc,c[0],c[1],c[2],1f)
            GLES20.glUniform3f(lightLoc,-2.5f,3.2f,4f)
            buffer.position(0)
            val stride=6*4
            GLES20.glEnableVertexAttribArray(pos); GLES20.glEnableVertexAttribArray(normal)
            GLES20.glVertexAttribPointer(pos,3,GLES20.GL_FLOAT,false,stride,buffer)
            buffer.position(3)
            GLES20.glVertexAttribPointer(normal,3,GLES20.GL_FLOAT,false,stride,buffer)
            GLES20.glDrawArrays(GLES20.GL_TRIANGLES,0,data.size/6)
            GLES20.glDisableVertexAttribArray(pos); GLES20.glDisableVertexAttribArray(normal)
        }
        private fun shader(type:Int,source:String):Int {
            val id=GLES20.glCreateShader(type)
            GLES20.glShaderSource(id,source)
            GLES20.glCompileShader(id)
            val status=IntArray(1); GLES20.glGetShaderiv(id,GLES20.GL_COMPILE_STATUS,status,0)
            if(status[0]==0){Log.e("Samurai3D","Shader compile failed: "+GLES20.glGetShaderInfoLog(id));GLES20.glDeleteShader(id);return 0}
            return id
        }
        private fun rgb(r:Int,g:Int,b:Int)=floatArrayOf(r/255f,g/255f,b/255f,1f)

        private object Cube {
            val data=floatArrayOf(
                -1f,-1f,1f, 0f,0f,1f, 1f,-1f,1f, 0f,0f,1f, 1f,1f,1f, 0f,0f,1f, -1f,-1f,1f,0f,0f,1f,1f,1f,1f,0f,0f,1f,-1f,1f,1f,0f,0f,1f,
                1f,-1f,-1f,0f,0f,-1f,-1f,-1f,-1f,0f,0f,-1f,-1f,1f,-1f,0f,0f,-1f,1f,-1f,-1f,0f,0f,-1f,-1f,1f,-1f,0f,0f,-1f,1f,1f,-1f,0f,0f,-1f,
                -1f,-1f,-1f,-1f,0f,0f,-1f,-1f,1f,-1f,0f,0f,-1f,1f,1f,-1f,0f,0f,-1f,-1f,-1f,-1f,0f,0f,-1f,1f,1f,-1f,0f,0f,-1f,1f,-1f,-1f,0f,0f,
                1f,-1f,1f,1f,0f,0f,1f,-1f,-1f,1f,0f,0f,1f,1f,-1f,1f,0f,0f,1f,-1f,1f,1f,0f,0f,1f,1f,-1f,1f,0f,0f,1f,1f,1f,1f,0f,0f,
                -1f,1f,1f,0f,1f,0f,1f,1f,1f,0f,1f,0f,1f,1f,-1f,0f,1f,0f,-1f,1f,1f,0f,1f,0f,1f,1f,-1f,0f,1f,0f,-1f,1f,-1f,0f,1f,0f,
                -1f,-1f,-1f,0f,-1f,0f,1f,-1f,-1f,0f,-1f,0f,1f,-1f,1f,0f,-1f,0f,-1f,-1f,-1f,0f,-1f,0f,1f,-1f,1f,0f,-1f,0f,-1f,-1f,1f,0f,-1f,0f
            )
            val buffer=direct(data)
        }
        /**
         * Shared rounded/chamfered solid used by every semantic box component.
         * Subdivided faces produce continuous bevel normals instead of razor-sharp cube edges.
         */
        private object BeveledBox {
            val data=makeBeveledBox(6,0.16f); val buffer=direct(data)
        }
        private object Sphere {
            val data=makeSphere(18,24); val buffer=direct(data)
        }
        private object Cylinder {
            val data=makeCylinder(24); val buffer=direct(data)
        }
        private object Torus {
            val data=makeTorus(40,16); val buffer=direct(data)
        }
        private object Shield {
            val data=makeShield(); val buffer=direct(data)
        }
        companion object Mesh {
            private fun direct(a:FloatArray):java.nio.FloatBuffer = java.nio.ByteBuffer.allocateDirect(a.size*4).order(java.nio.ByteOrder.nativeOrder()).asFloatBuffer().apply{put(a);position(0)}
            private fun makeBeveledBox(segments:Int,bevel:Float):FloatArray {
                val out=ArrayList<Float>()
                val faces=arrayOf(
                    floatArrayOf(1f,0f,0f, 0f,1f,0f, 0f,0f,1f),
                    floatArrayOf(-1f,0f,0f, 0f,1f,0f, 0f,0f,-1f),
                    floatArrayOf(0f,1f,0f, 0f,0f,1f, 1f,0f,0f),
                    floatArrayOf(0f,-1f,0f, 0f,0f,1f, -1f,0f,0f),
                    floatArrayOf(0f,0f,1f, 1f,0f,0f, 0f,1f,0f),
                    floatArrayOf(0f,0f,-1f, 1f,0f,0f, 0f,-1f,0f)
                )
                fun vertex(face:FloatArray,a:Float,b:Float) {
                    val p=floatArrayOf(
                        face[0]+face[3]*a+face[6]*b,
                        face[1]+face[4]*a+face[7]*b,
                        face[2]+face[5]*a+face[8]*b
                    )
                    val inner=1f-bevel
                    val q=floatArrayOf(p[0].coerceIn(-inner,inner),p[1].coerceIn(-inner,inner),p[2].coerceIn(-inner,inner))
                    var nx=p[0]-q[0]; var ny=p[1]-q[1]; var nz=p[2]-q[2]
                    val length=sqrt(nx*nx+ny*ny+nz*nz)
                    if(length>0.00001f){nx/=length;ny/=length;nz/=length}
                    else {nx=face[0];ny=face[1];nz=face[2]}
                    out.add(q[0]+nx*bevel);out.add(q[1]+ny*bevel);out.add(q[2]+nz*bevel)
                    out.add(nx);out.add(ny);out.add(nz)
                }
                for(face in faces) for(y in 0 until segments) for(x in 0 until segments) {
                    val a0=-1f+2f*x/segments; val a1=-1f+2f*(x+1)/segments
                    val b0=-1f+2f*y/segments; val b1=-1f+2f*(y+1)/segments
                    vertex(face,a0,b0);vertex(face,a1,b0);vertex(face,a1,b1)
                    vertex(face,a0,b0);vertex(face,a1,b1);vertex(face,a0,b1)
                }
                return out.toFloatArray()
            }
            private fun makeSphere(rows:Int,cols:Int):FloatArray {
                val out=ArrayList<Float>()
                fun v(p:FloatArray,n:FloatArray){out.addAll(p.toList());out.addAll(n.toList())}
                for(i in 0 until rows) for(j in 0 until cols) {
                    val a0=PI*i/rows; val a1=PI*(i+1)/rows; val b0=2*PI*j/cols; val b1=2*PI*(j+1)/cols
                    val p0=floatArrayOf((sin(a0)*cos(b0)).toFloat(),cos(a0).toFloat(),(sin(a0)*sin(b0)).toFloat())
                    val p1=floatArrayOf((sin(a1)*cos(b0)).toFloat(),cos(a1).toFloat(),(sin(a1)*sin(b0)).toFloat())
                    val p2=floatArrayOf((sin(a1)*cos(b1)).toFloat(),cos(a1).toFloat(),(sin(a1)*sin(b1)).toFloat())
                    val p3=floatArrayOf((sin(a0)*cos(b1)).toFloat(),cos(a0).toFloat(),(sin(a0)*sin(b1)).toFloat())
                    v(p0,p0);v(p1,p1);v(p2,p2);v(p0,p0);v(p2,p2);v(p3,p3)
                }
                return out.toFloatArray()
            }
            private fun makeCylinder(n:Int):FloatArray {
                val out=ArrayList<Float>()
                for(i in 0 until n) {
                    val a=2*PI*i/n; val b=2*PI*(i+1)/n
                    val p0=floatArrayOf(cos(a).toFloat(),-1f,sin(a).toFloat())
                    val p1=floatArrayOf(cos(b).toFloat(),-1f,sin(b).toFloat())
                    val p2=floatArrayOf(cos(b).toFloat(),1f,sin(b).toFloat())
                    val p3=floatArrayOf(cos(a).toFloat(),1f,sin(a).toFloat())
                    for(p in listOf(p0,p2,p1,p0,p3,p2)){out.add(p[0]);out.add(p[1]);out.add(p[2]);out.add(p[0]);out.add(0f);out.add(p[2])}
                }
                return out.toFloatArray()
            }
            private fun makeTorus(n:Int,m:Int):FloatArray {
                val out=ArrayList<Float>()
                fun point(a:Double,b:Double):FloatArray {
                    val q=0.72+0.28*cos(b)
                    val x=(q*cos(a)).toFloat()
                    val y=(0.28*sin(b)).toFloat()
                    val z=(q*sin(a)).toFloat()
                    val nx=(cos(a)*cos(b)).toFloat()
                    val ny=sin(b).toFloat()
                    val nz=(sin(a)*cos(b)).toFloat()
                    return floatArrayOf(x,y,z,nx,ny,nz)
                }
                for(i in 0 until n) for(j in 0 until m) {
                    val a=2*PI*i/n;val an=2*PI*(i+1)/n;val b=2*PI*j/m;val bn=2*PI*(j+1)/m
                    val ps=listOf(point(a,b),point(a,bn),point(an,bn),point(a,b),point(an,bn),point(an,b))
                    for(p in ps)for(v in p)out.add(v)
                }
                return out.toFloatArray()
            }
            private fun makeShield():FloatArray {
                val out=ArrayList<Float>()
                val points=arrayOf(
                    floatArrayOf(-0.82f,-0.22f),floatArrayOf(0f,-0.96f),
                    floatArrayOf(0.82f,-0.22f),floatArrayOf(0.82f,0.76f),
                    floatArrayOf(-0.82f,0.76f)
                )
                val zf=0.18f; val zb=-0.18f
                fun vertex(x:Float,y:Float,z:Float,nx:Float,ny:Float,nz:Float){
                    out.add(x);out.add(y);out.add(z);out.add(nx);out.add(ny);out.add(nz)
                }
                fun tri(a:FloatArray,b:FloatArray,c:FloatArray,nx:Float,ny:Float,nz:Float){
                    for(p in arrayOf(a,b,c))vertex(p[0],p[1],p[2],nx,ny,nz)
                }
                val front=points.map{floatArrayOf(it[0],it[1],zf)}.toTypedArray()
                val back=points.map{floatArrayOf(it[0],it[1],zb)}.toTypedArray()
                for(i in 1 until points.size-1){
                    tri(front[0],front[i],front[i+1],0f,0f,1f)
                    tri(back[0],back[i+1],back[i],0f,0f,-1f)
                }
                for(i in points.indices){
                    val j=(i+1)%points.size
                    val dx=points[j][0]-points[i][0]
                    val dy=points[j][1]-points[i][1]
                    val length=sqrt(dx*dx+dy*dy).coerceAtLeast(0.0001f)
                    val nx=dy/length; val ny=-dx/length
                    tri(front[i],back[i],back[j],nx,ny,0f)
                    tri(front[i],back[j],front[j],nx,ny,0f)
                }
                return out.toFloatArray()
            }
        }
    }
}
