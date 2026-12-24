/**
 * The cards themselves: what each home-screen widget and each scene of the rest mode shows. Every card reads the
 * same [Pulse] and draws itself for the room it gets, from a strip one cell tall to the whole screen.
 */
package app.clipforge.android.live

import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageShader
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.TileMode
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import app.clipforge.android.data.*
import app.clipforge.android.ui.Accent
import app.clipforge.android.ui.Icons
import app.clipforge.android.ui.Ink
import app.clipforge.android.ui.Mood
import app.clipforge.android.ui.Tab
import app.clipforge.android.ui.asFraction
import app.clipforge.android.ui.channelAccent
import app.clipforge.android.ui.platformBadge
import app.clipforge.android.ui.stageName
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

private val Bold = FontWeight.SemiBold
private val Pt = Locale.forLanguageTag("pt-BR")
private val Hour = DateTimeFormatter.ofPattern("HH:mm")
private val zone: ZoneId get() = ZoneId.systemDefault()
private fun Instant.hour() = atZone(zone).format(Hour)
/** "hoje 18:30", "amanhã 09:00", "qui 12:00" */
internal fun Instant.soon(): String {
    val day = atZone(zone).toLocalDate()
    val word = when (Duration.between(LocalDate.now().atStartOfDay(), day.atStartOfDay()).toDays()) { 0L -> "hoje"; 1L -> "amanhã"; else -> day.dayOfWeek.getDisplayName(TextStyle.SHORT, Pt).trimEnd('.') }
    return "$word ${hour()}"
}
internal fun percent(v: Double) = "${if (v >= 0) "+" else "−"}${(abs(v) * 100).roundToInt()}%"

/** What a card says when there is only room for one line; also what a screen reader reads. */
class Brief(val value: String, val label: String, val change: Double? = null)

private const val P = 16f
/** Where a card's own content starts, under its name. */
private const val TOP = 46f

enum class Face(
    val title: String, val detail: String, val icon: ImageVector, val hue: Float, val route: String, /** Cells wide and tall when first placed. */ val cells: Pair<Int, Int>,
    val brief: (Pulse) -> Brief, val pictures: (Pulse) -> List<String?> = { emptyList() }, /** Worth a scene in the rest mode, with what there is now. */ val worth: (Pulse) -> Boolean = { true }, val draw: Pen.(Pulse) -> Unit,
) {
    Views("Views do mês", "O total em todas as redes e a curva dos dias", Icons.Trend, 285f, "metrics", 4 to 2,
        { Brief(compact(it.month?.total ?: 0.0), "views em 30 dias", it.monthly) }, worth = { it.days.size > 1 }, draw = { p ->
            val m = p.month
            val floor = if (h > 200f) h * 0.42f else h * 0.3f
            area(p.days.map { it.views }, 0f, h - floor, w - 8f, floor - 6f, accent.color)
            head(if (w > 220f) "Views em 30 dias" else "30 dias", p)
            number(compact((m?.total ?: 0.0) * grow(0f, 0.8f)), P, TOP, big())
            p.monthly?.let { change(it, P, TOP + big() * 1.2f + 6f, if (w > 220f) "que no mês anterior" else "") }
        }),

    Today("Views do dia", "O dia mais recente e os que vieram antes", Icons.Chart, 72f, "metrics", 2 to 2,
        { p -> Brief(compact(p.today?.views ?: 0.0), "views ${dayWord(p.today?.date)}", p.days.takeLast(2).takeIf { it.size == 2 && it[0].views > 0 }?.let { it[1].views / it[0].views - 1 }) }, worth = { it.days.size > 1 }, draw = { p ->
            head(dayWord(p.today?.date).replaceFirstChar(Char::uppercase), p)
            number(compact((p.today?.views ?: 0.0) * grow(0f, 0.8f)), P, TOP, big())
            val top = TOP + big() * 1.2f + 14f
            val n = if (w > 220f) 14 else 7
            val shown = p.days.takeLast(n)
            val letters = h - top > 60f
            bars(shown.map { it.views }, P - 3, top, w - 2 * P + 6, h - top - P - if (letters) 18f else 0f)
            if (letters) names(shown.map { runCatching { LocalDate.parse(it.date) }.getOrNull() }, h - P - 13f)
        }),

    Networks("Views por rede", "Quanto cada rede trouxe no mês", Icons.Overview, 190f, "metrics", 4 to 2,
        { p -> p.month?.byChannel?.maxByOrNull { it.views }.let { Brief(it?.let { c -> "${(c.share * 100).roundToInt()}%" } ?: "0%", it?.let { c -> "no ${platformName(c.platform)}" } ?: "sem views ainda") } }, worth = { !it.month?.byChannel.isNullOrEmpty() }, draw = { p ->
            val parts = p.month?.byChannel.orEmpty().filter { it.views > 0 }.sortedByDescending { it.views }
            head("Por rede", p)
            val side = if (w > 220f) minOf(h - TOP - P, w * 0.36f) else 0f
            if (side > 40f) {
                val r = side / 2 - 8f
                var from = 0f
                val x = P + side / 2; val y = TOP + (h - TOP - P) / 2
                ring(x, y, r, 13f, 0f, Brush.linearGradient(listOf(Color.White, Color.White)))
                parts.forEach { c -> val part = c.share.toFloat() * grow(0f, 0.9f); channelAccent(c.platform).let { a -> ring(x, y, r, 13f, (part - 0.012f).coerceAtLeast(0.004f), Brush.linearGradient(listOf(a.light, a.color)), false, from) }; from += part }
                val total = compact(p.month?.total ?: 0.0)
                val s = fit(total, 19f, 2 * r - 22f)
                text(total, x, y - s * 0.62f, s, weight = Bold, align = TextAlign.Center)
            }
            val left = if (side > 40f) P + side + 18f else P
            val rows = parts.take(((h - TOP - P + 8f) / 25f).toInt().coerceIn(1, 6))
            val step = ((h - TOP - P) / rows.size.coerceAtLeast(1)).coerceAtMost(48f)
            val high = TOP + ((h - TOP - P) - step * rows.size + (step - 24f)).coerceAtLeast(0f) / 2
            rows.forEachIndexed { i, c ->
                val y = high + step * i
                val a = grow(0.1f + i * 0.08f, 0.5f)
                val tint = channelAccent(c.platform)
                val v = compact(c.views * a)
                text(v, w - P, y, 13f, weight = Bold, align = TextAlign.End, alpha = a)
                text(platformName(c.platform), left, y, 13f, Ink.Secondary, width = w - P - left - width(v, 13f, Bold) - 8f, alpha = a)
                box(left, y + 18f, w - P - left, 4f, 2f, Color.White.copy(alpha = 0.09f))
                box(left, y + 18f, (w - P - left) * c.share.toFloat() * a, 4f, 2f, tint.color)
            }
            if (rows.isEmpty()) none("Sem views ainda")
        }),

    Growth("Crescimento", "Esta semana contra a anterior", Icons.Up, 158f, "metrics", 2 to 2,
        { Brief(it.weekly?.let(::percent) ?: "—", "na semana") }, worth = { it.weekly != null }, draw = { p ->
            val g = p.weekly
            val tint = if ((g ?: 0.0) >= 0) Ink.Good else Ink.Bad
            head(if (w > 220f) "Semana contra semana" else "Na semana", p)
            number(g?.let { percent(it * grow(0f, 0.8f)) } ?: "—", P, TOP, big(), tint)
            val top = TOP + big() * 1.2f + if (h > 130f) 26f else 10f
            if (h > 130f) text("${compact(p.sum(7))} agora, ${compact(p.sum(7, 7))} antes", P, top - 22f, 12.5f, Ink.Secondary, width = w - 2 * P)
            val now = p.days.takeLast(7).map { it.views }
            val before = p.days.dropLast(7).takeLast(7).map { it.views }
            val high = (now + before).maxOrNull() ?: 1.0
            area(before, P, top + 6, w - 2 * P, h - top - P - 6, Color.White, 1.8f, false, high, 0.32f)
            area(now, P, top + 6, w - 2 * P, h - top - P - 6, tint, 2.6f, false, high)
        }),

    Next("Próximo post", "Contagem ao vivo até o próximo vídeo sair", Icons.Clock, 225f, "calendar", 4 to 2,
        { p -> p.next().let { Brief(it?.at?.soon() ?: "Nada", it?.title ?: "agendado") } }, { p -> listOf(p.next()?.let { p.cover(it.clipId) }) }, { it.next() != null }, { p ->
            val n = p.next()
            val room = w > 220f || h > 220f
            val tall = h - 2 * P
            val wide = if (room && n != null) (if (h > w) minOf((h - TOP - 120f) * 9 / 16, w * 0.5f) else tall * 9 / 16).coerceAtMost(w * 0.34f) else 0f
            if (n != null && wide > 30f) picture(p.cover(n.clipId), w - P - wide, if (h > w) TOP else P, wide, wide * 16 / 9, 13f, grow(0f, 0.5f))
            head(if (room && wide > 30f) "Próximo post" else "Próximo", p, stamp = false)
            val width = w - 2 * P - if (wide > 30f) wide + 12f else 0f
            if (n == null) none("Nada agendado") else {
                if (h > 124f) text(n.title, P, TOP + 2, 14.5f, Ink.Secondary, width = width, lines = if (h > 168f) 2 else 1)
                val left = Duration.between(Instant.now(), n.at)
                val size = fit("00:00:00", if (h > 170f) 40f else 32f, width)
                val y = h - P - 24f - size * 1.2f
                if (left.toHours() >= 24) number(span(left), P, y, fit(span(left), size, width))
                else if (!clockOutside) number(ticking(left), P, y, size, accent.light)
                text(n.at.soon(), P, h - P - 15f, 13f, Ink.Secondary)
                badges(n.platforms, P + width(n.at.soon(), 13f) + 10f, h - P - 17f)
            }
        }),

    Day("Fila de hoje", "O dia numa linha, com cada post no seu horário", Icons.Calendar, 205f, "calendar", 4 to 2,
        { p -> p.on(LocalDate.now()).size.let { Brief("$it", if (it == 1) "post hoje" else "posts hoje") } }, { p -> p.outings().take(4).map { p.cover(it.clipId) } }, { it.on(LocalDate.now()).isNotEmpty() }, { p ->
            val today = p.on(LocalDate.now())
            val done = today.count { it.kind != PostKind.Scheduled }
            head("Hoje", p)
            val line = if (today.isEmpty()) "Nenhum post hoje" else if (done == today.size) "Todos os ${today.size} saíram" else "$done de ${today.size} já saíram"
            text(line, P, TOP - 2, if (w > 220f) 19f else 15f, weight = Bold, width = w - 2 * P)
            val y = TOP + if (w > 220f) 44f else 38f
            val now = Instant.now().atZone(zone).let { (it.hour * 60 + it.minute) / 1440f }
            val long = w - 2 * P
            box(P, y - 3, long, 6f, 3f, Color.White.copy(alpha = 0.10f))
            box(P, y - 3, long * now * grow(0f, 0.7f), 6f, 3f, Brush.horizontalGradient(listOf(accent.deep, accent.light), P * u, (P + long * now) * u))
            today.forEachIndexed { i, post ->
                val at = post.instant!!.atZone(zone).let { (it.hour * 60 + it.minute) / 1440f }
                val a = grow(0.15f + 0.05f * i, 0.4f)
                dot(P + long * at, y, 7.5f * a, Color(0xFF131318)); dot(P + long * at, y, 5.5f * a, channelAccent(post.platform).color, if (post.kind == PostKind.Scheduled) 1f else 0.55f)
            }
            dot(P + long * now, y, 9f + wave(2f), Color.White, 0.2f); dot(P + long * now, y, 4f, Color.White)
            listOf(0f to "0h", 0.25f to "6h", 0.5f to "12h", 0.75f to "18h", 1f to "24h").filter { w > 220f || it.first * 2 % 1f == 0f }.forEach { (at, s) -> text(s, P + long * at, y + 12f, 10.5f, Ink.Tertiary, align = if (at == 0f) TextAlign.Start else if (at == 1f) TextAlign.End else TextAlign.Center) }
            val rows = ((h - y - 32f - P + 8f) / 46f).toInt().coerceIn(0, 5)
            outings(p, rows, y + 38f)
        }),

    Week("Semana", "Quantos posts saem em cada um dos próximos dias", Icons.Calendar, 250f, "calendar", 4 to 2,
        { p -> (0L..6L).sumOf { p.on(LocalDate.now().plusDays(it)).size }.let { Brief("$it", "posts em 7 dias") } }, draw = { p ->
            val days = (0L..6L).map { LocalDate.now().plusDays(it) }
            val n = days.map { p.on(it).size }
            head("Próximos 7 dias", p)
            number("${(n.sum() * grow(0f, 0.7f)).roundToInt()}", P, TOP - 2, if (h > 130f) big() else 26f)
            if (w > 220f) text(if (n.sum() == 1) "post" else "posts", P + width("${n.sum()}", if (h > 130f) big() else 26f, Bold) + 7f, TOP - 2 + (if (h > 130f) big() else 26f) * 0.58f, 14f, Ink.Secondary)
            val top = if (w > 220f && h < 190f) TOP - 4 else TOP + big() * 1.2f + 8f
            val left = if (w > 220f && h < 190f) w * 0.42f else P
            val step = (w - P - left) / 7
            val high = n.max().coerceAtLeast(1)
            val tall = h - top - P - 18f
            days.forEachIndexed { i, d ->
                val a = grow(0.05f + i * 0.05f, 0.5f)
                val t = if (n[i] == 0) 4f else (12f + (tall - 28f) * n[i] / high) * a
                val x = left + step * i + step / 2
                box(x - minOf(step * 0.34f, 13f), top + tall - t, minOf(step * 0.68f, 26f), t, 7f, if (n[i] == 0) Color.White.copy(alpha = 0.12f) else if (i == 0) accent.light else accent.color)
                if (n[i] > 0 && tall > 46f) text("${n[i]}", x, top + tall - t - 16f, 11.5f, Ink.Secondary, align = TextAlign.Center, alpha = a)
                text(d.dayOfWeek.getDisplayName(TextStyle.NARROW, Pt), x, h - P - 12f, 11.5f, if (i == 0) Ink.Primary else Ink.Tertiary, align = TextAlign.Center)
            }
        }),

    Review("Para revisar", "Os clipes que esperam a sua decisão", Icons.Review, 330f, "review", 2 to 2,
        { Brief("${it.waiting.size}", if (it.waiting.size == 1) "clipe para revisar" else "clipes para revisar") }, { p -> p.waiting.take(3).map { it.clip.thumbnailKey } }, { it.waiting.isNotEmpty() }, { p ->
            val n = p.waiting.size
            val beside = w > 220f && h < w * 0.9f
            head(if (w > 220f) "Para revisar" else "Revisar", p, stamp = !beside)
            val tall = if (beside) minOf(h - 2 * P - 8f, w * 0.5f) else h - TOP - P - if (h > 200f) 66f else 4f
            val wide = tall * 9 / 16
            val x = if (beside) w - P - wide * 1.9f else w - P - wide * if (w > 220f) 2f else 1.35f
            val y = if (beside) (h - tall) / 2 else TOP
            p.waiting.take(3).withIndex().reversed().forEach { (i, it) ->
                val turn = when (i) { 0 -> 0f; 1 -> -1f; else -> 1f }
                val a = grow(0.1f + 0.1f * i, 0.6f)
                val s = if (i == 0) 1f else 0.86f
                picture(it.clip.thumbnailKey, x + wide * 0.45f + turn * wide * 0.42f * a + wide * (1 - s) / 2, y + tall * (1 - s) / 2, wide * s, tall * s, 12f, if (i == 0) 1f else 0.6f)
            }
            if (n == 0) none("Tudo em dia") else {
                val low = h > 200f && !beside
                number("${(n * grow(0f, 0.6f)).roundToInt().coerceAtLeast(1)}", P, if (low) h - P - 70f else TOP, big())
                text(if (n == 1) "clipe" else "clipes", P, (if (low) h - P - 70f else TOP) + big() * 1.2f, 13.5f, Ink.Secondary)
                if (beside && h > 130f) text(p.waiting[0].clip.title, P, h - P - 34f, 12.5f, Ink.Tertiary, width = x + wide * 0.02f - P - 6f, lines = 2)
            }
        }),

    Star("Vídeo campeão", "O vídeo com mais views no mês", Icons.Star, 60f, "metrics", 4 to 2,
        { p -> p.top.firstOrNull().let { Brief(compact(it?.views ?: 0.0), it?.title ?: "views no campeão") } }, { p -> listOf(p.cover(p.top.firstOrNull()?.clipId)) }, { it.top.isNotEmpty() }, { p ->
            val v = p.top.firstOrNull()
            glow(w * 0.86f, h * 0.2f, h * 0.7f, accent.color, 0.20f + 0.05f * wave(4f))
            head(if (w > 220f) "Campeão do mês" else "Campeão", p, stamp = false)
            if (v == null) none("Nenhum vídeo ainda") else {
                val cover = p.cover(v.clipId)
                val tall = h - 2 * P
                val wide = if (w > 220f) tall.coerceAtMost(260f) * 9 / 16 else 0f
                if (wide > 0f) { if (cover != null) picture(cover, w - P - wide, P, wide, wide * 16 / 9, 13f, grow(0f, 0.5f)) else icon(Icons.Trophy, w - P - wide * 0.9f, P + tall * 0.18f, minOf(wide * 0.9f, tall * 0.62f), accent.light, 0.9f * grow(0f, 0.6f)) }
                val room = w - 2 * P - if (wide > 0f) wide + 12f else 0f
                val y = number(compact(v.views * grow(0f, 0.8f)), P, TOP, big()) + TOP
                text(v.title ?: "Vídeo sem título", P, y + 3f, 13.5f, Ink.Secondary, width = room, lines = ((h - y - P - 24f) / 18f).toInt().coerceIn(1, 3))
                badges(listOf(v.platform), P, h - P - 17f)
                if (room > 120f) text(listOfNotNull(platformName(v.platform), v.postedAt.toInstant()?.let { "há ${span(Duration.between(it, Instant.now()))}" }).joinToString(" · "), P + 31f, h - P - 15f, 12f, Ink.Tertiary, width = room - 31f)
            }
        }),

    Top("Top vídeos", "Os que mais renderam, em ordem", Icons.Medal, 35f, "metrics", 4 to 3,
        { p -> Brief(compact(p.top.take(5).sumOf { it.views }), "views no top 5") }, worth = { it.top.size > 2 }, draw = { p ->
            head(if (w > 220f) "Top vídeos do mês" else "Top vídeos", p)
            val n = ((h - TOP - P + 6f) / 38f).toInt().coerceIn(1, 8).coerceAtMost(p.top.size)
            val step = if (n == 0) 0f else ((h - TOP - P + 6f) / n).coerceAtMost(52f)
            val high = p.top.firstOrNull()?.views ?: 1.0
            p.top.take(n).forEachIndexed { i, v ->
                val y = TOP + step * i
                val a = grow(0.05f + i * 0.07f, 0.5f)
                val x = P + (1 - a) * 14f
                text("${i + 1}", x + 7f, y + 3f, 15f, if (i == 0) accent.light else Ink.Tertiary, Bold, align = TextAlign.Center, alpha = a)
                val s = compact(v.views)
                text(s, w - P, y, 13.5f, weight = Bold, align = TextAlign.End, alpha = a)
                text(v.title ?: platformName(v.platform), x + 24f, y, 13.5f, Ink.Secondary, width = w - P - x - 32f - width(s, 13.5f, Bold), alpha = a)
                box(x + 24f, y + 21f, (w - P - x - 24f), 4f, 2f, Color.White.copy(alpha = 0.08f), a)
                box(x + 24f, y + 21f, (w - P - x - 24f) * (v.views / high).toFloat() * a, 4f, 2f, channelAccent(v.platform).color, a)
            }
            if (n == 0) none("Nenhum vídeo ainda")
        }),

    Place("Posição na Viewx", "Sua colocação e o que falta para a próxima meta", Icons.Trophy, 85f, "ranking", 4 to 2,
        { p -> p.outlook.let { Brief(it?.position?.let { n -> "$n º".replace(" ", "") } ?: "—", it?.name?.substringAfter(" - ") ?: "Viewx") } }, { p -> listOf(p.campaign(p.outlook?.campaignId)?.image) }, { it.outlook != null }, { p ->
            val o = p.outlook
            val c = p.campaign(o?.campaignId)
            val side = if (w > 220f) minOf(h - 2 * P, 92f, w * 0.28f) else 0f
            if (side > 40f) picture(c?.image, w - P - side, P, side, side, 18f, grow(0f, 0.5f))
            head("Viewx", p, stamp = false)
            if (o == null) none("Sem campanha ainda") else {
                val room = w - 2 * P - if (side > 40f) side + 12f else 0f
                val y = TOP + number("${o.position}º", P, TOP, big())
                if (h > 130f) text(o.name.substringAfter(" - ", o.name), P, y + 2f, 13f, Ink.Secondary, width = if (h > 176f) w - 2 * P else room, lines = if (h > 150f && w > 150f) 2 else 1)
                val g = o.nextGoal
                val part = if (g != null && g.views > 0) (o.views / (g.views + o.views).coerceAtLeast(g.views)).toFloat() else 1f
                box(P, h - P - 28f, w - 2 * P, 7f, 3.5f, Color.White.copy(alpha = 0.10f))
                box(P, h - P - 28f, (w - 2 * P) * part.coerceIn(0.03f, 1f) * grow(0.1f, 0.8f), 7f, 3.5f, Brush.horizontalGradient(listOf(accent.deep, accent.light), P * u, (w - P) * u))
                val end = "${o.daysLeft} ${if (o.daysLeft == 1) "dia" else "dias"}"
                text(end, w - P, h - P - 14f, 12f, Ink.Tertiary, align = TextAlign.End)
                text(if (g == null) "No topo" else if (w > 220f) "${g.position}º com ${compact(g.perDay)} por dia" else "Meta: ${g.position}º", P, h - P - 14f, 12f, Ink.Secondary, width = w - 2 * P - width(end, 12f) - 8f)
            }
        }),

    Rivals("Ranking da Viewx", "Quem está logo acima e logo abaixo de você", Icons.People, 110f, "ranking", 4 to 3,
        { p -> board(p).let { b -> val me = b?.me; val above = b?.rows?.filter { it.position < (me?.position ?: 0) }?.maxByOrNull { it.position }; Brief(above?.let { compact(it.totalViews - me!!.totalViews) } ?: "—", above?.let { "para passar ${it.username}" } ?: "Viewx") } }, { p -> board(p)?.rows.orEmpty().map { it.avatar } }, { board(it) != null }, { p ->
            head(p.outlook?.name?.substringAfter(" - ") ?: "Ranking", p)
            val b = board(p)
            if (b == null) none("Sem ranking ainda") else {
                val me = b.me!!
                val n = ((h - TOP - P + 8f) / 36f).toInt().coerceIn(1, 7)
                val near = (b.rows.filter { it.position != me.position } + me).sortedBy { it.position }
                val at = near.indexOfFirst { it.position == me.position }
                val from = (at - n / 2).coerceIn(0, (near.size - n).coerceAtLeast(0))
                val step = ((h - TOP - P + 8f) / n.coerceAtMost(near.size)).coerceAtMost(46f)
                near.drop(from).take(n).forEachIndexed { i, r ->
                    val y = TOP + step * i
                    val mine = r.position == me.position
                    val a = grow(0.05f + i * 0.07f, 0.5f)
                    if (mine) box(P - 7f, y - 5f, w - 2 * P + 14f, 34f, 12f, accent.color, 0.20f * a)
                    val place = "${r.position}º"
                    text(place, P + 2f, y + 3f, 13.5f, if (mine) accent.light else Ink.Tertiary, Bold, alpha = a)
                    val x = P + 38f
                    val face = if (w > 220f) 33f else 0f
                    if (face > 0f) picture(r.avatar, x, y, 24f, 24f, 12f, a)
                    val v = compact(r.totalViews)
                    text(v, w - P, y + 3f, 13.5f, weight = Bold, align = TextAlign.End, alpha = a)
                    text(if (mine) "Você" else r.username, x + face, y + 3f, 13.5f, if (mine) Ink.Primary else Ink.Secondary, width = w - P - x - face - 8f - width(v, 13.5f, Bold), alpha = a)
                }
            }
        }),

    Money("Dinheiro da Viewx", "Saldo, o que está a caminho e a previsão", Icons.Wallet, 150f, "ranking", 2 to 2,
        { p -> Brief(brl(p.balance?.available ?: 0.0), "disponível na Viewx") }, worth = { it.balance != null }, draw = { p ->
            val b = p.balance
            head(if (w > 220f) "Saldo na Viewx" else "Saldo", p)
            if (b == null) none("Conecte a Viewx") else {
                val s = brl(b.available * grow(0f, 0.8f))
                number(s, P, TOP, fit(brl(b.available), big(), w - 2 * P))
                val facts = listOf("A caminho" to brl(b.incoming), "Previsto em 30 dias" to brl(p.viewx?.forecast?.revenue?.base ?: 0.0), "Já recebido" to brl(b.paid))
                val room = h - TOP - big() * 1.2f - P - 8f
                if (w > 250f && room < 74f) facts.take(3).forEachIndexed { i, (k, v) -> val x = P + (w - 2 * P) / 3 * i; text(v, x, h - P - 34f, 16f, weight = Bold, width = (w - 2 * P) / 3 - 8f, alpha = grow(0.1f * i)); text(k.removeSuffix(" em 30 dias"), x, h - P - 13f, 12f, Ink.Tertiary, width = (w - 2 * P) / 3 - 8f) }
                else facts.take((room / 21f).toInt().coerceIn(0, 3)).let { rows -> rows.forEachIndexed { i, (k, v) ->
                    val y = h - P - 21f * (rows.size - i) + 4f
                    text(v, w - P, y, 13f, weight = Bold, align = TextAlign.End, alpha = grow(0.1f * i))
                    text(if (w < 220f) k.substringBefore(" em") else k, P, y, 12.5f, Ink.Secondary, width = w - 2 * P - width(v, 13f, Bold) - 6f)
                } }
            }
        }),

    Goals("Metas", "O quanto falta para cada meta", Icons.Target, 20f, "ranking", 4 to 2,
        { p -> p.goals.firstOrNull().let { Brief(it?.let { g -> "${(g.progress * 100).roundToInt()}%" } ?: "—", it?.label ?: "sem meta") } }, worth = { it.goals.isNotEmpty() }, draw = { p ->
            head("Metas", p)
            val room = w - 2 * P
            val shown = p.goals.take((room / 88f).toInt().coerceIn(1, 4))
            if (shown.isEmpty()) none("Crie uma meta na aba Viewx")
            val step = room / shown.size.coerceAtLeast(1)
            shown.forEachIndexed { i, g ->
                val x = P + step * i + step / 2
                val low = if (h > 124f) 38f else 0f
                val r = minOf((h - TOP - P - low) / 2, step / 2 - 6f)
                val y = TOP + r + ((h - TOP - P - low) - 2 * r).coerceAtLeast(0f) / 2
                val tint = if (g.onTrack) Accent(158f) else Accent(accent.hue + i * 26f)
                val part = g.progress.toFloat().coerceIn(0f, 1f) * grow(i * 0.12f, 0.8f)
                ring(x, y, r - 5f, minOf(10f, r * 0.24f), part, Brush.linearGradient(listOf(tint.light, tint.deep)))
                val s = "${(part * 100).roundToInt()}%"
                text(s, x, y - r * 0.27f, r * 0.45f, weight = Bold, align = TextAlign.Center)
                if (low > 0f) text(g.label, x, y + r + 6f, 12f, Ink.Secondary, width = step - 8f, lines = 2, align = TextAlign.Center)
            }
        }),

    Advice("Campanha para entrar", "A campanha que mais paga no seu ritmo", Icons.Coins, 130f, "ranking", 4 to 2,
        { p -> p.advice.let { Brief(it?.let { a -> brl(a.expected) } ?: "—", it?.shortName ?: "nenhuma campanha nova") } }, { p -> listOf(p.campaign(p.advice?.campaignId)?.image) }, { it.advice != null }, { p ->
            val a = p.advice
            val side = if (w > 220f) minOf(h - 2 * P, 92f, w * 0.28f) else 0f
            if (side > 40f && a != null) picture(p.campaign(a.campaignId)?.image, w - P - side, P, side, side, 18f, grow(0f, 0.5f))
            head(if (w > 220f) "Vale entrar" else "Entrar", p, stamp = false)
            if (a == null) none("Nada melhor agora") else {
                val y = TOP + number(brl(a.expected * grow(0f, 0.8f)), P, TOP, fit(brl(a.expected), big(), w - 2 * P - side))
                text(a.shortName, P, y + 2f, 13.5f, Ink.Secondary, width = w - 2 * P - if (side > 40f && h < 190f) side + 10f else 0f, lines = ((h - y - P - 20f) / 18f).toInt().coerceIn(1, 3))
                text(if (w > 220f) "${brl(a.perThousand)} por mil views · ${a.daysLeft} dias" else "${a.daysLeft} dias", P, h - P - 14f, 12f, Ink.Tertiary, width = w - 2 * P)
            }
        }),

    Heat("Mapa de calor", "Cada dia do mês, mais claro quanto mais views", Icons.Overview, 300f, "metrics", 2 to 2,
        { p -> p.days.maxByOrNull { it.views }.let { Brief(compact(it?.views ?: 0.0), "no melhor dia") } }, worth = { it.days.size > 13 }, draw = { p ->
            head(if (w > 220f) "Um mês de views" else "O mês", p)
            val days = p.days.mapNotNull { d -> runCatching { LocalDate.parse(d.date) }.getOrNull()?.let { it to d.views } }
            if (days.isEmpty()) none("Sem dias ainda") else {
                val across = w > h * 1.25f
                val first = days.first().first.let { it.minusDays((it.dayOfWeek.value % 7).toLong()) }
                val weeks = (Duration.between(first.atStartOfDay(), days.last().first.atStartOfDay()).toDays() / 7 + 1).toInt()
                val cols = if (across) weeks else 7
                val rows = if (across) 7 else weeks
                val top = TOP
                val cw = ((w - 2 * P) / cols).coerceAtMost(if (across) 60f else 99f)
                val ch = (h - top - P) / rows
                val high = days.maxOf { it.second }.coerceAtLeast(1.0)
                days.forEach { (d, v) ->
                    val n = Duration.between(first.atStartOfDay(), d.atStartOfDay()).toDays().toInt()
                    val (c, r) = if (across) n / 7 to n % 7 else n % 7 to n / 7
                    val a = grow(0.02f * (c + r), 0.5f)
                    box(P + cw * c + 1.5f, top + ch * r + 1.5f, cw - 3f, ch - 3f, 5f, accent.color, (0.12f + 0.88f * (v / high).toFloat()) * a)
                }
                val x = P + cw * cols + 18f
                if (w - x > 80f) {
                    val best = days.maxBy { it.second }
                    text("Melhor dia", x, top, 12.5f, Ink.Tertiary); number(compact(best.second), x, top + 16f, 26f)
                    text(best.first.format(DateTimeFormatter.ofPattern("EEE, d 'de' MMM", Pt)), x, top + 50f, 12.5f, Ink.Secondary, width = w - P - x)
                }
            }
        }),

    Lumi("Lumi", "Uma análise curta dos seus números, sempre nova", Icons.Wand, 72f, "talk", 4 to 2,
        { p -> tip(p).let { Brief(it?.title ?: "Lumi", it?.text ?: "Sem novidades") } }, draw = { p ->
            val n = tip(p, turn)
            val mood = when (n?.good) { true -> Mood.Happy; false -> Mood.Thinking; null -> Mood.Idle }
            val wide = w > 220f && h < 230f
            val side = if (wide) minOf(h - 14f, w * 0.34f, 150f) else minOf(w * 0.52f, h * if (h > 200f) 0.42f else 0.5f)
            glow(if (wide) 8f + side / 2 else w / 2, if (wide) h / 2 else side * 0.6f, side * 0.95f, accent.color, 0.20f)
            lumi(if (wide) 8f else (w - side) / 2, if (wide) (h - side) / 2 else 6f, side, mood)
            if (wide) {
                val x = side + 18f
                val size = if (h > 180f) 18f else 15f
                val lines = ((h - 2 * P - 26f) / (size * 1.28f)).toInt().coerceIn(1, 6)
                val block = 24f + minOf(lines, (width(n?.text ?: "", size) / (w - x - P)).toInt() + 1) * size * 1.28f
                val y = ((h - block) / 2).coerceAtLeast(P)
                text(n?.title ?: "Lumi", x, y, 14f, accent.light, Bold, width = w - x - P, alpha = grow(0f, 0.4f))
                text(n?.text ?: "Ainda estou juntando os números.", x, y + 24f, size, width = w - x - P, lines = lines, alpha = grow(0.15f, 0.5f))
            } else {
                val roomy = w > 220f
                val size = if (roomy) 18f else 12.5f
                val lines = ((h - side - 26f - (if (roomy) 14f else 8f)) / (size * 1.28f)).toInt().coerceIn(1, 7)
                val used = 26f + minOf(lines, (width(n?.text ?: "", size) / (w - 22f)).toInt() + 1) * size * 1.28f
                val y = side + (h - side - used).coerceAtLeast(16f) / 2
                text(n?.title ?: "Lumi", w / 2, y, if (roomy) 15f else 13.5f, accent.light, Bold, width = w - 2 * P, align = TextAlign.Center)
                text(n?.text ?: "Ainda estou juntando os números.", w / 2, y + if (roomy) 24f else 18f, size, width = w - if (roomy) 40f else 22f, lines = lines, align = TextAlign.Center)
            }
        }),

    Work("Produção", "O que está sendo processado, ajustado ou travado", Icons.Cpu, 265f, "home", 4 to 2,
        { p -> p.jobs.firstOrNull().let { Brief(if (it != null) "${(it.progress.asFraction() * 100).roundToInt()}%" else "${p.approved}", it?.project?.name ?: "aprovados esperando horário") } }, worth = { it.jobs.isNotEmpty() || it.failed > 0 || it.drafts > 0 }, draw = { p ->
            head("Produção", p)
            val j = p.jobs.firstOrNull()
            val cells = listOf(Triple("Ajustando", p.fixing, Accent(265f)), Triple("Aprovados", p.approved, Accent(158f)), Triple("No TikTok", p.drafts, Accent(72f)), Triple("Falhas", p.failed, Accent(22f)))
            var top = TOP
            if (j != null && (h > 190f || w <= 220f)) {
                val r = if (h > 150f) 24f else 20f
                ring(P + r, top + r, r - 3f, 5.5f, j.progress.asFraction() * grow(0f, 0.8f), Brush.linearGradient(listOf(accent.light, accent.deep)))
                text("${(j.progress.asFraction() * 100).roundToInt()}%", P + r, top + r - 7f, 11.5f, weight = Bold, align = TextAlign.Center)
                text(j.project.name, P + 2 * r + 10f, top + r - 17f, 14f, weight = Bold, width = w - 2 * P - 2 * r - 10f)
                text(stageName(j.stage), P + 2 * r + 10f, top + r + 1f, 12.5f, Ink.Secondary, width = w - 2 * P - 2 * r - 10f)
                top += 2 * r + 14f
            }
            val cols = if (w > 250f) 4 else 2
            val rows = if (h - top - P > 84f || cols == 4) 4 / cols else 1
            val cw = (w - 2 * P + 8f) / cols
            val ch = ((h - top - P + 8f) / rows).coerceAtMost(92f)
            if (ch > 34f) cells.take(cols * rows).forEachIndexed { i, (k, v, a) ->
                val x = P + cw * (i % cols); val y = top + ch * (i / cols)
                box(x, y, cw - 8f, ch - 8f, 13f, if (v > 0) a.color.copy(alpha = 0.18f) else Color.White.copy(alpha = 0.06f), grow(i * 0.08f, 0.5f))
                val s = if (ch > 62f) 24f else 17f
                val both = s * 1.2f + if (ch > 52f) 16f else 0f
                text("$v", x + (cw - 8f) / 2, y + (ch - 8f - both) / 2, s, if (v > 0) a.light else Ink.Tertiary, Bold, align = TextAlign.Center)
                if (ch > 52f) text(k, x + (cw - 8f) / 2, y + (ch - 8f - both) / 2 + s * 1.2f, 11.5f, Ink.Secondary, width = cw - 14f, align = TextAlign.Center)
            }
        }),

    Out("Últimos no ar", "O que acabou de sair e em qual rede", Icons.Send, 340f, "calendar", 4 to 3,
        { p -> p.out.firstOrNull().let { Brief(it?.instant?.let { at -> "há ${span(Duration.between(at, Instant.now()))}" } ?: "—", it?.displayTitle ?: "nenhum post no ar") } }, { p -> p.out.take(6).map { p.cover(it.clipId) } }, { it.out.isNotEmpty() }, { p ->
            head("Últimos no ar", p)
            val n = ((h - TOP - P + 8f) / 46f).toInt().coerceIn(1, 6)
            p.out.take(n).forEachIndexed { i, post -> row(p.cover(post.clipId), post.displayTitle, "${platformName(post.platform)} · há ${span(Duration.between(post.instant ?: Instant.now(), Instant.now()))}", listOf(post.platform), TOP + 46f * i, i) }
            if (p.out.isEmpty()) none("Nenhum post no ar")
        }),

    Summary("Resumo", "Quatro números de uma vez", Icons.Overview, 285f, "home", 4 to 2,
        { p -> Brief(compact(p.sum(7)), "views na semana", p.weekly) }, worth = { false }, draw = { p ->
            val cells = (w < 220f || h < 96f).let { small ->
                val next = p.next()?.at
                listOf(
                    Views to Brief(compact(p.sum(7)), if (small) "semana" else "views na semana"),
                    Next to Brief(next?.let { if (small && it.soon().startsWith("hoje")) it.hour() else it.soon() } ?: "Nada", if (small) "próximo" else "próximo post"),
                    Review to Brief("${p.waiting.size}", if (small) "revisar" else "para revisar"),
                    if (p.outlook != null) Place to Brief("${p.outlook!!.position}º", if (small) "Viewx" else "na Viewx") else Day to Brief("${p.on(LocalDate.now()).size}", if (small) "hoje" else "posts hoje"),
                )
            }
            val cols = if (w > h * 2.6f) 4 else 2
            val rows = 4 / cols
            val cw = (w - 20f + 8f) / cols; val ch = (h - 20f + 8f) / rows
            cells.forEachIndexed { i, (f, b) ->
                val x = 10f + cw * (i % cols); val y = 10f + ch * (i / cols)
                val a = Accent(f.hue)
                box(x, y, cw - 8f, ch - 8f, 16f, Brush.linearGradient(listOf(a.color.copy(alpha = 0.26f), a.deep.copy(alpha = 0.12f)), androidx.compose.ui.geometry.Offset(x * u, y * u), androidx.compose.ui.geometry.Offset((x + cw) * u, (y + ch) * u)), grow(i * 0.08f, 0.5f))
                val room = cw - 8f - 24f
                val s = fit(b.value, if (ch > 88f) 27f else 21f, room)
                val high = s * 1.2f + 17f
                val iconRoom = if (ch - 8f > high + 40f) 28f else 0f
                val top = y + (ch - 8f - high - iconRoom) / 2
                if (iconRoom > 0f) icon(f.icon, x + 12f, top, 18f, a.light)
                else if (room > 100f) icon(f.icon, x + cw - 8f - 28f, y + 11f, 15f, a.light, 0.85f)
                text(b.value, x + 12f, top + iconRoom, s, weight = Bold)
                text(b.label, x + 12f, top + iconRoom + s * 1.2f + 1f, 12f, Ink.Secondary, width = room)
            }
        }),

    Keys("Atalhos", "Novo projeto, revisar, agenda e Lumi a um toque", Icons.Tools, 285f, "home", 4 to 1,
        { Brief("ClipForge", "atalhos") }, worth = { false }, draw = { p ->
            val (cols, rows) = keyGrid(w, h)
            val cw = w / cols; val ch = h / rows
            Keys4.forEachIndexed { i, k ->
                val x = cw * (i % cols) + cw / 2; val y = ch * (i / cols)
                val word = ch > 74f && cw > 58f
                val s = minOf(cw - 14f, ch - (if (word) 34f else 18f), 54f)
                val top = y + (ch - s - if (word) 19f else 0f) / 2
                val a = Accent(k.hue)
                if (k.route == "talk") { box(x - s / 2, top, s, s, s * 0.32f, a.color, 0.22f); lumi(x - s * 0.46f, top + s * 0.02f, s * 0.92f, Mood.Happy) }
                else {
                    box(x - s / 2, top, s, s, s * 0.32f, Brush.verticalGradient(listOf(a.color, a.deep), top * u, (top + s) * u))
                    icon(k.icon, x - s * 0.24f, top + s * 0.26f, s * 0.48f, Color.White)
                    if (k.route == "review" && p.waiting.isNotEmpty()) { dot(x + s / 2 - 3f, top + 3f, 9f, Color(0xFFFF5C57)); text("${p.waiting.size.coerceAtMost(99)}", x + s / 2 - 3f, top - 3.5f, 10.5f, Color.White, Bold, align = TextAlign.Center) }
                }
                if (word) text(k.word, x, top + s + 5f, 12f, Ink.Secondary, align = TextAlign.Center)
            }
        });

    val accent get() = Accent(hue)

    companion object {
        fun of(name: String?) = entries.find { it.name == name }
    }
}

class Key(val word: String, val icon: ImageVector, val hue: Float, val route: String)
val Keys4 = listOf(Key("Novo", Icons.Plus, 285f, "new"), Key("Revisar", Icons.Review, 330f, "review"), Key("Agenda", Icons.Calendar, 225f, "calendar"), Key("Lumi", Icons.Wand, 72f, "talk"))
fun keyGrid(w: Float, h: Float) = if (w > h * 1.5f) 4 to 1 else if (h > w * 1.5f) 1 to 4 else 2 to 2

/** The one of Lumi's remarks for now, another every quarter of an hour, or the one [turn] places further. */
internal fun tip(p: Pulse, turn: Int = 0): Insight? = p.insights().let { if (it.isEmpty()) null else it[(Math.floorMod(System.currentTimeMillis() / 900_000 + turn, it.size.toLong())).toInt()] }
internal fun board(p: Pulse): VxBoard? = p.viewx?.data?.boards?.let { b -> (b[p.outlook?.campaignId] ?: b.values.firstOrNull { it.me != null })?.takeIf { it.me != null } }
internal fun dayWord(date: String?): String {
    val d = date?.let { runCatching { LocalDate.parse(it) }.getOrNull() } ?: return "hoje"
    return when (d) { LocalDate.now() -> "hoje"; LocalDate.now().minusDays(1) -> "ontem"; else -> "em ${d.format(DateTimeFormatter.ofPattern("d/M"))}" }
}

// --- Pieces ------------------------------------------------------------------------

private fun Pen.big() = when { h > 200f && w > 220f -> 46f; h < 130f -> 30f; else -> 36f }
private fun Pen.number(s: String, x: Float, y: Float, size: Float, color: Color = Ink.Primary) = text(s, x, y, fit(s, size, w - x - P), color, FontWeight.Bold)

/** The card's name, with its sign, and when it was read. */
private fun Pen.head(name: String, p: Pulse, stamp: Boolean = true) {
    val f = 22f
    box(P, 14f, f, f, 7.5f, Brush.verticalGradient(listOf(accent.color, accent.deep), 14f * u, (14f + f) * u))
    icon(sign, P + 4.5f, 18.5f, 13f, Color.White)
    val at = if (stamp && !resting && w > 240f && !p.empty) Instant.ofEpochMilli(p.at).hour() else ""
    if (at.isNotEmpty()) text(at, w - P, 18f, 11.5f, Ink.Tertiary, align = TextAlign.End)
    text(name, P + f + 8f, 17f, 13.5f, Ink.Secondary, width = w - 2 * P - f - 8f - if (at.isEmpty()) 0f else 44f)
}

private fun Pen.change(v: Double, x: Float, y: Float, than: String) {
    val tint = if (v >= 0) Ink.Good else Ink.Bad
    val s = percent(v)
    val wide = width(s, 12.5f, Bold) + 16f
    box(x, y, wide, 21f, 10.5f, tint, 0.16f * grow(0.3f, 0.4f))
    text(s, x + 8f, y + 3f, 12.5f, tint, Bold, alpha = grow(0.3f, 0.4f))
    text(than, x + wide + 7f, y + 3f, 12.5f, Ink.Tertiary, width = w - x - wide - 7f - P)
}

private fun Pen.none(say: String) { text(say, P, TOP + 4f, 16f, Ink.Secondary, width = w - 2 * P, lines = 2) }

/** The networks as small coloured letters, side by side. */
private fun Pen.badges(platforms: List<String>, x: Float, y: Float) {
    var at = x
    platforms.forEach { p ->
        if (at + 24f > w - 8f) return
        box(at, y, 24f, 17f, 6f, channelAccent(p).color, 0.24f)
        text(platformBadge(p), at + 12f, y + 2.2f, 10f, channelAccent(p).light, Bold, align = TextAlign.Center)
        at += 28f
    }
}

private fun Pen.row(cover: String?, title: String, under: String, platforms: List<String>, y: Float, i: Int) {
    val a = grow(0.05f + 0.08f * i, 0.5f)
    val x = P + (1 - a) * 16f
    picture(cover, x, y, 24f, 38f, 7f, a)
    val signs = if (w > 220f) platforms.size * 28f else 0f
    text(title, x + 34f, y + 2f, 13.5f, weight = FontWeight.Medium, width = w - P - x - 40f - signs, alpha = a)
    text(under, x + 34f, y + 20f, 12f, Ink.Tertiary, width = w - P - x - 40f - signs, alpha = a)
    if (signs > 0f) badges(platforms, w - P - signs + 4f, y + 10f)
}
private fun Pen.outings(p: Pulse, n: Int, y: Float) = p.outings().take(n).forEachIndexed { i, o -> row(p.cover(o.clipId), o.title, o.at.soon(), o.platforms, y + 46f * i, i) }

private fun Pen.names(days: List<LocalDate?>, y: Float) {
    val step = (w - 2 * P + 6) / days.size.coerceAtLeast(1)
    days.forEachIndexed { i, d -> text(d?.dayOfWeek?.getDisplayName(TextStyle.NARROW, Pt).orEmpty(), P - 3 + step * i + step / 2, y, 11f, if (i == days.lastIndex) Ink.Primary else Ink.Tertiary, align = TextAlign.Center) }
}

/** Behind every card: night, with the card's own light in a corner. */
fun Pen.ground(alpha: Float, corner: Float = 26f) {
    if (alpha <= 0f) return
    if (alpha < 1f) return glass(corner)
    box(0f, 0f, w, h, 0f, Color(0xFF101014), alpha)
    glow(w * 0.12f + 8f * wave(9f), -h * 0.05f, maxOf(w, h) * 0.75f, accent.deep, 0.34f * alpha)
    glow(w * 0.98f, h * 1.05f + 6f * wave(11f, 2f), maxOf(w, h) * 0.55f, accent.deep, 0.16f * alpha)
}

/** One line for a strip one cell tall. */
fun Pen.strip(face: Face, p: Pulse) {
    val b = face.brief(p)
    val f = minOf(h - 20f, 40f)
    val x = 14f
    if (face == Face.Lumi) lumi(x - 2f, (h - f - 6f) / 2, f + 6f, Mood.Idle)
    else { box(x, (h - f) / 2, f, f, f * 0.32f, Brush.verticalGradient(listOf(accent.color, accent.deep), 0f, h * u)); icon(face.icon, x + f * 0.24f, h / 2 - f * 0.26f, f * 0.52f, Color.White) }
    val left = x + f + 11f
    val side = b.change?.let { width(percent(it), 13f, Bold) + 10f } ?: 0f
    val room = w - left - 12f - if (w > 200f) side else 0f
    text(b.value, left, h / 2 - 20f, fit(b.value, 18f, room), weight = Bold, width = room)
    text(b.label, left, h / 2 + 2f, 12f, Ink.Secondary, width = room)
    if (w > 200f) b.change?.let { text(percent(it), w - 14f, h / 2 - 8f, 13f, if (it >= 0) Ink.Good else Ink.Bad, Bold, align = TextAlign.End) }
}

/** The whole card, for the room there is. */
fun Pen.card(face: Face, p: Pulse) { if (h < 96f && face != Face.Keys && (face != Face.Summary || w < 220f)) strip(face, p) else face.draw(this, p) }

/** Frost: a few hundred grains, drawn once and repeated. */
private val Frost: ShaderBrush by lazy {
    val side = 96
    val dice = kotlin.random.Random(7)
    val grains = IntArray(side * side) { val a = dice.nextInt(0, 20); if (dice.nextInt(3) == 0) (a shl 24) or 0xFFFFFF else (a / 2) shl 24 }
    ShaderBrush(ImageShader(android.graphics.Bitmap.createBitmap(grains, side, side, android.graphics.Bitmap.Config.ARGB_8888).asImageBitmap(), TileMode.Repeated, TileMode.Repeated))
}

/**
 * Frosted glass. A widget cannot blur what is behind it (no launcher offers that), so the frost is painted: a milky
 * body that still lets the wallpaper's colours through, the accent caught inside, light falling across it, and the
 * bright edge real glass has.
 */
private fun Pen.glass(corner: Float) {
    fun light(vararg stops: Pair<Float, Float>) = stops.map { (at, a) -> at to Color.White.copy(alpha = a) }.toTypedArray()
    box(0f, 0f, w, h, 0f, Brush.verticalGradient(listOf(Color(0xFF565766), Color(0xFF30313C), Color(0xFF22232C))), 0.80f)
    glow(w * 0.10f + 8f * wave(9f), -h * 0.05f, maxOf(w, h) * 0.8f, accent.color, 0.26f)
    glow(w * 0.98f, h * 1.05f + 6f * wave(11f, 2f), maxOf(w, h) * 0.6f, accent.deep, 0.34f)
    // Light from the top left, cut off along a slant.
    box(0f, 0f, w, h, 0f, Brush.linearGradient(*light(0f to 0.20f, 0.34f to 0.07f, 0.345f to 0.015f, 1f to 0.05f), start = Offset.Zero, end = Offset(w * u, h * u)))
    box(0f, 0f, w, h, 0f, Frost)
    val edge = 1.2f * u
    on.drawRoundRect(
        Brush.verticalGradient(*light(0f to 0.62f, 0.22f to 0.20f, 0.7f to 0.10f, 1f to 0.30f)), Offset(edge / 2, edge / 2), Size(w * u - edge, h * u - edge),
        CornerRadius((corner * u - edge / 2).coerceAtLeast(0f)), style = Stroke(edge),
    )
}
