/** The cards Lumi puts in a conversation, in the app's glass. The website has the same ones (components/lumi/cards.tsx). */
package app.clipforge.android.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.clipforge.android.data.LumiCard
import app.clipforge.android.data.LumiItem
import app.clipforge.android.data.lumiNumber
import app.clipforge.android.data.routeFor
import java.time.LocalDate

private val Known = setOf("figures", "line", "bars", "table", "list", "progress", "plan", "confirm", "claude", "gallery", "people", "share", "versus", "heat", "calendar", "texts", "verdict", "lesson",
    "columns", "lines", "funnel", "gauge", "change", "timeline", "steps", "script", "post", "choices", "matrix")

@Composable
fun LumiCardView(card: LumiCard, onSay: ((String) -> Unit)? = null, onTap: (action: String, item: Int?) -> Unit) {
    if (card.type !in Known) return
    val drawn = rememberDrawn()
    CompositionLocalProvider(LocalDrawn provides drawn) {
    Column(
        Modifier.fillMaxWidth().graphicsLayer { val p = drawn.value.part(0f, 0.45f); alpha = p; translationY = (1f - p) * 20.dp.toPx(); scaleX = 0.97f + 0.03f * p; scaleY = scaleX }.glass().padding(18.dp),
        Arrangement.spacedBy(12.dp),
    ) {
        card.title?.takeIf { it.isNotBlank() }?.let { Text(it, style = Type.Footnote, color = Ink.Secondary) }
        when (card.type) {
            "figures" -> card.items.chunked(2).forEachIndexed { n, pair ->
                Row(Modifier.rise(n).fillMaxWidth(), Arrangement.spacedBy(14.dp)) {
                    pair.forEach { i ->
                        Column(Modifier.weight(1f)) {
                            Text(i.words, style = Type.Title)
                            Text(i.label, style = Type.Footnote, color = Ink.Secondary)
                            i.note?.let { Text(it, style = Type.Caption, color = Ink.Tertiary) }
                        }
                    }
                    if (pair.size == 1) Spacer(Modifier.weight(1f))
                }
            }
            "line" -> LumiLine(card)
            "bars" -> {
                val top = card.items.maxOfOrNull { it.number }?.coerceAtLeast(1e-9) ?: 1.0
                card.items.forEach { i ->
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(i.name, Modifier.weight(1f), style = Type.Subhead, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            i.note?.let { Text(it, style = Type.Caption, color = Ink.Tertiary) }
                            Text(lumiNumber(i.number, card.unit), style = Type.Subhead)
                        }
                        Meter(i.number / top)
                    }
                }
            }
            "table" -> Table(card)
            "list" -> card.items.forEachIndexed { n, i -> Box(Modifier.rise(n)) { Item(i) } }
            "progress" -> card.items.forEach { i ->
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text(i.label, Modifier.weight(1f), style = Type.Subhead)
                        Text("${Math.round(i.number * 100)}%", style = Type.Subhead)
                    }
                    Meter(i.number)
                    i.note?.let { Text(it, style = Type.Footnote, color = Ink.Secondary) }
                }
            }
            "gallery" -> LumiGallery(card)
            "people" -> LumiPeople(card)
            "share" -> LumiShare(card)
            "versus" -> LumiVersus(card)
            "heat" -> LumiHeat(card)
            "calendar" -> LumiWeek(card)
            "texts" -> LumiTexts(card)
            "verdict" -> LumiVerdict(card)
            "lesson" -> LumiLesson(card) { onTap("no", null) }
            "plan" -> Column { card.items.forEachIndexed { n, i -> Box(Modifier.rise(n)) { Task(i) { onTap("check", n) } } } }
            "confirm" -> Confirm(card, onTap)
            "claude" -> Request(card, onTap)
            "columns" -> LumiColumns(card)
            "lines" -> LumiLines(card)
            "funnel" -> LumiFunnel(card)
            "gauge" -> LumiGauge(card)
            "change" -> LumiChange(card)
            "timeline" -> LumiTimeline(card)
            "steps" -> LumiSteps(card)
            "script" -> LumiScript(card)
            "post" -> LumiPost(card)
            "choices" -> LumiChoices(card, onSay)
            "matrix" -> LumiMatrix(card)
        }
    }
    }
}

@Composable
private fun Meter(value: Double) = Bar(value, LocalAccent.current.color)

@Composable
private fun Item(i: LumiItem) {
    val go = openLink()
    Row(
        Modifier.fillMaxWidth().then(i.href?.let { Modifier.pressable(label = i.title, sink = 0.985f) { go(it) } } ?: Modifier).heightIn(min = 44.dp),
        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
    ) {
        i.image?.let { LumiPicture(it, Modifier.size(42.dp, 52.dp)) }
        Column(Modifier.weight(1f)) {
            Text(i.title, style = Type.Subhead, maxLines = 2, overflow = TextOverflow.Ellipsis)
            i.detail?.let { Text(it, style = Type.Footnote, color = Ink.Secondary) }
        }
        if (i.words.isNotEmpty()) Text(i.words, style = Type.Subhead)
        if (i.href != null) Icon(Icons.External, null, Modifier.size(16.dp), Ink.Tertiary)
    }
}

/** A page of the app, or the browser for an address outside it. */
@Composable
internal fun openLink(): (String) -> Unit {
    val nav = LocalNav.current
    val context = LocalContext.current
    return { href ->
        if (href.startsWith("/")) nav.navigate(routeFor(href))
        else if (href.startsWith("https://") || href.startsWith("http://")) runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(href))) }
    }
}

@Composable
private fun Table(c: LumiCard) = Row(Modifier.horizontalScroll(rememberScrollState()), Arrangement.spacedBy(18.dp)) {
    c.columns.forEachIndexed { x, head ->
        Column(Modifier.width(IntrinsicSize.Max).widthIn(max = 180.dp), Arrangement.spacedBy(10.dp)) {
            Text(head, style = Type.Caption, color = Ink.Tertiary, maxLines = 1)
            // One line each, so the rows of every column stay level.
            c.rows.forEach { row -> Text(row.getOrNull(x).orEmpty().ifEmpty { "–" }, style = Type.Subhead, color = if (x == 0) Ink.Primary else Ink.Secondary, maxLines = 1, overflow = TextOverflow.Ellipsis) }
        }
    }
}

@Composable
private fun Task(i: LumiItem, onClick: () -> Unit) {
    val accent = LocalAccent.current
    Row(
        Modifier.fillMaxWidth().pressable(label = i.text, role = Role.Checkbox, sink = 0.985f, onClick = onClick).semantics { toggleableState = ToggleableState(i.done) }.heightIn(min = 48.dp).padding(vertical = 8.dp),
        Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(22.dp).clip(Shapes.Pill).then(if (i.done) Modifier.background(accent.color) else Modifier.border(1.5.dp, Color.White.copy(alpha = 0.3f), Shapes.Pill)), Alignment.Center) {
            if (i.done) Icon(Icons.Check, null, Modifier.size(14.dp), Ink.Night)
        }
        Column(Modifier.weight(1f)) {
            Text(i.text, style = Type.Subhead, color = if (i.done) Ink.Tertiary else Ink.Primary, textDecoration = if (i.done) TextDecoration.LineThrough else null)
            i.whenText?.let { Text(it, style = Type.Footnote, color = Ink.Secondary) }
        }
    }
}

@Composable
private fun Confirm(c: LumiCard, onTap: (String, Int?) -> Unit) {
    val go = openLink()
    c.lines.forEach { l ->
        Column {
            Text(l.label, style = Type.Footnote, color = Ink.Tertiary)
            Text(l.words, style = Type.Subhead)
        }
    }
    when (c.status) {
        "waiting" -> YesNo("Confirmar", onTap)
        "running" -> Status("Fazendo…", Ink.Warn)
        "done" -> Status(c.result ?: "Feito", Ink.Good)
        "failed" -> Status(c.result ?: "Não deu certo", Ink.Bad)
        else -> Status("Cancelado", Ink.Tertiary)
    }
    if (c.status == "done") c.href?.let { GlassButton("Abrir", Modifier.fillMaxWidth()) { go(it) } }
}

@Composable
private fun Request(c: LumiCard, onTap: (String, Int?) -> Unit) {
    val go = openLink()
    Text(c.body, style = Type.Subhead, color = Ink.Secondary)
    when (c.status) {
        "draft" -> YesNo("Enviar ao Claude", onTap)
        "waiting" -> Status("Enviado, esperando o Claude", LocalAccent.current.light)
        "working" -> Status("O Claude está fazendo", Ink.Warn)
        "done" -> Status("O Claude terminou", Ink.Good)
        else -> Status("Cancelado", Ink.Tertiary)
    }
    c.url?.let { GlassButton("Abrir no Claude", Modifier.fillMaxWidth(), icon = Icons.External) { go(it) } }
    if (c.status == "waiting") GlassButton("Cancelar pedido", Modifier.fillMaxWidth()) { onTap("no", null) }
}

@Composable
private fun YesNo(yes: String, onTap: (String, Int?) -> Unit) {
    var sent by remember { mutableStateOf(false) }
    // The answer comes back as a new state of the card; if it never does, the buttons return.
    LaunchedEffect(sent) { if (sent) { kotlinx.coroutines.delay(8_000); sent = false } }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        GlassButton(yes, Modifier.weight(1f), Look.Solid, enabled = !sent) { sent = true; onTap("yes", null) }
        GlassButton("Não", enabled = !sent) { sent = true; onTap("no", null) }
    }
}

@Composable
private fun LumiLine(c: LumiCard) {
    if (c.points.size < 2) return
    val accent = LocalAccent.current
    val top = c.points.maxOf { it.value }.coerceAtLeast(1e-9)
    fun day(d: String) = runCatching { LocalDate.parse(d.take(10)).format(ptBr("d MMM")) }.getOrDefault(d)
    fun say(i: Int) = "${day(c.points[i].date)} · ${lumiNumber(c.points[i].value, c.unit)}"
    val drawn = LocalDrawn.current
    val peak = c.points.indices.maxBy { c.points[it].value }
    Canvas(Modifier.fillMaxWidth().height(130.dp).semantics { contentDescription = "Maior: ${say(peak)}. Último: ${say(c.points.lastIndex)}" }) {
        fun at(i: Int) = Offset(size.width * i / (c.points.size - 1), size.height * (1f - 0.92f * (c.points[i].value / top).toFloat()))
        val line = Path().apply { c.points.indices.forEach { i -> at(i).let { if (i == 0) moveTo(it.x, it.y) else lineTo(it.x, it.y) } } }
        val area = Path().apply { addPath(line); lineTo(size.width, size.height); lineTo(0f, size.height); close() }
        clipRect(right = size.width * drawn.value.part(0.15f, 0.85f) + 5.dp.toPx(), top = -5.dp.toPx()) {
        drawPath(area, Brush.verticalGradient(listOf(accent.color.copy(alpha = 0.32f), Color.Transparent)))
        drawPath(line, accent.light, style = Stroke(2.5.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
        drawCircle(accent.light, 4.dp.toPx(), at(peak))
        }
    }
    Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
        Text(day(c.points.first().date), style = Type.Caption, color = Ink.Tertiary)
        Text("Maior: ${say(peak)}", style = Type.Caption, color = Ink.Secondary)
        Text(day(c.points.last().date), style = Type.Caption, color = Ink.Tertiary)
    }
}
