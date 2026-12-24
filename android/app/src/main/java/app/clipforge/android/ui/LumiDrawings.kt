/** Lumi's drawings for plans, scripts, posts and choices, and the charts with more than one part (components/lumi/drawings.tsx). */
package app.clipforge.android.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.clipforge.android.data.LumiCard
import app.clipforge.android.data.lumiNumber
import app.clipforge.android.data.platformName
import kotlin.math.abs

// --- A card draws itself ------------------------------------------------------

/** How far the card around this has drawn itself, from 0 to 1. Read while drawing only. */
internal val LocalDrawn = staticCompositionLocalOf<State<Float>> { mutableFloatStateOf(1f) }

/** Runs once for a card, the first time it is on the screen. */
@Composable
internal fun rememberDrawn(): State<Float> {
    var done by rememberSaveable { mutableStateOf(false) }
    val drawn = remember { Animatable(if (done) 1f else 0f) }
    LaunchedEffect(Unit) { if (!done) { drawn.animateTo(1f, tween(1_250, easing = LinearEasing)); done = true } }
    return drawn.asState()
}

/** One part of the drawing: starts at [from] of the whole, takes [take] of it, and slows into place. */
internal fun Float.part(from: Float, take: Float): Float = Motion.Out.transform(((this - from) / take).coerceIn(0f, 1f))

/** The [n]th part comes up after the ones before it. */
@Composable
internal fun Modifier.rise(n: Int): Modifier {
    val drawn = LocalDrawn.current
    return graphicsLayer { val p = drawn.value.part(0.1f + n.coerceAtMost(7) * 0.05f, 0.42f); alpha = p; translationY = (1f - p) * 12.dp.toPx() }
}

/** A bar that grows to its [part] of the width. */
@Composable
internal fun Bar(part: Double, color: Color, modifier: Modifier = Modifier, height: Int = 8, track: Boolean = true) {
    val drawn = LocalDrawn.current
    Canvas(modifier.fillMaxWidth().height(height.dp)) {
        val r = androidx.compose.ui.geometry.CornerRadius(size.height / 2)
        if (track) drawRoundRect(Color.White.copy(alpha = 0.08f), cornerRadius = r)
        val w = size.width * part.toFloat().coerceIn(0f, 1f) * drawn.value.part(0.2f, 0.7f)
        if (w > 0f) drawRoundRect(color, size = Size(maxOf(w, size.height * 0.6f), size.height), cornerRadius = r)
    }
}

// --- Charts -------------------------------------------------------------------

/** Far apart in hue and in lightness, so they also read in grey. */
private val Series = listOf(oklch(0.86f, 0.14f, 85f), oklch(0.68f, 0.15f, 245f), oklch(0.76f, 0.15f, 350f), oklch(0.62f, 0.13f, 160f))

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun LumiLines(c: LumiCard) {
    if (c.items.size < 2) return
    val drawn = LocalDrawn.current
    val names = c.columns.take(Series.size)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        names.forEachIndexed { s, name ->
            Row(horizontalArrangement = Arrangement.spacedBy(7.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(16.dp, 3.dp).clip(Shapes.Pill).background(Series[s]))
                Text(name, style = Type.Footnote, color = Ink.Secondary)
                c.items.lastOrNull { it.values.getOrNull(s) != null }?.let { Text(lumiNumber(it.values[s]!!, c.unit), style = Type.Footnote) }
            }
        }
    }
    val top = c.items.maxOf { i -> i.values.maxOfOrNull { it ?: 0.0 } ?: 0.0 }.coerceAtLeast(1e-9)
    Canvas(Modifier.fillMaxWidth().height(150.dp)) {
        val pad = 3.dp.toPx()
        listOf(0f, 0.5f, 1f).forEach { k -> val y = pad + (size.height - 2 * pad) * k; drawLine(Color.White.copy(alpha = 0.07f), Offset(0f, y), Offset(size.width, y)) }
        clipRect(right = size.width * drawn.value.part(0.15f, 0.85f) + pad) {
            names.indices.forEach { s ->
                val path = Path()
                var begun = false
                c.items.forEachIndexed { i, x ->
                    val v = x.values.getOrNull(s) ?: return@forEachIndexed
                    val px = size.width * i / (c.items.size - 1)
                    val py = pad + (size.height - 2 * pad) * (1f - (v / top).toFloat())
                    if (begun) path.lineTo(px, py) else { path.moveTo(px, py); begun = true }
                }
                drawPath(path, Series[s], style = Stroke(2.5.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
            }
        }
    }
    Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) { listOf(c.items.first(), c.items.last()).forEach { Text(it.name, style = Type.Caption, color = Ink.Tertiary) } }
}

@Composable
internal fun LumiColumns(c: LumiCard) {
    val accent = LocalAccent.current
    val drawn = LocalDrawn.current
    val top = c.items.maxOfOrNull { it.number }?.coerceAtLeast(1e-9) ?: return
    Row(Modifier.fillMaxWidth().height(170.dp), Arrangement.spacedBy(6.dp), Alignment.Bottom) {
        c.items.forEachIndexed { n, i ->
            Column(Modifier.weight(1f).fillMaxHeight().semantics(true) { contentDescription = "${i.name}: ${lumiNumber(i.number, c.unit)}" }, Arrangement.spacedBy(5.dp, Alignment.Bottom), Alignment.CenterHorizontally) {
                Text(shortNumber(i.number, c.unit), style = Type.Caption, fontSize = if (c.items.size > 7) Type.Caption.fontSize * 0.8f else Type.Caption.fontSize, color = Ink.Secondary, maxLines = 1, softWrap = false, overflow = TextOverflow.Visible)
                Box(
                    Modifier.fillMaxWidth().height((118 * (i.number / top).coerceIn(0.02, 1.0)).dp)
                        .graphicsLayer { transformOrigin = TransformOrigin(0.5f, 1f); scaleY = drawn.value.part(0.12f + n * 0.04f, 0.55f) }
                        .clip(androidx.compose.foundation.shape.RoundedCornerShape(8.dp, 8.dp, 4.dp, 4.dp))
                        .background(androidx.compose.ui.graphics.Brush.verticalGradient(listOf(accent.color, accent.color.copy(alpha = 0.45f)))),
                )
                Text(i.name, style = Type.Caption, color = Ink.Tertiary, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}
/** "21 mil": what fits over a column. */
private fun shortNumber(v: Double, unit: String): String {
    if (unit != "whole" && unit != "brl" || abs(v) < 10_000) return lumiNumber(v, unit)
    val (part, word) = if (abs(v) >= 1e6) v / 1e6 to "mi" else v / 1e3 to "mil"
    return (if (unit == "brl") "R$ " else "") + String.format(java.util.Locale.forLanguageTag("pt-BR"), if (abs(part) < 10) "%.1f" else "%.0f", part) + " " + word
}

@Composable
internal fun LumiFunnel(c: LumiCard) {
    val accent = LocalAccent.current
    val drawn = LocalDrawn.current
    val top = c.items.firstOrNull()?.number?.takeIf { it > 0 } ?: return
    c.items.forEachIndexed { n, i ->
        val kept = c.items.getOrNull(n - 1)?.number?.takeIf { it > 0 }?.let { i.number / it * 100 }
        Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(4.dp), Alignment.CenterHorizontally) {
            Box(
                Modifier.fillMaxWidth((i.number / top).toFloat().coerceIn(0.3f, 1f)).height(44.dp).graphicsLayer { scaleX = drawn.value.part(0.1f + n * 0.07f, 0.5f) }
                    .clip(Shapes.Small).background(lerp(accent.color, Ink.Night, (0.28f + n * 0.09f).coerceAtMost(0.7f))),
                Alignment.Center,
            ) { Text(lumiNumber(i.number, c.unit), style = Type.Headline) }
            Text(i.name + (kept?.let { " · " + lumiNumber(it, "pct") + " do anterior" } ?: ""), style = Type.Footnote, color = Ink.Secondary, textAlign = TextAlign.Center)
        }
    }
}

@Composable
internal fun LumiGauge(c: LumiCard) = c.items.chunked(2).forEach { pair ->
    val accent = LocalAccent.current
    val drawn = LocalDrawn.current
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(16.dp, Alignment.CenterHorizontally)) {
        pair.forEach { i ->
            Column(Modifier.weight(1f, fill = pair.size > 1), horizontalAlignment = Alignment.CenterHorizontally) {
                Box(contentAlignment = Alignment.BottomCenter) {
                    Canvas(Modifier.widthIn(max = 170.dp).fillMaxWidth().aspectRatio(1.85f)) {
                        val w = 13.dp.toPx()
                        val box = Size(size.width - w, size.width - w)
                        drawArc(Color.White.copy(alpha = 0.09f), 180f, 180f, false, Offset(w / 2, w / 2), box, style = Stroke(w, cap = StrokeCap.Round))
                        val part = (i.number / i.max).toFloat().coerceIn(0f, 1f) * drawn.value.part(0.15f, 0.8f)
                        if (part > 0f) drawArc(accent.color, 180f, 180f * part, false, Offset(w / 2, w / 2), box, style = Stroke(w, cap = StrokeCap.Round))
                    }
                    Text(lumiNumber(i.number, c.unit), style = if (lumiNumber(i.number, c.unit).length > 6) Type.Headline else Type.Title)
                }
                Spacer(Modifier.height(4.dp))
                Text(i.name, style = Type.Subhead, textAlign = TextAlign.Center)
                Text(i.note ?: "de ${lumiNumber(i.max, c.unit)}", style = Type.Footnote, color = Ink.Secondary, textAlign = TextAlign.Center)
            }
        }
    }
}

@Composable
internal fun LumiChange(c: LumiCard) = c.items.forEach { i ->
    val accent = LocalAccent.current
    val top = maxOf(i.before, i.now, 1e-9)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(i.name, Modifier.weight(1f), style = Type.Subhead)
            if (i.before > 0) Text(
                (if (i.now > i.before) "↑ " else if (i.now < i.before) "↓ " else "") + "${Math.round(abs(i.now - i.before) / i.before * 100)}%",
                Modifier.clip(Shapes.Pill).background(accent.soft).padding(horizontal = 11.dp, vertical = 4.dp), style = Type.Footnote, color = accent.light,
            )
        }
        listOf(Triple("Antes", i.before, Color.White.copy(alpha = 0.26f)), Triple("Agora", i.now, accent.color)).forEach { (name, v, color) ->
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(name, Modifier.width(44.dp), style = Type.Footnote, color = Ink.Secondary)
                Bar(v / top, color, Modifier.weight(1f), 11, track = false)
                Text(lumiNumber(v, c.unit), style = Type.Footnote)
            }
        }
    }
}

/** Up is more gain, right is more effort. Ideas on the same spot stand side by side. */
@Composable
internal fun LumiMatrix(c: LumiCard) {
    val accent = LocalAccent.current
    val drawn = LocalDrawn.current
    val order = remember(c) { c.items.sortedByDescending { it.gain - it.effort } }
    BoxWithConstraints(Modifier.widthIn(max = 300.dp).fillMaxWidth().aspectRatio(1.15f).well().drawBehind {
        drawLine(Color.White.copy(alpha = 0.1f), Offset(size.width / 2, 0f), Offset(size.width / 2, size.height), 1.dp.toPx())
        drawLine(Color.White.copy(alpha = 0.1f), Offset(0f, size.height / 2), Offset(size.width, size.height / 2), 1.dp.toPx())
    }) {
        Text("Faça primeiro", Modifier.align(Alignment.TopStart).padding(12.dp), style = Type.Caption, color = accent.light)
        Text("Deixe para depois", Modifier.align(Alignment.BottomEnd).padding(12.dp), style = Type.Caption, color = Ink.Tertiary)
        order.forEachIndexed { n, i ->
            val beside = order.take(n).count { it.gain == i.gain && it.effort == i.effort }
            Box(
                Modifier.offset(maxWidth * (0.12f + (i.effort - 1) / 4f * 0.76f) - 14.dp + (beside * 18).dp, maxHeight * (0.88f - (i.gain - 1) / 4f * 0.66f) - 14.dp).size(28.dp)
                    .graphicsLayer { val p = drawn.value.part(0.2f + n * 0.06f, 0.4f); alpha = p; scaleX = 0.4f + 0.6f * p; scaleY = scaleX }.clip(Shapes.Pill).background(accent.color),
                Alignment.Center,
            ) { Text("${n + 1}", style = Type.Footnote, color = Ink.Night) }
        }
    }
    Row(Modifier.widthIn(max = 300.dp).fillMaxWidth(), Arrangement.SpaceBetween) { Text("↑ impacto", style = Type.Caption, color = Ink.Tertiary); Text("esforço →", style = Type.Caption, color = Ink.Tertiary) }
    order.forEachIndexed { n, i -> Row(Modifier.rise(n), Arrangement.spacedBy(12.dp)) { Text("${n + 1}", Modifier.width(16.dp), style = Type.Subhead, color = accent.light, textAlign = TextAlign.End); Text(i.name, Modifier.weight(1f), style = Type.Subhead) } }
}

// --- Words in order -------------------------------------------------------------

@Composable
internal fun LumiTimeline(c: LumiCard) = Column {
    val accent = LocalAccent.current
    c.items.forEachIndexed { n, i ->
        Column(
            Modifier.rise(n).fillMaxWidth().drawBehind {
                val x = 6.dp.toPx()
                val y = 9.dp.toPx()
                if (n < c.items.lastIndex) drawLine(Color.White.copy(alpha = 0.12f), Offset(x, y + 12.dp.toPx()), Offset(x, size.height), 2.dp.toPx(), StrokeCap.Round)
                drawCircle(accent.color.copy(alpha = 0.2f), 9.dp.toPx(), Offset(x, y))
                drawCircle(accent.color, 5.5.dp.toPx(), Offset(x, y))
            }.padding(start = 28.dp, bottom = if (n < c.items.lastIndex) 18.dp else 0.dp),
        ) {
            Text(i.whenText.orEmpty(), style = Type.Footnote, color = accent.light)
            Text(i.text, style = Type.Subhead)
            i.note?.let { Text(it, style = Type.Footnote, color = Ink.Secondary) }
        }
    }
}

@Composable
internal fun LumiSteps(c: LumiCard) = c.items.forEachIndexed { n, i ->
    val accent = LocalAccent.current
    Row(Modifier.rise(n), Arrangement.spacedBy(13.dp)) {
        Box(Modifier.size(32.dp).clip(Shapes.Pill).background(accent.soft), Alignment.Center) { Text("${n + 1}", style = Type.Subhead, color = accent.light) }
        Column(Modifier.weight(1f).padding(top = 5.dp)) { Text(i.text, style = Type.Subhead); i.note?.let { Text(it, style = Type.Footnote, color = Ink.Secondary) } }
    }
}

@Composable
internal fun LumiScript(c: LumiCard) {
    val accent = LocalAccent.current
    c.items.forEachIndexed { n, i ->
        Row(Modifier.rise(n).fillMaxWidth().well().padding(horizontal = 14.dp, vertical = 12.dp), Arrangement.spacedBy(12.dp)) {
            Text(i.whenText.orEmpty(), Modifier.width(54.dp), style = Type.Footnote, color = accent.light)
            Column(Modifier.weight(1f), Arrangement.spacedBy(5.dp)) { Text(i.text, style = Type.Subhead); i.note?.let { Text("Na tela: $it", style = Type.Footnote, color = Ink.Secondary) } }
        }
    }
    CopyWhole("Copiar roteiro", Modifier.fillMaxWidth()) { c.items.joinToString("\n\n") { i -> "${i.whenText.orEmpty()}  ${i.text}" + (i.note?.let { "\n[$it]" } ?: "") } }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun LumiPost(c: LumiCard) {
    val accent = LocalAccent.current
    c.platform?.let { Text(platformName(it), style = Type.Footnote, color = accent.light) }
    if (c.text.isNotBlank()) Text(c.text, Modifier.rise(0), style = Type.Headline)
    if (c.body.isNotBlank()) Text(c.body, Modifier.rise(1), style = Type.Body, color = Ink.Secondary)
    if (c.tags.isNotEmpty()) FlowRow(Modifier.rise(2), Arrangement.spacedBy(6.dp), Arrangement.spacedBy(6.dp)) { c.tags.forEach { Text(it, Modifier.clip(Shapes.Pill).background(accent.soft).padding(horizontal = 12.dp, vertical = 5.dp), style = Type.Footnote, color = accent.light) } }
    if (c.text.isNotBlank()) CopyWhole("Copiar título", Modifier.fillMaxWidth()) { c.text }
    CopyWhole("Copiar legenda", Modifier.fillMaxWidth()) { listOf(c.body, c.tags.joinToString(" ")).filter { it.isNotBlank() }.joinToString("\n\n") }
}

@Composable
internal fun CopyWhole(label: String, modifier: Modifier = Modifier, text: () -> String) {
    val context = LocalContext.current
    var copied by remember { mutableStateOf(false) }
    LaunchedEffect(copied) { if (copied) { kotlinx.coroutines.delay(1_600); copied = false } }
    GlassButton(if (copied) "Copiado" else label, modifier, icon = if (copied) Icons.Check else Icons.Copy) { copy(context, text()); copied = true }
}

@Composable
internal fun LumiChoices(c: LumiCard, onSay: ((String) -> Unit)?) = c.items.forEachIndexed { n, i ->
    Row(
        Modifier.rise(n).fillMaxWidth().pressable(onSay != null, i.text, sink = 0.98f) { onSay?.invoke(i.text) }.well().heightIn(min = 52.dp).padding(horizontal = 16.dp, vertical = 11.dp),
        Arrangement.spacedBy(10.dp), Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) { Text(i.text, style = Type.Subhead); i.note?.let { Text(it, style = Type.Footnote, color = Ink.Secondary) } }
        Icon(Icons.Forward, null, Modifier.size(16.dp), Ink.Tertiary)
    }
}
