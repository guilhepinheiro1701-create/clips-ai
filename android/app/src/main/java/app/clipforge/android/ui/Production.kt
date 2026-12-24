/** What ClipForge made: videos, clips, scores and how good the AI's picks turned out. A side of Métricas. */
package app.clipforge.android.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.clipforge.android.data.*
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import java.time.LocalDate
import java.time.YearMonth

object ProductionMemory { var last: JsonObject? = null }

@Composable
fun Production() {
    val app = LocalApp.current
    val api = LocalApi.current
    var data by remember { mutableStateOf(ProductionMemory.last) }
    var problem by remember { mutableStateOf<String?>(null) }
    suspend fun load() { app.attempt({ problem = it }) { data = api.read("analytics").also { ProductionMemory.last = it }; problem = null } }
    LaunchedEffect(Unit) { load() }
    val d = data ?: return Loading(problem) { app.act { load() } }
    ProductionPanels(d)
}

private fun JsonObject?.n(key: String) = num(key) ?: 0.0
private fun month(period: String?) = runCatching { YearMonth.parse(period).atDay(15).format(ptBr("MMM yy")) }.getOrDefault(period.orEmpty())
private fun percent(v: Double?) = if (v == null) "–" else "${Math.round(v * 100)}%"
private fun seconds(v: Double?) = if (v == null) "–" else "${"%.1f".format(java.util.Locale.forLanguageTag("pt-BR"), v)} s"

@Composable
internal fun ProductionPanels(d: JsonObject) {
    if (d.flag("hasData") == false) { Empty(Icons.Chart, "Nada para medir ainda", "Processe o primeiro vídeo e esta página se enche de números de verdade."); return }
    val nav = LocalNav.current
    val all = d.obj("summary")
    val now = d.obj("monthly")
    Board {
        Panel("Desde o começo") {
            Pair2(
                { Stat("Vídeos processados", whole(all.n("projects")), it, "${whole(all.n("sourceMinutes"))} min de origem") },
                { Stat("Clipes feitos", whole(all.n("clips")), it, "${whole(all.n("clipMinutes"))} min de clipes") },
            )
            Pair2(
                { Stat("Renderizados", whole(all.n("rendered")), it, count(all.n("exports").toInt(), "exportado")) },
                { Stat("Nota média", all.num("averageScore")?.let(::whole) ?: "–", it, all.num("bestScore")?.let { b -> "Melhor nota ${whole(b)}" } ?: "Nenhum clipe com nota") },
            )
        }
        Panel("Este mês") {
            Pair2({ Stat("Vídeos", whole(now.n("videosProcessed")), it) }, { Stat("Clipes", whole(now.n("clipsGenerated")), it) })
            Pair2({ Stat("Exportados", whole(now.n("clipsExported")), it) }, { Stat("Tempo de render", clock(now.n("renderSeconds")), it) })
            Stat("Espaço usado", megabytes(now.n("storageBytes").toLong()))
        }
        d.list("durationBuckets").takeIf { l -> l.any { it.n("count") > 0 } }?.let { l -> Panel("Duração dos clipes") { Columns(l.map { it.str("label").orEmpty() to it.n("count") }, "Clipes por duração") } }
        val history = d.list("history")
        if (history.size > 1) {
            Panel("Vídeos por mês") { Columns(history.map { month(it.str("period")) to it.n("videosProcessed") }, "Vídeos por mês") }
            Panel("Clipes por mês") { Columns(history.map { month(it.str("period")) to it.n("clipsGenerated") }, "Clipes por mês") }
        }
        d.obj("activity")?.let { YearGrid(it) }
        d.obj("quality")?.let { Quality(it) }
        val top = d.list("topClips")
        if (top.isNotEmpty()) Panel("Melhores notas") {
            top.forEach { c ->
                val score = c.obj("score").n("total")
                Row(Modifier.fillMaxWidth().pressable(label = "Abrir ${c.str("title")}", sink = 0.98f) { nav.navigate("clip/${c.str("id")}") }, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                    Poster(c.str("thumbnailKey"), Modifier.width(42.dp).aspectRatio(9f / 14f), Shapes.Small)
                    Column(Modifier.weight(1f)) {
                        Text(c.str("title").orEmpty().ifBlank { "Clipe sem título" }, style = Type.Subhead, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        Text("${c.obj("project").str("name").orEmpty()} · ${clock(c.n("end") - c.n("start"))}", style = Type.Caption, color = Ink.Tertiary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    Ring((score / 100).toFloat(), 42.dp, 4.dp) { Text(whole(score), style = Type.Footnote) }
                }
            }
        }
    }
}

@Composable
private fun Pair2(a: @Composable (Modifier) -> Unit, b: @Composable (Modifier) -> Unit) = Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) { a(Modifier.weight(1f)); b(Modifier.weight(1f)) }

/** One bar per name, its figure on top. */
@Composable
internal fun Columns(list: List<Pair<String, Double>>, description: String) {
    val top = list.maxOf { it.second }.coerceAtLeast(1.0)
    val color = LocalAccent.current.color
    Row(
        Modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = "$description: " + list.joinToString { "${it.first} ${whole(it.second)}" } },
        Arrangement.spacedBy(8.dp), Alignment.Bottom,
    ) {
        list.forEachIndexed { n, (name, value) ->
            val high = grown(n)
            Column(Modifier.weight(1f), Arrangement.spacedBy(5.dp), Alignment.CenterHorizontally) {
                Text(whole(value), style = Type.Caption, color = Ink.Secondary, maxLines = 1)
                Canvas(Modifier.fillMaxWidth().widthIn(max = 44.dp).height(110.dp)) {
                    val h = (value / top * size.height * high).toFloat().coerceAtLeast(2.dp.toPx())
                    drawRoundRect(color.copy(alpha = if (value == top) 1f else 0.6f), Offset(0f, size.height - h), Size(size.width, h), CornerRadius(7.dp.toPx()))
                }
                Text(name, style = Type.Caption, color = Ink.Tertiary, maxLines = 1, softWrap = false, textAlign = TextAlign.Center)
            }
        }
    }
}

/** Clips made each day of the year: a column a week, Sunday on top. */
@Composable
private fun YearGrid(a: JsonObject) {
    val year = a.n("year").toInt()
    val levels = remember(a) { a.list("days").associate { it.str("date") to it.n("level").toInt().coerceIn(0, 4) } }
    val total = a.list("days").sumOf { it.n("count") }.toInt()
    val color = LocalAccent.current.color
    val first = LocalDate.of(year, 1, 1)
    val lead = first.dayOfWeek.value % 7
    val weeks = (lead + first.lengthOfYear() + 6) / 7
    // The year is wider than a phone: start at today, the past is a swipe away.
    val scroll = rememberScrollState()
    LaunchedEffect(scroll.maxValue) { scroll.scrollTo((scroll.maxValue * (LocalDate.now().takeIf { it.year == year }?.dayOfYear ?: 366) / 366f).toInt()) }
    Panel("Atividade em $year", { Text(count(total, "clipe"), Modifier.padding(end = 12.dp), style = Type.Footnote, color = Ink.Secondary) }) {
        Box(Modifier.fillMaxWidth().horizontalScroll(scroll)) {
            Canvas(Modifier.size((weeks * 15).dp, 105.dp).clearAndSetSemantics { contentDescription = "${count(total, "clipe")} feitos em $year" }) {
                val step = 15.dp.toPx()
                val side = 12.dp.toPx()
                repeat(first.lengthOfYear()) { n ->
                    val cell = lead + n
                    val level = levels[first.plusDays(n.toLong()).toString()] ?: 0
                    drawRoundRect(if (level == 0) Color.White.copy(alpha = 0.06f) else color.copy(alpha = 0.25f * level), Offset(cell / 7 * step, cell % 7 * step), Size(side, side), CornerRadius(3.5.dp.toPx()))
                }
            }
        }
    }
}

private val Families = mapOf("video" to "Vídeos", "shorts" to "Shorts de lives", "long" to "Vídeos longos de lives")

/** How good the picks are, judged by what was done with them. */
@Composable
private fun Quality(q: JsonObject) {
    val all = q.obj("overall")
    if (all.n("kept") + all.n("rejected") + all.n("trimmed") == 0.0) {
        Panel("Acerto das sugestões") { Say("Renderize os clipes de que gostar e apague os outros. O acerto da IA aparece aqui.") }
        return
    }
    val rows = q.obj("byFamily").orEmpty().map { (Families[it.key] ?: it.key) to it.value.jsonObject } + q.list("byMonth").map { month(it.str("period")) to it }
    Panel("Acerto das sugestões") {
        Pair2({ Stat("Aproveitados", percent(all.num("hitRate")), it, "Renderizados, entre os julgados") }, { Stat("No top 5", percent(all.num("topHitRate")), it, "Dos 5 primeiros de cada projeto") })
        Pair2(
            { Stat("Ajuste nas pontas", seconds(all.num("edgeShiftSec")), it, "Quanto você move o corte") },
            { Stat("Julgados", whole(all.n("kept") + all.n("rejected")), it, "${count(all.n("rejected").toInt(), "apagado")}, ${count(all.n("trimmed").toInt(), "ajustado")}") },
        )
        rows.forEach { (name, n) ->
            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Measure(name, percent(n.num("hitRate")), n.num("hitRate") ?: 0.0)
                Text("Top 5: ${percent(n.num("topHitRate"))} · ajuste ${seconds(n.num("edgeShiftSec"))} · ${whole(n.n("kept") + n.n("rejected"))} julgados", style = Type.Caption, color = Ink.Tertiary)
            }
        }
    }
}
