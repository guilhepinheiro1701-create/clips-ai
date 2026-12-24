/**
 * The home-screen widgets: one for each [Face], a turning one with several, all drawn here into pictures (Pen.kt)
 * and handed to the launcher. What moves by itself is the launcher's own: a clock that counts down, and pages that
 * turn. They read the last [Pulse]; [Live] refreshes it.
 */
package app.clipforge.android.live

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.appwidget.AppWidgetProviderInfo
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.util.SizeF
import android.view.View
import android.widget.RemoteViews
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.font.createFontFamilyResolver
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.core.content.edit
import app.clipforge.android.MainActivity
import app.clipforge.android.R
import app.clipforge.android.data.Notifier
import app.clipforge.android.ui.Accent
import app.clipforge.android.ui.Mood
import coil3.SingletonImageLoader
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowHardware
import coil3.toBitmap
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.time.Duration
import java.time.Instant
import kotlin.math.roundToInt

/** A card as a picture, [w] by [h] dp at [scale] pixels each. */
fun paint(c: Context, face: Face, p: Pulse, w: Float, h: Float, scale: Float, ground: Float = 1f, ticking: Boolean = false, mood: Mood? = null, art: (String) -> ImageBitmap?): Bitmap {
    // The launcher rounds the widget by this much; the glass edge follows it.
    val corner = runCatching { c.resources.getDimension(android.R.dimen.system_app_widget_background_radius) / c.resources.displayMetrics.density }.getOrDefault(26f)
    val size = Size((w * scale).coerceAtLeast(1f), (h * scale).coerceAtLeast(1f))
    val out = ImageBitmap(size.width.roundToInt().coerceAtLeast(1), size.height.roundToInt().coerceAtLeast(1))
    val letters = TextMeasurer(createFontFamilyResolver(c), Density(scale, 1f), LayoutDirection.Ltr)
    CanvasDrawScope().draw(Density(scale, 1f), LayoutDirection.Ltr, Canvas(out), size) {
        Pen(this, letters, scale, face.accent, art, clockOutside = ticking, sign = face.icon).apply { ground(ground, corner); card(face, p) }
    }
    return out.asAndroidBitmap()
}

object Widgets {
    /** Not a [Face] of its own: it turns through several. */
    const val TURNING = "Turning"
    val turning = listOf(Face.Views, Face.Next, Face.Networks, Face.Star, Face.Lumi)

    private fun prefs(c: Context) = c.applicationContext.getSharedPreferences("widgets", 0)
    /** How solid the card behind the numbers is, 0 to 1. */
    fun ground(c: Context) = prefs(c).getFloat("ground", 1f)
    fun setGround(c: Context, v: Float) { prefs(c).edit { putFloat("ground", v) }; Live.redraw(c) }

    fun component(c: Context, name: String) = ComponentName(c.packageName, "app.clipforge.android.live.${name}Widget")
    val names = Face.entries.map { it.name } + TURNING
    fun placed(c: Context, name: String): IntArray = AppWidgetManager.getInstance(c).getAppWidgetIds(component(c, name)) ?: IntArray(0)
    fun any(c: Context) = runCatching { names.any { placed(c, it).isNotEmpty() } }.getOrDefault(false)

    /** Ask the launcher to place one. False when it does not take requests. */
    fun place(c: Context, name: String): Boolean = AppWidgetManager.getInstance(c).let { it.isRequestPinAppWidgetSupported && it.requestPinAppWidget(component(c, name), null, null) }

    /** The covers the cards need, small, from the network or the disk. */
    suspend fun pictures(c: Context, keys: Collection<String>, side: Int = 420): Map<String, ImageBitmap> = coroutineScope {
        val api = Notifier.api(c) ?: return@coroutineScope emptyMap()
        keys.distinct().take(24).map { key ->
            async(Dispatchers.IO) {
                val url = if (key.startsWith("http")) key else api.fileUrl(key)
                val r = withTimeoutOrNull(6_000) { runCatching { SingletonImageLoader.get(c).execute(ImageRequest.Builder(c).data(url).size(side).allowHardware(false).build()) }.getOrNull() }
                (r as? SuccessResult)?.image?.toBitmap()?.let { key to it.asImageBitmap() }
            }
        }.awaitAll().filterNotNull().toMap()
    }

    /** Draw every placed widget again, or only [only]. */
    suspend fun draw(c: Context, p: Pulse, only: IntArray? = null) = withContext(Dispatchers.Default) {
        val manager = AppWidgetManager.getInstance(c)
        val todo = names.flatMap { name -> placed(c, name).filter { only == null || it in only }.map { name to it } }
        if (todo.isEmpty()) return@withContext
        val faces = todo.flatMap { (name, _) -> Face.of(name)?.let(::listOf) ?: turning }.distinct()
        val art = pictures(c, faces.flatMap { it.pictures(p).filterNotNull() })
        for ((name, id) in todo) runCatching { manager.updateAppWidget(id, views(c, name, p, sizes(manager.getAppWidgetOptions(id), Face.of(name)), art::get)) }
            .onFailure { app.clipforge.android.data.Crashes.caught(it as? Exception ?: return@onFailure) }
    }

    /** The room the launcher gives, one size each way the phone turns. */
    private fun sizes(o: Bundle, face: Face?): List<SizeF> {
        @Suppress("DEPRECATION") val said = o.getParcelableArrayList<SizeF>(AppWidgetManager.OPTION_APPWIDGET_SIZES).orEmpty().filter { it.width > 20 && it.height > 20 }
        if (said.isNotEmpty()) return said.distinct().take(3)
        val (w, h) = face?.cells ?: (4 to 2)
        val wide = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH).takeIf { it > 0 } ?: (w * 84)
        val tall = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT).takeIf { it > 0 } ?: (h * 88)
        return listOf(SizeF(wide.toFloat(), tall.toFloat()))
    }

    fun views(c: Context, name: String, p: Pulse, sizes: List<SizeF>, art: (String) -> ImageBitmap?): RemoteViews {
        val pages = if (name == TURNING) turning.size else if (name == Face.Lumi.name) 2 else 1
        // Android refuses an update whose pictures weigh more than a screen and a half.
        val screen = c.resources.displayMetrics
        val room = screen.widthPixels.toFloat() * screen.heightPixels * 1.1f
        val area = sizes.sumOf { (it.width * it.height).toDouble() }.toFloat() * pages
        val scale = minOf(screen.density, 3f, kotlin.math.sqrt(room / area))
        val each = sizes.associateWith { one(c, name, p, it, scale, art) }
        return each.values.singleOrNull() ?: RemoteViews(each)
    }

    private fun one(c: Context, name: String, p: Pulse, size: SizeF, scale: Float, art: (String) -> ImageBitmap?): RemoteViews {
        val ground = ground(c)
        fun picture(face: Face, page: Int = 0, ticking: Boolean = false) = paint(c, face, p, size.width, size.height, scale, ground, ticking, art = art)
        val face = Face.of(name)
        if (face == null) return RemoteViews(c.packageName, R.layout.widget_turning).apply {
            turning.forEachIndexed { i, f ->
                setImageViewBitmap(Pages[i], picture(f))
                setContentDescription(Pages[i], f.brief(p).let { "${f.title}: ${it.value}, ${it.label}" })
                setOnClickPendingIntent(Pages[i], open(c, f.route, "turning$i"))
            }
        }
        val out = p.next()?.at
        val left = out?.let { Duration.between(Instant.now(), it) }
        // The launcher's own clock runs every second without waking the app.
        val ticking = face == Face.Next && size.height >= 96f && left != null && !left.isNegative && left.toHours() < 24
        return RemoteViews(c.packageName, if (ticking) R.layout.widget_countdown else if (face == Face.Keys) R.layout.widget_keys else R.layout.widget_card).apply {
            setImageViewBitmap(R.id.picture, picture(face, ticking = ticking))
            setContentDescription(R.id.picture, face.brief(p).let { "${face.title}: ${it.value}, ${it.label}" })
            setOnClickPendingIntent(R.id.picture, open(c, face.route, face.name))
            if (ticking) {
                setChronometer(R.id.clock, SystemClock.elapsedRealtime() + left!!.toMillis(), null, true)
                setChronometerCountDown(R.id.clock, true)
                val room = size.width - 32f - if (size.width > 220f) minOf((size.height - 32f) * 9 / 16, size.width * 0.34f) + 12f else 0f
                setTextViewTextSize(R.id.clock, android.util.TypedValue.COMPLEX_UNIT_DIP, minOf(if (size.height > 170f) 38f else 30f, room / 4.6f))
            }
            if (face == Face.Keys) {
                val (cols, _) = keyGrid(size.width, size.height)
                listOf(R.id.wide to 4, R.id.square to 2, R.id.tall to 1).forEach { (id, n) -> setViewVisibility(id, if (n == cols) View.VISIBLE else View.GONE) }
                KeyIds.getValue(cols).forEachIndexed { i, id -> setOnClickPendingIntent(id, open(c, Keys4[i].route, "key$i")); setContentDescription(id, Keys4[i].word) }
            }
        }
    }

    private val Pages = listOf(R.id.page0, R.id.page1, R.id.page2, R.id.page3, R.id.page4)
    private val KeyIds = mapOf(4 to listOf(R.id.w0, R.id.w1, R.id.w2, R.id.w3), 2 to listOf(R.id.s0, R.id.s1, R.id.s2, R.id.s3), 1 to listOf(R.id.t0, R.id.t1, R.id.t2, R.id.t3))

    internal fun open(c: Context, route: String, tag: String): PendingIntent = PendingIntent.getActivity(
        c, "live-$tag".hashCode(), Intent(c, MainActivity::class.java).putExtra(Notifier.ROUTE, route).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    /** On Android 15 and later the launcher's list shows the owner's own numbers. It takes a few of these an hour. */
    suspend fun showInList(c: Context, p: Pulse) {
        if (Build.VERSION.SDK_INT < 35 || p.empty) return
        val day = System.currentTimeMillis() / 86_400_000
        val from = prefs(c).getInt("listed", 0)
        if (from >= names.size && prefs(c).getLong("listedDay", 0) == day) return
        val start = if (from >= names.size) 0 else from
        val manager = AppWidgetManager.getInstance(c)
        for (i in start until names.size) {
            val name = names[i]
            val (w, h) = Face.of(name)?.cells ?: (4 to 2)
            val face = Face.of(name)
            val art = pictures(c, (face?.let(::listOf) ?: turning).flatMap { it.pictures(p).filterNotNull() })
            val ok = runCatching { manager.setWidgetPreview(component(c, name), AppWidgetProviderInfo.WIDGET_CATEGORY_HOME_SCREEN, views(c, name, p, listOf(SizeF(w * 84f, h * 88f)), art::get)) }.getOrDefault(false)
            if (!ok) return
            prefs(c).edit { putInt("listed", i + 1); putLong("listedDay", day) }
        }
    }
}

/** Placed, resized or due: draw what is known at once, then ask the server. */
abstract class CardWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = later(context) { Widgets.draw(it, Pulse.last(it), ids); Live.now(it) }
    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) = later(context) { Widgets.draw(it, Pulse.last(it), intArrayOf(id)) }
    override fun onEnabled(context: Context) = Live.apply(context)
    override fun onDisabled(context: Context) = Live.apply(context)

    private fun later(context: Context, block: suspend (Context) -> Unit) {
        val app = context.applicationContext
        val pending = goAsync()
        CoroutineScope(Dispatchers.Default).launch { try { withTimeoutOrNull(9_000) { runCatching { block(app) } } } finally { pending.finish() } }
    }
}

// One class each: Android knows a widget by its class, and by that name the owner's launcher keeps it.
class ViewsWidget : CardWidget()
class TodayWidget : CardWidget()
class NetworksWidget : CardWidget()
class GrowthWidget : CardWidget()
class NextWidget : CardWidget()
class DayWidget : CardWidget()
class WeekWidget : CardWidget()
class ReviewWidget : CardWidget()
class StarWidget : CardWidget()
class TopWidget : CardWidget()
class PlaceWidget : CardWidget()
class RivalsWidget : CardWidget()
class MoneyWidget : CardWidget()
class GoalsWidget : CardWidget()
class AdviceWidget : CardWidget()
class HeatWidget : CardWidget()
class LumiWidget : CardWidget()
class WorkWidget : CardWidget()
class OutWidget : CardWidget()
class SummaryWidget : CardWidget()
class KeysWidget : CardWidget()
class TurningWidget : CardWidget()
