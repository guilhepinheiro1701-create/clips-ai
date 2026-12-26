/**
 * The live notification: Android's Live Update, which Samsung shows in the Now Bar and as a chip in the status bar.
 * Off until the owner switches it on, and gone with one tap. It uses only the system's own templates, because
 * Android promotes no other kind: a progress line with a colour for each network and a mark for each post, a clock
 * the system counts down, and on Android 17 up to three numbers side by side.
 */
package app.clipforge.android.live

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.drawable.Icon
import android.os.Build
import android.os.PowerManager
import androidx.annotation.RequiresApi
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.core.content.edit
import app.clipforge.android.R
import app.clipforge.android.data.*
import app.clipforge.android.ui.*
import kotlinx.coroutines.delay
import kotlinx.serialization.Serializable
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.roundToInt

/** What it can show, and the words for the settings. */
enum class LiveKind(val label: String, val hint: String) {
    Next("Próximo post", "Contagem regressiva até o vídeo sair, com o nome e as redes"),
    Day("Fila do dia", "O dia numa barra, com uma marca para cada post"),
    Views("Views do dia e da semana", "Os números de hoje, da semana e do mês"),
    Networks("Views por rede", "Quanto cada rede trouxe, cada uma na sua cor"),
    Star("Vídeo campeão", "O vídeo que mais rendeu no mês"),
    Viewx("Posição na Viewx", "Sua colocação e o caminho até a próxima meta"),
    Goal("Meta", "O quanto falta para a sua primeira meta"),
    Review("Para revisar", "Quantos clipes esperam você"),
    Work("Produção", "O andamento do que está sendo processado"),
    Lumi("Análise da Lumi", "Uma observação curta sobre os seus números"),
}

@Serializable data class LivePrefs(
    val on: Boolean = false, val show: List<LiveKind> = listOf(LiveKind.Next, LiveKind.Views, LiveKind.Networks),
    /** Move on to the next one by itself. */ val turning: Boolean = true,
    /** Minutes between looks while the phone is awake. */ val every: Int = 5,
    /** Only within this many hours of the next post; 0 is always. */ val near: Int = 0,
    val picture: Boolean = true, val private: Boolean = false, /** Numbers count up and the line fills when it changes. */ val motion: Boolean = true,
)

/** One stretch or mark on the line, of a total of 1000. */
class Mark(val at: Int, val color: Int)
/** What one of them says now, before any of Android's templates. */
class LiveCard(
    val kind: LiveKind, val title: String, val text: String, /** Up to seven letters, for the chip. */ val chip: String, val route: String, val color: Int,
    /** Of 1000. */ val progress: Int? = null, val parts: List<Mark> = emptyList(), val marks: List<Mark> = emptyList(),
    val until: Instant? = null, /** Up to three: a name and its value. */ val figures: List<Pair<String, String>> = emptyList(), val cover: String? = null, val mood: Mood = Mood.Idle,
    /** The title with its number part of the way up, for the moment it comes in. */ val counting: ((Float) -> String)? = null,
)

object LiveNote {
    private const val CHANNEL = "live"
    private const val ID = 77

    private fun store(c: Context) = c.applicationContext.getSharedPreferences("live", 0)
    fun prefs(c: Context): LivePrefs = store(c).getString("prefs", null)?.let { runCatching { json.decodeFromString<LivePrefs>(it) }.getOrNull() } ?: LivePrefs()
    fun setPrefs(c: Context, p: LivePrefs) {
        store(c).edit { putString("prefs", json.encodeToString(LivePrefs.serializer(), p)) }
        if (!p.on) hide(c)
        Live.apply(c)
        if (p.on) Live.redraw(c)
    }
    fun hide(c: Context) { round.incrementAndGet(); c.getSystemService(NotificationManager::class.java).cancel(ID) }
    /** Whoever draws last wins: an older one coming in stops where it is. */
    private val round = AtomicInteger()
    @Volatile private var shown = ""
    fun turn(c: Context) = store(c).edit { putInt("turn", store(c).getInt("turn", 0) + 1) }

    /** Android lets the owner refuse the promotion for one app. Before Android 16 there is none, only the notification. */
    fun promoted(c: Context) = Build.VERSION.SDK_INT >= 36 && c.getSystemService(NotificationManager::class.java).canPostPromotedNotifications()

    /** The one for now, passing over those with nothing to say. */
    fun pick(p: Pulse, prefs: LivePrefs, turn: Int, now: Instant = Instant.now()): LiveCard? {
        val next = p.next(now)?.at
        if (prefs.near > 0 && (next == null || Duration.between(now, next).toHours() >= prefs.near)) return null
        val said = prefs.show.mapNotNull { card(it, p, now) }
        if (said.isEmpty()) return null
        // A post about to go out comes before everything.
        said.find { it.kind == LiveKind.Next }?.takeIf { next != null && Duration.between(now, next).toMinutes() < 10 }?.let { return it }
        return said[Math.floorMod(turn, said.size)]
    }

    fun card(kind: LiveKind, p: Pulse, now: Instant = Instant.now(), zone: ZoneId = ZoneId.systemDefault()): LiveCard? {
        fun ink(network: String) = channelAccent(network).color.toArgb()
        val tint = when (kind) { LiveKind.Next -> Face.Next; LiveKind.Day -> Face.Day; LiveKind.Views -> Face.Views; LiveKind.Networks -> Face.Networks; LiveKind.Star -> Face.Star; LiveKind.Viewx -> Face.Place; LiveKind.Goal -> Face.Goals; LiveKind.Review -> Face.Review; LiveKind.Work -> Face.Work; LiveKind.Lumi -> Face.Lumi }.accent.color.toArgb()
        return when (kind) {
            LiveKind.Next -> p.next(now)?.let { o ->
                val left = Duration.between(now, o.at)
                // From the post before, or six hours, whichever is nearer: the line fills as the time comes.
                val from = p.posts.mapNotNull { it.instant }.filter { it < now }.maxOrNull()?.let { maxOf(it, o.at.minusSeconds(6 * 3600)) } ?: o.at.minusSeconds(6 * 3600)
                val whole = Duration.between(minOf(from, now), o.at).seconds.coerceAtLeast(1)
                LiveCard(kind, o.title, "Sai ${o.at.soon()} · ${o.platforms.joinToString(", ") { platformName(it) }}", if (left.toHours() < 1) "${left.toMinutes().coerceAtLeast(0)} min" else o.at.atZone(zone).toLocalTime().toString().take(5), "calendar", tint,
                    ((1 - left.seconds / whole.toDouble()) * 1000).roundToInt().coerceIn(0, 1000), o.platforms.map { Mark(1000 / o.platforms.size, ink(it)) }, until = o.at, cover = p.cover(o.clipId), mood = if (left.toMinutes() < 10) Mood.Happy else Mood.Idle)
            }
            LiveKind.Day -> p.on(now.atZone(zone).toLocalDate(), zone).takeIf { it.isNotEmpty() }?.let { all ->
                val done = all.count { it.kind != PostKind.Scheduled }
                fun at(i: Instant) = i.atZone(zone).let { (it.hour * 60 + it.minute) * 1000 / 1440 }
                val n = p.next(now)
                LiveCard(kind, if (done == all.size) "Os ${all.size} posts de hoje saíram" else "$done de ${all.size} posts já saíram hoje", n?.let { "Próximo ${it.at.soon()}: ${it.title}" } ?: "Nada mais na fila", "$done/${all.size}", "calendar", tint,
                    at(now), listOf(Mark(1000, tint)), all.map { Mark(at(it.instant!!).coerceIn(1, 999), ink(it.platform)) }.distinctBy { it.at }, mood = if (done == all.size) Mood.Happy else Mood.Idle)
            }
            LiveKind.Views -> p.today?.let { d ->
                LiveCard(kind, "${compact(d.views)} views ${dayWord(d.date)}", "${compact(p.sum(7))} na semana" + (p.weekly?.let { ", ${percent(it)}" } ?: "") + " · ${compact(p.month?.total ?: 0.0)} no mês", compact(d.views), "metrics", tint,
                    p.sum(7, 7).takeIf { it > 0 }?.let { (p.sum(7) / it * 1000).roundToInt().coerceIn(0, 1000) },
                    figures = listOf(dayWord(d.date).replaceFirstChar(Char::uppercase) to compact(d.views), "Semana" to compact(p.sum(7)), "Mês" to compact(p.month?.total ?: 0.0)), mood = if ((p.weekly ?: 0.0) > 0) Mood.Happy else Mood.Idle, counting = { "${compact(d.views * it)} views ${dayWord(d.date)}" })
            }
            LiveKind.Networks -> p.month?.byChannel?.filter { it.views > 0 }?.sortedByDescending { it.views }?.takeIf { it.isNotEmpty() }?.let { all ->
                LiveCard(kind, "${compact(p.month.total)} views em 30 dias", all.joinToString(" · ") { "${platformName(it.platform)} ${compact(it.views)}" }, compact(p.month.total), "metrics", tint,
                    1000, all.map { Mark((it.share * 1000).roundToInt().coerceAtLeast(12), ink(it.platform)) }, figures = all.take(3).map { platformName(it.platform) to compact(it.views) }, counting = { "${compact(p.month.total * it)} views em 30 dias" })
            }
            LiveKind.Star -> p.top.firstOrNull()?.let { LiveCard(kind, it.title ?: "Vídeo campeão", "${compact(it.views)} views no ${platformName(it.platform)}, o maior do mês", compact(it.views), "metrics", tint, cover = p.cover(it.clipId), mood = Mood.Happy) }
            LiveKind.Viewx -> p.outlook?.let { o ->
                val g = o.nextGoal
                LiveCard(kind, "${o.position}º em ${o.name.substringAfter(" - ", o.name)}", if (g != null) "Faltam ${compact(g.views)} views para o ${g.position}º · ${o.daysLeft} dias" else "${o.daysLeft} dias para o fim", "${o.position}º", "ranking", tint,
                    g?.takeIf { it.views > 0 }?.let { (o.views / (o.views + it.views) * 1000).roundToInt() })
            }
            LiveKind.Goal -> p.goals.firstOrNull()?.let { LiveCard(kind, it.label, it.note.ifBlank { "${(it.progress * 100).roundToInt()}% do caminho" }, "${(it.progress * 100).roundToInt()}%", "ranking", tint, (it.progress * 1000).roundToInt().coerceIn(0, 1000), mood = if (it.onTrack) Mood.Happy else Mood.Idle) }
            LiveKind.Review -> p.waiting.takeIf { it.isNotEmpty() }?.let { LiveCard(kind, if (it.size == 1) "Um clipe para revisar" else "${it.size} clipes para revisar", it[0].clip.title, if (it.size > 9) "${it.size}" else "${it.size} rev.", "review", tint, cover = it[0].clip.thumbnailKey) }
            LiveKind.Work -> p.jobs.firstOrNull()?.let { LiveCard(kind, it.project.name, stageName(it.stage), "${it.progress.roundToInt()}%", "home", tint, (it.progress * 10).roundToInt().coerceIn(0, 1000), mood = Mood.Thinking) }
            LiveKind.Lumi -> tip(p)?.let { LiveCard(kind, it.title, it.text, "Lumi", "talk", tint, mood = if (it.good == true) Mood.Happy else Mood.Idle) }
        }
    }

    /** [moving] false draws it at once, for places that must be quick. */
    suspend fun show(c: Context, p: Pulse, moving: Boolean = true) {
        val prefs = prefs(c)
        if (!prefs.on || p.empty || !Notifier.allowed(c)) return
        val card = pick(p, prefs, store(c).getInt("turn", 0)) ?: return hide(c)
        val art = card.cover?.takeIf { prefs.picture }?.let { Widgets.pictures(c, listOf(it), 256)[it] }
        c.getSystemService(NotificationManager::class.java).apply {
            createNotificationChannel(NotificationChannel(CHANNEL, "Ao vivo", NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "A notificação ao vivo e a Now Bar, quando você liga"; setSound(null, null); enableVibration(false); setShowBadge(false)
            })
            val turn = round.incrementAndGet()
            val key = "${card.kind}|${card.title}|${card.progress?.div(20)}"
            val animate = moving && prefs.motion && key != shown && c.getSystemService(PowerManager::class.java).isInteractive
            shown = key
            // Android draws about five changes a second for one app and drops the rest: slow enough that all of them,
            // and above all the last, are seen.
            if (animate) for (i in 0 until FRAMES) {
                if (round.get() != turn) return
                notify(ID, build(c, card, prefs, art, 1 - (1 - i / FRAMES.toFloat()).let { it * it * it }, i * 0.33f))
                delay(260)
            }
            if (animate) delay(120)
            if (round.get() == turn && prefs(c).on) notify(ID, build(c, card, prefs, art))
        }
    }

    val samsung get() = Build.MANUFACTURER.equals("samsung", true)

    private const val FRAMES = 6

    /** [grown] is how far in it is, from 0 to 1; [clock] moves Lumi. */
    fun build(c: Context, card: LiveCard, prefs: LivePrefs, cover: ImageBitmap?, grown: Float = 1f, clock: Float = 0.4f): Notification {
        val b = Notification.Builder(c, CHANNEL).setSmallIcon(R.drawable.ic_note).setContentTitle(if (grown < 1f) card.counting?.invoke(grown) ?: card.title else card.title).setContentText(card.text).setSubText(card.kind.label)
            .setColor(card.color).setOngoing(true).setOnlyAlertOnce(true).setLocalOnly(true).setCategory(Notification.CATEGORY_PROGRESS)
            .setContentIntent(Widgets.open(c, card.route, "note")).setDeleteIntent(LiveReceiver.of(c, LiveReceiver.STOP))
            .setVisibility(if (prefs.private) Notification.VISIBILITY_PRIVATE else Notification.VISIBILITY_PUBLIC)
        val left = card.until?.let { Duration.between(Instant.now(), it) }
        if (card.until != null && !left!!.isNegative) b.setWhen(card.until.toEpochMilli()).setShowWhen(true).setUsesChronometer(left.toHours() < 24).setChronometerCountDown(true) else b.setShowWhen(false)
        if (prefs.picture) b.setLargeIcon(badge(card, cover, grown, clock))
        if (prefs.show.size > 1) b.addAction(Notification.Action.Builder(null, "Próximo", LiveReceiver.of(c, LiveReceiver.NEXT)).build())
        b.addAction(Notification.Action.Builder(null, "Desligar", LiveReceiver.of(c, LiveReceiver.STOP)).build())
        if (Build.VERSION.SDK_INT >= 36) {
            // The chip: the clock when it counts down, a few letters otherwise.
            if (card.until == null) b.setShortCriticalText(card.chip.take(7))
            // Android 16's first version has the request only as this extra (Builder.setRequestPromotedOngoing came later).
            b.extras.putBoolean("android.requestPromotedOngoing", true)
            // No Samsung extra: "android.ongoingActivityNoti.automation" does open the Now Bar, but signs the note as
            // "Gemini Intelligence". Under its own name an app gets there with a developer option (ui/LivePages.kt).
            // One UI draws the progress and big text styles in the bar; the figures of Android 17 it does not know there.
            if (!(Build.VERSION.SDK_INT >= 37 && !samsung && card.figures.isNotEmpty() && figures(b, card))) b.setStyle(if (card.progress != null) line(card, grown, clock) else Notification.BigTextStyle().bigText(card.text))
        } else {
            card.progress?.let { b.setProgress(1000, (it * grown).roundToInt(), false) }
            b.setStyle(Notification.BigTextStyle().bigText(card.text))
        }
        return b.build()
    }

    @RequiresApi(36)
    private fun line(card: LiveCard, grown: Float, clock: Float): Notification.Style = Notification.ProgressStyle().apply {
        val parts = card.parts.ifEmpty { listOf(Mark(1000, card.color)) }
        parts.forEach { addProgressSegment(Notification.ProgressStyle.Segment(it.at).setColor(it.color)) }
        card.marks.forEach { addProgressPoint(Notification.ProgressStyle.Point(it.at).setColor(it.color)) }
        setProgress((card.progress!! / 1000f * grown * parts.sumOf { it.at }).roundToInt())
        // The networks' line is a whole, not a way to go.
        if (card.kind == LiveKind.Networks) isStyledByProgress = false
        else {
            setProgressTrackerIcon(Icon.createWithBitmap(face(card.mood, 96, clock)))
            // Where the way ends, lit once it is reached.
            setProgressEndIcon(Icon.createWithBitmap(goal(card.color, card.progress >= 1000 && grown >= 1f)))
        }
    }

    /** Android 17's three numbers side by side. Reached by name: this app is built against Android 16. */
    private fun figures(b: Notification.Builder, card: LiveCard): Boolean = runCatching {
        val metric = Class.forName("android.app.Notification\$Metric")
        val value = Class.forName("android.app.Notification\$Metric\$MetricValue")
        val text = Class.forName("android.app.Notification\$Metric\$FixedText").getConstructor(CharSequence::class.java)
        val style = Class.forName("android.app.Notification\$MetricStyle")
        val s = style.getConstructor().newInstance()
        card.figures.take(3).forEach { (name, v) -> style.getMethod("addMetric", metric).invoke(s, metric.getConstructor(value, CharSequence::class.java).newInstance(text.newInstance(v), name)) }
        style.getMethod("setCriticalMetric", Int::class.javaPrimitiveType).invoke(s, 0)
        b.setStyle(s as Notification.Style)
        true
    }.getOrDefault(false)

    private fun picture(side: Int, draw: DrawScope.() -> Unit): Bitmap {
        val out = ImageBitmap(side, side)
        CanvasDrawScope().draw(Density(1f), LayoutDirection.Ltr, Canvas(out), Size(side.toFloat(), side.toFloat()), draw)
        return out.asAndroidBitmap()
    }
    private fun face(mood: Mood, side: Int, clock: Float = 0.4f) = picture(side) { lumiAt(mood, clock, size.width) }

    /** The cover, or Lumi on a lit disc, inside a ring that fills with the line below it. */
    internal fun badge(card: LiveCard, cover: ImageBitmap?, grown: Float, clock: Float) = picture(256) {
        val ink = Color(card.color)
        val hue = FloatArray(3).also { android.graphics.Color.colorToHSV(card.color, it) }
        val deep = Color(android.graphics.Color.HSVToColor(floatArrayOf((hue[0] + 28f) % 360f, (hue[1] * 1.15f).coerceAtMost(1f), 0.34f)))
        val ring = 15f
        val r = size.width / 2 - ring - 9f
        if (cover == null) {
            drawCircle(Brush.radialGradient(listOf(ink, deep), Offset(size.width * 0.36f, size.height * 0.26f), size.width * 0.78f), r)
            drawCircle(Brush.verticalGradient(listOf(Color.White.copy(alpha = 0.30f), Color.Transparent), 0f, size.height * 0.5f), r)
            translate(size.width * 0.17f, size.height * 0.17f) { lumiAt(card.mood, clock, this@picture.size.width * 0.66f) }
        } else {
            val art = square(cover.asAndroidBitmap()).asImageBitmap()
            clipPath(Path().apply { addOval(Rect(center, r)) }) { drawImage(art, dstOffset = IntOffset((center.x - r).toInt(), (center.y - r).toInt()), dstSize = IntSize((r * 2).toInt() + 1, (r * 2).toInt() + 1)) }
        }
        val at = Offset(ring / 2 + 2, ring / 2 + 2)
        val box = Size(size.width - ring - 4, size.height - ring - 4)
        drawArc(ink.copy(alpha = 0.26f), 0f, 360f, false, at, box, style = Stroke(ring))
        val full = (card.progress ?: 1000) / 1000f * grown
        val parts = card.parts.takeIf { it.size > 1 } ?: listOf(Mark(1000, card.color))
        val whole = parts.sumOf { it.at }.toFloat()
        var from = 0f
        for (m in parts) {
            val long = m.at / whole
            val done = (full - from).coerceIn(0f, long)
            if (done > 0f) drawArc(Color(m.color), -90f + from * 360f + if (parts.size > 1) 5f else 0f, (done * 360f - if (parts.size > 1) 10f else 0f).coerceAtLeast(1f), false, at, box, style = Stroke(ring, cap = StrokeCap.Round))
            from += long
        }
    }

    private fun goal(color: Int, reached: Boolean) = picture(72) {
        val ink = Color(color)
        drawCircle(ink.copy(alpha = if (reached) 1f else 0.28f), size.width * 0.44f)
        val mark = Path().apply { moveTo(size.width * 0.31f, size.height * 0.52f); lineTo(size.width * 0.45f, size.height * 0.66f); lineTo(size.width * 0.70f, size.height * 0.37f) }
        drawPath(mark, if (reached) Color(0xFF14121A) else ink, style = Stroke(size.width * 0.09f, cap = StrokeCap.Round))
    }
    private fun square(b: Bitmap): Bitmap { val s = minOf(b.width, b.height); return Bitmap.createBitmap(b, (b.width - s) / 2, (b.height - s) / 3, s, s) }
}
