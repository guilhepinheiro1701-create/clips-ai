/**
 * Métricas: the views the owner's videos bring. Total for a window with the change against the window before,
 * views per day, views per channel (TikTok, Instagram, YouTube, Kwai…) and the videos with the most views.
 * Every number comes from the server (/api/metrics, src/lib/metrics.ts): Viewx's statement for every platform,
 * ClipForge's own posts for titles and YouTube views.
 */
package app.clipforge.android.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.edit
import app.clipforge.android.data.*
import kotlinx.coroutines.delay
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private val Windows = listOf(7 to "7 dias", 30 to "30 dias", 90 to "90 dias", 0 to "Tudo")
private val Pt = Locale.forLanguageTag("pt-BR")
private val DayMonth = DateTimeFormatter.ofPattern("d MMM", Pt)

/** Blinks once for each answer of the server. */
@Composable
private fun LiveDot(beat: Int, off: Boolean, youtubeAt: String?) {
    val t = remember { Animatable(1f) }
    LaunchedEffect(beat) { if (beat > 0) { t.snapTo(0f); t.animateTo(1f, tween(760, easing = LinearEasing)) } }
    val ink = if (off) Ink.Bad else Ink.Good
    Row(Modifier.padding(horizontal = 6.dp).semantics(mergeDescendants = true) {}, Arrangement.spacedBy(9.dp), Alignment.CenterVertically) {
        Canvas(Modifier.size(20.dp)) {
            val r = 4.5.dp.toPx()
            if (!off) drawCircle(ink.copy(alpha = 0.5f * (1 - t.value)), r + (size.width / 2 - r) * t.value)
            drawCircle(ink.copy(alpha = if (off) 1f else 0.3f + 0.7f * (t.value * 1.8f).coerceAtMost(1f)), r)
        }
        Text(if (off) "Sem conexão" else "Ao vivo" + (youtubeAt?.let { runCatching { Instant.parse(it) }.getOrNull() }?.let { " · YouTube lido às ${it.time()}" } ?: ""), style = Type.Footnote, color = Ink.Secondary)
    }
}

/** A colour per channel, the same everywhere the channel shows. */
fun channelAccent(platform: String) = Accent(
    when (platform.lowercase()) { "tiktok" -> 190f; "instagram" -> 350f; "youtube" -> 25f; "kwai" -> 60f; "facebook" -> 255f; "xcom", "x" -> 285f; else -> 140f },
)

/** Two letters for a channel, as creators write them. */
fun platformBadge(platform: String) = when (platform.lowercase()) {
    "tiktok" -> "TT"; "instagram" -> "IG"; "youtube" -> "YT"; "kwai" -> "KW"; "facebook" -> "FB"; "xcom", "x" -> "X"
    else -> platform.take(2).uppercase()
}

/** Kept across tab switches: the panel draws the last answer at once and refreshes underneath. */
object MetricsMemory { var last: Metrics? = null }

@Composable
fun MetricsScreen() {
    val app = LocalApp.current
    val api = LocalApi.current
    val context = LocalContext.current
    val prefs = remember { context.getSharedPreferences("metrics", 0) }
    var days by rememberSaveable { mutableIntStateOf(prefs.getInt("days", 30)) }
    var m by remember { mutableStateOf(MetricsMemory.last) }
    var problem by remember { mutableStateOf<String?>(null) }
    var channel by rememberSaveable { mutableStateOf<String?>(null) }
    var side by rememberSaveable { mutableStateOf("views") }
    LaunchedEffect(api) { if (m == null) Store.read(context, api.base.toString(), "metrics", Metrics.serializer())?.let { if (m == null) m = it } }

    var beat by remember { mutableIntStateOf(0) }
    var youtubeAt by remember { mutableStateOf<String?>(null) }
    val stamp = remember(days) { mutableStateOf("") }
    suspend fun load(whole: Boolean = true) {
        app.attempt(onError = { problem = it }) { api.metricsLive(days, if (whole) "" else stamp.value) }?.let { a ->
            stamp.value = a.stamp; youtubeAt = a.youtubeAt; problem = null; beat++
            // Null is "the same as before": nothing to draw or keep again.
            a.metrics?.let {
                m = it; MetricsMemory.last = it
                Store.write(context, api.base.toString(), "metrics", Metrics.serializer(), it)
            }
        }
    }
    // Every second while the panel shows, one question at a time; slower while the server is away.
    WhileVisible(days, 1_000) { load(whole = false); if (problem != null) delay(9_000) }

    Column(
        Modifier.fillMaxSize().fadeTop(statusBarHeight()).verticalScroll(rememberScrollState()).padding(screenPadding()), Arrangement.spacedBy(12.dp),
    ) {
        val window: @Composable (Modifier) -> Unit = { Segments(Windows, days, it) { d -> days = d; prefs.edit { putInt("days", d) } } }
        LargeTitle("Métricas") {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                if (isWide() && side == "views") window(Modifier.width(320.dp))
                LumiPill()
                RoundButton(Icons.Retry, "Atualizar") { app.act { load() } }
            }
        }
        Segments(listOf("views" to "Visualizações", "made" to "Produção"), side) { side = it }
        if (side == "made") { Production(); return@Column }
        LiveDot(beat, problem != null, youtubeAt)
        if (!isWide()) window(Modifier)
        val r = m
        if (r == null) { Loading(problem) { app.act { load() } }; return@Column }
        problem?.let { Status("Mostrando o que havia antes. $it", Ink.Warn, Modifier.padding(horizontal = 6.dp), lines = 4) }
        if (r.days != days) Status("Atualizando…", Ink.Tertiary, Modifier.padding(horizontal = 6.dp))

        Board {
        Totals(r)
        if (r.daily.size >= 2) Group {
            SectionTitle("Views por dia")
            Chart(
                r.daily.map { ChartPoint(it.date, it.views, null, null, null) }, ::compact,
                Modifier.fillMaxWidth().glass().padding(16.dp), "Views por dia no período",
            )
        }
        if (r.byChannel.isNotEmpty()) Group {
            SectionTitle("Por canal")
            Channels(r.byChannel)
        }

        Group {
        SectionTitle("Vídeos com mais views")
        val platforms = r.top.map { it.platform }.distinct()
        if (platforms.size > 1) ChipRow {
            Chip("Todos", channel == null) { channel = null }
            platforms.forEach { p -> Chip(platformName(p), channel == p) { channel = if (channel == p) null else p } }
        }
        val shown = r.top.filter { channel == null || it.platform == channel }.take(25)
        if (shown.isEmpty()) Empty(Icons.Film, "Nenhum vídeo no período", "Os vídeos aparecem aqui quando a Viewx ou o ClipForge registram views neles.")
        else Column(Modifier.fillMaxWidth().glass().padding(horizontal = 12.dp, vertical = 6.dp)) {
            shown.forEachIndexed { i, v -> VideoRow(i + 1, v) }
        }
        }
        }

        MoreNumbers()
        Text(
            listOfNotNull(
                r.sources.viewx?.let { "Viewx lida em ${Instant.parse(it).dayAndTime()}" } ?: "Conecte a Viewx (aba Viewx) para ver todas as redes",
                if (r.sources.clipforge > 0) "${r.sources.clipforge} posts do ClipForge" else null,
            ).joinToString(" · "),
            Modifier.padding(horizontal = 20.dp), style = Type.Footnote, color = Ink.Tertiary,
        )
    }
}

@Composable
internal fun Totals(r: Metrics) {
    val accent = LocalAccent.current
    Column(Modifier.fillMaxWidth().glass().padding(18.dp), Arrangement.spacedBy(6.dp)) {
        val period = when {
            r.days == 0 -> "Total de views"
            r.from != null -> "Views de ${LocalDate.parse(r.from).format(DayMonth)} a ${LocalDate.parse(r.to).format(DayMonth)}"
            else -> "Views nos últimos ${r.days} dias"
        }
        Text(period, style = Type.Subhead, color = Ink.Secondary)
        Text(whole(counted(r.total)), style = Type.Large, color = accent.light, maxLines = 1)
        r.previous?.takeIf { it > 0 }?.let { prev ->
            val change = (r.total - prev) / prev * 100
            Text(
                "${if (change >= 0) "▲" else "▼"} ${String.format(Pt, "%.0f", kotlin.math.abs(change))}% contra os ${r.days} dias anteriores",
                style = Type.Footnote, color = if (change >= 0) Ink.Good else Ink.Bad,
            )
        }
        Row(Modifier.fillMaxWidth().padding(top = 8.dp), Arrangement.spacedBy(12.dp)) {
            Stat("Por dia", compact(r.perDay), Modifier.weight(1f))
            Stat("Posts", whole(r.posts.toDouble()), Modifier.weight(1f))
            Stat("Por post", compact(r.viewsPerPost), Modifier.weight(1f))
        }
    }
}

/** A figure that fits a third of a phone: label on top, value below, neither cut. */
@Composable
fun Stat(label: String, value: String, modifier: Modifier = Modifier, note: String? = null, color: Color = Ink.Primary) {
    Column(modifier, Arrangement.spacedBy(2.dp)) {
        Text(label, style = Type.Footnote, color = Ink.Secondary, maxLines = 2)
        Text(value, style = Type.Headline, color = color, maxLines = 1, softWrap = false)
        note?.let { Text(it, style = Type.Caption, color = Ink.Tertiary, maxLines = 2) }
    }
}

@Composable
internal fun Channels(list: List<MxChannel>) {
    Column(Modifier.fillMaxWidth().glass().padding(18.dp), Arrangement.spacedBy(14.dp)) {
        list.forEachIndexed { i, c ->
            val accent = channelAccent(c.platform)
            val long = grown(i)
            Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(6.dp)) {
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                    Box(Modifier.size(10.dp).clip(RoundedCornerShape(3.dp)).background(accent.color))
                    Text(platformName(c.platform), Modifier.weight(1f), style = Type.Subhead, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(whole(c.views), style = Type.Subhead)
                }
                Box(Modifier.fillMaxWidth().height(6.dp).clip(Shapes.Pill).background(Color.White.copy(alpha = 0.06f))) {
                    Box(Modifier.fillMaxWidth(c.share.toFloat().coerceIn(0f, 1f) * long).fillMaxHeight().clip(Shapes.Pill).background(accent.color))
                }
                Text(
                    "${String.format(Pt, "%.0f", c.share * 100)}% das views" + if (c.posts > 0) " · ${c.posts} ${if (c.posts == 1) "vídeo" else "vídeos"}" else "",
                    style = Type.Caption, color = Ink.Tertiary,
                )
            }
        }
    }
}

@Composable
internal fun VideoRow(rank: Int, v: MxVideo) {
    val links = LocalUriHandler.current
    val nav = LocalNav.current
    val accent = channelAccent(v.platform)
    val title = v.title?.takeIf { it.isNotBlank() } ?: v.campaign?.substringAfter(" - ")?.let { "Vídeo em $it" } ?: "Vídeo no ${platformName(v.platform)}"
    val posted = v.postedAt?.let { runCatching { Instant.parse(it).atZone(ZoneId.systemDefault()).toLocalDate().format(DayMonth) }.getOrNull() }
    Row(
        Modifier.fillMaxWidth().pressable(label = title, enabled = v.url != null || v.clipId != null) {
            when {
                v.url != null -> runCatching { links.openUri(v.url) }
                v.clipId != null -> nav.navigate("clip/${v.clipId}")
            }
        }.padding(vertical = 10.dp, horizontal = 4.dp),
        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
    ) {
        Text("$rank", Modifier.widthIn(min = 22.dp), style = Type.Subhead, color = Ink.Secondary)
        Box(Modifier.size(36.dp).clip(RoundedCornerShape(10.dp)).background(accent.soft), Alignment.Center) {
            Text(platformBadge(v.platform), style = Type.Footnote, color = accent.light)
        }
        Column(Modifier.weight(1f)) {
            Text(title, style = Type.Subhead, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(listOfNotNull(platformName(v.platform), posted, v.campaign?.substringAfter(" - ")?.takeIf { v.title != null }).joinToString(" · "), style = Type.Caption, color = Ink.Tertiary, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Text(compact(v.views), style = Type.Headline, color = Ink.Primary, softWrap = false)
    }
}
