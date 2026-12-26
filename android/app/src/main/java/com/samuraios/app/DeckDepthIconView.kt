package com.samuraios.app

import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.opengl.GLES20
import android.opengl.GLSurfaceView
import android.opengl.Matrix
import kotlin.math.*

/**
 * Mesh-based semantic icon renderer.
 * Geometry is rendered by OpenGL ES 2.0 with perspective, depth, normals,
 * diffuse/specular lighting and real 3D primitives (not Canvas extrusion).
 */
class DeckDepthIconView(context: Context, private val kind: Kind) : GLSurfaceView(context) {
    enum class Kind { HOME, ENGINE, DEVICE, TASKS, SHIELD, MODULES, LOGS, PALETTE }

    private val pack = context.getSharedPreferences("samurai_launcher", Context.MODE_PRIVATE)
        .getString("icon_pack", "NEON") ?: "NEON"

    init {
        setEGLContextClientVersion(2)
        setEGLConfigChooser(8, 8, 8, 8, 16, 0)
        holder.setFormat(PixelFormat.TRANSLUCENT)
        setRenderer(MeshRenderer(kind, pack))
        renderMode = RENDERMODE_WHEN_DIRTY
        setZOrderOnTop(false)
        contentDescription = kind.name.lowercase()
        setBackgroundColor(Color.TRANSPARENT)
        requestRender()
    }

    private class MeshRenderer(private val kind: Kind, private val pack: String) : Renderer {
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
                attribute vec3 aPosition;
                attribute vec3 aNormal;
                varying vec3 vNormal;
                varying vec3 vPosition;
                void main() {
                    vec4 world = uModel * vec4(aPosition,1.0);
                    vPosition = world.xyz;
                    vNormal = normalize(mat3(uModel) * aNormal);
                    gl_Position = uMvp * vec4(aPosition,1.0);
                }
            """.trimIndent()
            val fragment = """
                precision mediump float;
                uniform vec4 uColor;
                uniform vec3 uLight;
                varying vec3 vNormal;
                varying vec3 vPosition;
                void main() {
                    vec3 n = normalize(vNormal);
                    vec3 l = normalize(uLight - vPosition);
                    vec3 v = normalize(vec3(0.0,0.0,4.0) - vPosition);
                    float diff = max(dot(n,l),0.0);
                    vec3 h = normalize(l+v);
                    float spec = pow(max(dot(n,h),0.0),30.0);
                    float rim = pow(1.0-max(dot(n,v),0.0),2.0);
                    vec3 base = uColor.rgb * (0.25 + 0.72*diff);
                    vec3 result = base + vec3(0.48*spec) + uColor.rgb*0.18*rim;
                    gl_FragColor = vec4(result,uColor.a);
                }
            """.trimIndent()
            program = GLES20.glCreateProgram().also { p ->
                val vs=shader(GLES20.GL_VERTEX_SHADER,vertex)
                val fs=shader(GLES20.GL_FRAGMENT_SHADER,fragment)
                GLES20.glAttachShader(p,vs); GLES20.glAttachShader(p,fs); GLES20.glLinkProgram(p)
            }
            pos=GLES20.glGetAttribLocation(program,"aPosition")
            normal=GLES20.glGetAttribLocation(program,"aNormal")
            mvpLoc=GLES20.glGetUniformLocation(program,"uMvp")
            modelLoc=GLES20.glGetUniformLocation(program,"uModel")
            colorLoc=GLES20.glGetUniformLocation(program,"uColor")
            lightLoc=GLES20.glGetUniformLocation(program,"uLight")
            Matrix.setLookAtM(view,0,0f,0f,4.4f,0f,0f,0f,0f,1f,0f)
        }

        override fun onSurfaceChanged(gl: javax.microedition.khronos.opengles.GL10?, width: Int, height: Int) {
            GLES20.glViewport(0,0,width,height)
            val ratio=width.toFloat()/height.coerceAtLeast(1)
            Matrix.frustumM(projection,0,-ratio,ratio,-1f,1f,2.5f,10f)
        }

        override fun onDrawFrame(gl: javax.microedition.khronos.opengles.GL10?) {
            GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT or GLES20.GL_DEPTH_BUFFER_BIT)
            GLES20.glUseProgram(program)
            Matrix.setIdentityM(model,0)
            Matrix.rotateM(model,0,angle,0f,1f,0f)
            Matrix.rotateM(model,0,-9f,1f,0f,0f)
            drawScene()
        }

        private fun drawScene() {
            when(kind) {
                Kind.HOME -> {
                    box(0f,-0.18f,0f,0.94f,0.78f,0.58f,accent)
                    box(-0.43f,0.34f,0f,0.16f,0.82f,0.62f,accent,0f,0f,-39f)
                    box(0.43f,0.34f,0f,0.16f,0.82f,0.62f,accent,0f,0f,39f)
                    box(0f,-0.39f,0.32f,0.27f,0.43f,0.08f,rgb(15,34,55))
                    sphere(0.17f,-0.25f,0.39f,0.035f,rgb(235,248,255))
                }
                Kind.ENGINE -> {
                    torus(0f,0f,0f,0.57f,0.14f,accent)
                    for(i in 0 until 8) {
                        val a=i*PI/4
                        box(cos(a).toFloat()*0.59f,sin(a).toFloat()*0.59f,0f,0.15f,0.21f,0.18f,accent,0f,0f,(i*45).toFloat())
                    }
                    cylinder(0f,0f,0.10f,0.31f,0.22f,rgb(20,48,67))
                    sphere(0f,0f,0.34f,0.19f,accent)
                    sphere(0f,0f,0.49f,0.075f,rgb(245,252,255))
                }
                Kind.DEVICE -> {
                    box(0f,0f,0f,0.70f,1.18f,0.20f,rgb(115,145,175))
                    box(0f,0.02f,0.125f,0.58f,0.99f,0.045f,rgb(8,23,40))
                    box(0f,0.35f,0.16f,0.36f,0.035f,0.018f,accent)
                    for(i in 0..2) box(-0.05f,-0.02f-i*0.17f,0.16f,0.35f-i*0.035f,0.035f,0.018f,rgb(205,226,242))
                    sphere(0f,-0.53f,0.15f,0.045f,rgb(225,245,255))
                }
                Kind.TASKS -> {
                    box(0f,0f,0f,0.98f,1.20f,0.20f,rgb(178,203,222))
                    box(0f,0f,0.13f,0.88f,1.10f,0.035f,rgb(18,39,60))
                    for(i in 0..2) {
                        val y=0.34f-i*0.32f
                        box(-0.25f,y,0.18f,0.12f,0.12f,0.035f,accent)
                        box(0.18f,y,0.18f,0.48f,0.045f,0.025f,rgb(225,240,250))
                    }
                }
                Kind.SHIELD -> {
                    shieldMesh(accent)
                    box(0f,-0.05f,0.18f,0.11f,0.47f,0.06f,rgb(235,250,255),0f,0f,-42f)
                    box(0.16f,-0.20f,0.19f,0.11f,0.31f,0.06f,rgb(235,250,255),0f,0f,42f)
                }
                Kind.MODULES -> {
                    box(-0.27f,0.27f,0f,0.58f,0.58f,0.42f,accent)
                    box(0.31f,-0.29f,0.04f,0.58f,0.58f,0.42f,accent)
                    box(0.31f,0.32f,-0.04f,0.34f,0.34f,0.28f,rgb(30,57,82))
                    box(-0.30f,-0.31f,-0.04f,0.34f,0.34f,0.28f,rgb(30,57,82))
                }
                Kind.LOGS -> {
                    box(0f,0f,0f,1.0f,1.22f,0.20f,rgb(34,58,79))
                    for(i in 0..3) {
                        val y=0.39f-i*0.25f
                        sphere(-0.34f,y,0.15f,0.055f,accent)
                        box(0.12f,y,0.15f,0.43f-i*0.04f,0.045f,0.035f,rgb(221,237,248))
                    }
                }
                Kind.PALETTE -> {
                    sphere(-0.27f,0.25f,0f,0.32f,rgb(255,88,87))
                    sphere(0.20f,0.32f,0.02f,0.30f,rgb(255,198,74))
                    sphere(-0.30f,-0.25f,0.02f,0.29f,rgb(83,220,151))
                    sphere(0.22f,-0.23f,0.03f,0.31f,rgb(77,177,255))
                    torus(0f,0f,0.13f,0.48f,0.08f,accent)
                }
            }
        }

        private fun box(x:Float,y:Float,z:Float,sx:Float,sy:Float,sz:Float,c:FloatArray,rx:Float=0f,ry:Float=0f,rz:Float=0f) {
            val local=FloatArray(16); Matrix.setIdentityM(local,0)
            Matrix.translateM(local,0,x,y,z); Matrix.rotateM(local,0,rx,1f,0f,0f)
            Matrix.rotateM(local,0,ry,0f,1f,0f); Matrix.rotateM(local,0,rz,0f,0f,1f)
            Matrix.scaleM(local,0,sx,sy,sz); drawMesh(Cube.data,Cube.buffer,c,local)
        }
        private fun sphere(x:Float,y:Float,z:Float,r:Float,c:FloatArray) {
            val local=FloatArray(16); Matrix.setIdentityM(local,0); Matrix.translateM(local,0,x,y,z); Matrix.scaleM(local,0,r,r,r)
            drawMesh(Sphere.data,Sphere.buffer,c,local)
        }
        private fun cylinder(x:Float,y:Float,z:Float,r:Float,h:Float,c:FloatArray) {
            val local=FloatArray(16); Matrix.setIdentityM(local,0); Matrix.translateM(local,0,x,y,z); Matrix.scaleM(local,0,r,h,r)
            drawMesh(Cylinder.data,Cylinder.buffer,c,local)
        }
        private fun torus(x:Float,y:Float,z:Float,r:Float,t:Float,c:FloatArray) {
            val local=FloatArray(16); Matrix.setIdentityM(local,0); Matrix.translateM(local,0,x,y,z); Matrix.scaleM(local,0,r,t*5f,r)
            drawMesh(Torus.data,Torus.buffer,c,local)
        }
        private fun shieldMesh(c:FloatArray) {
            box(0f,0.05f,0f,0.86f,0.96f,0.28f,c)
            box(0f,-0.52f,0f,0.48f,0.26f,0.28f,c,0f,0f,0f)
        }
        private fun drawMesh(data:FloatArray,buffer:java.nio.FloatBuffer,c:FloatArray,local:FloatArray) {
            val world=FloatArray(16); Matrix.multiplyMM(world,0,model,0,local,0)
            Matrix.multiplyMM(mvp,0,projection,0,view,0)
            Matrix.multiplyMM(mvp,0,mvp,0,world,0)
            GLES20.glUniformMatrix4fv(mvpLoc,1,false,mvp,0)
            GLES20.glUniformMatrix4fv(modelLoc,1,false,world,0)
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
            val id=GLES20.glCreateShader(type); GLES20.glShaderSource(id,source); GLES20.glCompileShader(id); return id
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
        private object Sphere {
            val data=makeSphere(18,24); val buffer=direct(data)
        }
        private object Cylinder {
            val data=makeCylinder(24); val buffer=direct(data)
        }
        private object Torus {
            val data=makeTorus(32,10); val buffer=direct(data)
        }
        companion object Mesh {
            private fun direct(a:FloatArray):java.nio.FloatBuffer = java.nio.ByteBuffer.allocateDirect(a.size*4).order(java.nio.ByteOrder.nativeOrder()).asFloatBuffer().apply{put(a);position(0)}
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
                    for(p in listOf(p0,p1,p2,p0,p2,p3)){out.add(p[0]);out.add(p[1]);out.add(p[2]);out.add(p[0]);out.add(0f);out.add(p[2])}
                }
                return out.toFloatArray()
            }
            private fun makeTorus(n:Int,m:Int):FloatArray {
                val out=ArrayList<Float>()
                fun point(a:Double,b:Double):FloatArray { val q=0.72+0.28*cos(b); return floatArrayOf((q*cos(a)).toFloat(),(0.28*sin(b)).toFloat(),(q*sin(a)).toFloat()) }
                for(i in 0 until n) for(j in 0 until m) {
                    val a=2*PI*i/n;val an=2*PI*(i+1)/n;val b=2*PI*j/m;val bn=2*PI*(j+1)/m
                    val ps=listOf(point(a,b),point(an,b),point(an,bn),point(a,b),point(an,bn),point(a,bn))
                    for(p in ps){out.add(p[0]);out.add(p[1]);out.add(p[2]);out.add(p[0]);out.add(p[1]);out.add(p[2])}
                }
                return out.toFloatArray()
            }
        }
    }
}
