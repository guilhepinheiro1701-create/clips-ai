/**
 * A light that runs around the edge of the screen for a few seconds: what one of Samsung's routines shows when
 * something good happens. Over other apps it needs the owner's leave ("Aparecer em cima"); inside ClipForge it needs nothing. It
 * takes no touches, and it is gone by itself.
 */
package app.clipforge.android.live

import android.app.Activity
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.SweepGradient
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.view.RoundedCorner
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import androidx.compose.ui.graphics.toArgb
import app.clipforge.android.data.Crashes
import app.clipforge.android.ui.Accent
import java.lang.ref.WeakReference
import kotlin.math.min
import kotlin.math.sin

object Glow {
    const val LONG = 5_200L
    private val main = Handler(Looper.getMainLooper())
    private var here = WeakReference<Activity>(null)
    private var now: View? = null
    /** Asked for while the screen was off: shown when it is next on, if that is soon. */
    @Volatile private var waiting: Pair<Float, Long>? = null

    /** The app's own screen came to the front, or left it. */
    fun front(a: Activity?) { here = WeakReference(a); if (a != null) late(a) }
    fun overApps(c: Context) = Settings.canDrawOverlays(c)
    fun possible(c: Context) = overApps(c) || here.get() != null

    fun late(c: Context) { waiting?.let { (hue, at) -> if (SystemClock.elapsedRealtime() - at > 6 * 3600_000L) waiting = null else if (awake(c)) show(c, hue) } }
    private fun awake(c: Context) = c.getSystemService(PowerManager::class.java).isInteractive

    fun show(c: Context, hue: Float) {
        if (!awake(c)) { waiting = hue to SystemClock.elapsedRealtime(); return }
        waiting = null
        val app = c.applicationContext
        main.post {
            runCatching {
                remove()
                val a = here.get()
                if (a != null) { val v = GlowView(a, hue); a.addContentView(v, ViewGroup.LayoutParams(-1, -1)); now = v }
                else if (overApps(app)) {
                    val w = app.createDisplayContext(app.getSystemService(android.hardware.display.DisplayManager::class.java).getDisplay(android.view.Display.DEFAULT_DISPLAY))
                        .createWindowContext(WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY, null)
                    val v = GlowView(w, hue)
                    w.getSystemService(WindowManager::class.java).addView(v, WindowManager.LayoutParams(
                        -1, -1, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
                        PixelFormat.TRANSLUCENT,
                    ).apply {
                        // Above 0.8 Android would swallow the touches meant for the app below.
                        alpha = 0.8f
                        layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                    })
                    now = v
                } else return@runCatching
                val shown = now
                main.postDelayed({ if (now === shown) remove() }, LONG)
            }.onFailure { Crashes.caught(it) }
        }
    }

    private fun remove() {
        val v = now ?: return
        now = null
        runCatching { (v.parent as? ViewGroup)?.removeView(v) ?: v.context.getSystemService(WindowManager::class.java).removeViewImmediate(v) }
    }
}

/** The light itself: two bright ends chasing each other around the rounded edge, over a faint halo that breathes. */
internal class GlowView(c: Context, hue: Float) : View(c) {
    private val began = SystemClock.uptimeMillis()
    private val lit = Accent(hue)
    private val next = Accent((hue + 70f) % 360f)
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val path = Path()
    private val turn = Matrix()
    private var shader: SweepGradient? = null
    private val dp = c.resources.displayMetrics.density
    /** For the tests' pictures. */
    var at: Float? = null

    init { importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO }

    override fun onSizeChanged(w: Int, h: Int, ow: Int, oh: Int) {
        val round = rootWindowInsets?.getRoundedCorner(RoundedCorner.POSITION_TOP_LEFT)?.radius?.toFloat() ?: (28 * dp)
        path.reset(); path.addRoundRect(0f, 0f, w.toFloat(), h.toFloat(), round, round, Path.Direction.CW)
        val clear = Color.TRANSPARENT
        shader = SweepGradient(w / 2f, h / 2f, intArrayOf(clear, lit.color.toArgb(), Color.WHITE, clear, clear, next.color.toArgb(), Color.WHITE, clear), floatArrayOf(0f, 0.26f, 0.31f, 0.33f, 0.5f, 0.76f, 0.81f, 0.83f))
    }

    override fun onDraw(canvas: Canvas) {
        val t = at ?: ((SystemClock.uptimeMillis() - began) / Glow.LONG.toFloat())
        if (t >= 1f) return
        val strength = min(1f, min(t / 0.1f, (1f - t) / 0.22f)).coerceIn(0f, 1f)
        val breath = 0.55f + 0.45f * sin(t * 18f)
        paint.shader = null
        // A blur drawn by hand: wide and faint first, thin and bright last.
        for ((wide, alpha) in listOf(34f to 0.05f, 22f to 0.07f, 12f to 0.10f)) { paint.color = lit.color.toArgb(); paint.alpha = (255 * alpha * strength * breath).toInt(); paint.strokeWidth = wide * dp; canvas.drawPath(path, paint) }
        turn.setRotate(t * 900f, width / 2f, height / 2f); shader?.setLocalMatrix(turn); paint.shader = shader
        for ((wide, alpha) in listOf(26f to 0.16f, 15f to 0.30f, 8f to 0.55f, 4.5f to 1f)) { paint.alpha = (255 * alpha * strength).toInt(); paint.strokeWidth = wide * dp; canvas.drawPath(path, paint) }
        if (at == null) postInvalidateOnAnimation()
    }
}
