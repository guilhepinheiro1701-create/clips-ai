/** Lumi's richer cards: covers, faces, shares, a week, a map of hours, texts to copy (components/lumi/pictures.tsx). */
package app.clipforge.android.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.clipforge.android.data.LumiCard
import app.clipforge.android.data.lumiNumber
import app.clipforge.android.data.platformName
import coil3.compose.AsyncImage
import java.time.LocalDate

/** A cover from the server's storage, or a picture at its own address. */
@Composable
internal fun LumiPicture(image: String?, modifier: Modifier) {
    if (image?.startsWith("http") != true) return Poster(image, modifier, RoundedCornerShape(12.dp))
    Box(modifier.clip(RoundedCornerShape(12.dp)).background(Color.White.copy(alpha = 0.06f))) { AsyncImage(image, null, Modifier.matchParentSize(), contentScale = ContentScale.Crop) }
}

@Composable
internal fun LumiGallery(c: LumiCard) {
    val go = openLink()
    Row(Modifier.horizontalScroll(rememberScrollState()), Arrangement.spacedBy(12.dp)) {
        c.items.forEachIndexed { n, i ->
            Column(Modifier.width(128.dp).then(i.href?.let { Modifier.pressable(label = i.title) { go(it) } } ?: Modifier), Arrangement.spacedBy(2.dp)) {
                Box {
                    LumiPicture(i.image, Modifier.fillMaxWidth().aspectRatio(9f / 14f))
                    if (i.words.isNotEmpty()) Text(
                        i.words, Modifier.align(Alignment.BottomStart).fillMaxWidth().clip(RoundedCornerShape(bottomStart = 12.dp, bottomEnd = 12.dp))
                            .background(Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.85f)))).padding(start = 10.dp, end = 10.dp, top = 28.dp, bottom = 8.dp), style = Type.Headline,
                    )
                    Text("${n + 1}", Modifier.padding(8.dp).clip(Shapes.Pill).background(Color.Black.copy(alpha = 0.6f)).padding(horizontal = 8.dp, vertical = 2.dp), style = Type.Caption)
                }
                Spacer(Modifier.height(4.dp))
                Text(i.title, style = Type.Footnote, maxLines = 2, overflow = TextOverflow.Ellipsis)
                i.detail?.let { Text(it, style = Type.Caption, color = Ink.Tertiary) }
            }
        }
    }
}

@Composable
internal fun LumiPeople(c: LumiCard) {
    val accent = LocalAccent.current
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        c.items.forEachIndexed { n, p ->
            val place = p.place ?: (n + 1)
            Row(
                Modifier.fillMaxWidth().clip(Shapes.Inner).then(if (p.mine) Modifier.background(accent.soft) else Modifier).heightIn(min = 54.dp).padding(horizontal = 6.dp),
                Arrangement.spacedBy(10.dp), Alignment.CenterVertically,
            ) {
                Text("$place", Modifier.widthIn(min = 24.dp), style = Type.Subhead, color = if (place <= 3) accent.light else Ink.Tertiary, textAlign = TextAlign.Center)
                Avatar(p.image, p.name, p.mine, 38.dp)
                Column(Modifier.weight(1f)) {
                    Text(p.name, style = Type.Subhead, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    p.note?.let { Text(it, style = Type.Caption, color = Ink.Secondary) }
                }
                Text(p.words, style = Type.Subhead)
            }
        }
    }
}

/** Lightness, not hue, tells the parts apart, and each is also named under the ring. */
@Composable
internal fun LumiShare(c: LumiCard) {
    val accent = LocalAccent.current
    val items = c.items.sortedByDescending { it.number }
    val total = items.sumOf { it.number }.takeIf { it > 0 } ?: 1.0
    fun shade(i: Int) = if (i == 0) accent.light else lerp(accent.color, Ink.Night, ((i - 1) * 0.2f).coerceAtMost(0.7f))
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(18.dp), Alignment.CenterVertically) {
        Canvas(Modifier.size(104.dp).clearAndSetSemantics { }) {
            val w = 14.dp.toPx()
            var from = -90f
            items.forEachIndexed { i, x ->
                val part = (x.number / total * 360).toFloat()
                drawArc(shade(i), from, (part - if (items.size > 1) 3f else 0f).coerceAtLeast(0.5f), false, Offset(w / 2, w / 2), Size(size.width - w, size.height - w), style = Stroke(w))
                from += part
            }
        }
        Column(Modifier.weight(1f), Arrangement.spacedBy(8.dp)) {
            items.forEachIndexed { i, x ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(10.dp).clip(Shapes.Pill).background(shade(i)))
                    Column(Modifier.weight(1f)) {
                        Text(x.name, style = Type.Subhead, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(lumiNumber(x.number, c.unit), style = Type.Caption, color = Ink.Secondary)
                    }
                    Text("${Math.round(x.number / total * 100)}%", style = Type.Subhead)
                }
            }
        }
    }
}

@Composable
internal fun LumiVersus(c: LumiCard) {
    val accent = LocalAccent.current
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Spacer(Modifier.weight(1f))
        c.sides.forEach { Text(it, Modifier.weight(1f), style = Type.Footnote, color = Ink.Secondary) }
    }
    c.items.forEach { r ->
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(r.label, Modifier.weight(1f), style = Type.Footnote, color = Ink.Secondary)
            listOf("a" to r.a, "b" to r.b).forEach { (side, words) ->
                val best = r.better == side
                Row(Modifier.weight(1f), Arrangement.spacedBy(5.dp), Alignment.CenterVertically) {
                    Text(words, Modifier.weight(1f, fill = false), style = Type.Subhead, color = if (best) accent.light else Ink.Primary)
                    if (best) Icon(Icons.Check, "melhor", Modifier.size(15.dp), accent.light)
                }
            }
        }
    }
}

@Composable
internal fun LumiHeat(c: LumiCard) {
    val accent = LocalAccent.current
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Spacer(Modifier.width(32.dp))
            c.columns.forEach { Text(it.substringBefore(" às "), Modifier.weight(1f), style = Type.Caption, color = Ink.Tertiary, textAlign = TextAlign.Center, maxLines = 1) }
        }
        c.items.forEach { r ->
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(r.name.take(3), Modifier.width(32.dp), style = Type.Footnote, color = Ink.Secondary)
                r.values.forEachIndexed { i, v ->
                    Box(
                        Modifier.weight(1f).height(34.dp).clip(RoundedCornerShape(8.dp)).background(if (v == null) Color.White.copy(alpha = 0.04f) else accent.color.copy(alpha = (0.1 + 0.55 * v).toFloat().coerceIn(0f, 1f)))
                            .clearAndSetSemantics { contentDescription = "${r.name}, ${c.columns.getOrNull(i)}: ${v?.let { lumiNumber(it, "times") + " o normal" } ?: "nenhum vídeo"}" },
                        Alignment.Center,
                    ) { if (v != null) Text(String.format(java.util.Locale.forLanguageTag("pt-BR"), "%.1f", v), style = Type.Caption, color = if (v >= 1.4) Ink.Night else Ink.Primary) }
                }
            }
        }
    }
    c.note?.let { Text(it, style = Type.Footnote, color = Ink.Tertiary) }
}

@Composable
internal fun LumiWeek(c: LumiCard) = c.items.forEach { d ->
    val day = runCatching { LocalDate.parse(d.date) }.getOrNull() ?: return@forEach
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(Modifier.width(48.dp).clip(Shapes.Inner).background(LocalAccent.current.soft).padding(vertical = 6.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(day.format(ptBr("EEE")).trimEnd('.'), style = Type.Caption, color = LocalAccent.current.light)
            Text("${day.dayOfMonth}", style = Type.Headline)
        }
        Column(Modifier.weight(1f), Arrangement.spacedBy(8.dp)) {
            d.posts.forEach { p ->
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(p.time, style = Type.Subhead, color = Ink.Secondary)
                    Column(Modifier.weight(1f)) {
                        Text(p.title, style = Type.Subhead, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        p.platform?.let { Text(it.split(',').joinToString { n -> platformName(n) }, style = Type.Caption, color = Ink.Tertiary) }
                    }
                }
            }
        }
    }
}

@Composable
internal fun LumiTexts(c: LumiCard) {
    val context = LocalContext.current
    var copied by remember { mutableStateOf(-1) }
    LaunchedEffect(copied) { if (copied >= 0) { kotlinx.coroutines.delay(1_600); copied = -1 } }
    c.items.forEachIndexed { n, t ->
        Row(Modifier.fillMaxWidth().clip(Shapes.Inner).background(Color.White.copy(alpha = 0.06f)).padding(start = 14.dp, end = 4.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f).padding(vertical = 6.dp), Arrangement.spacedBy(3.dp)) {
                Text(t.text, style = Type.Subhead)
                t.note?.let { Text(it, style = Type.Footnote, color = Ink.Secondary) }
            }
            RoundButton(if (copied == n) Icons.Check else Icons.Copy, if (copied == n) "Copiado" else "Copiar: ${t.text}", size = 44.dp, tint = if (copied == n) Ink.Good else Ink.Secondary) {
                (context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText("Lumi", t.text))
                copied = n
            }
        }
    }
}

@Composable
internal fun LumiVerdict(c: LumiCard) {
    listOf(Triple("A favor", c.good, Ink.Good), Triple("Contra", c.bad, Ink.Bad)).forEach { (title, lines, color) ->
        if (lines.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(title, style = Type.Headline)
            lines.forEach { Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) { Text(if (color == Ink.Good) "+" else "–", style = Type.Headline, color = color); Text(it, Modifier.weight(1f), style = Type.Subhead) } }
        }
    }
    c.say?.let { Text(it, style = Type.Subhead) }
}

@Composable
internal fun LumiLesson(c: LumiCard, onDrop: () -> Unit) {
    val kept = c.status == "kept"
    Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
        Lumi(68.dp, mood = if (kept) Mood.Learning else Mood.Idle, still = !kept)
        Text(c.text, Modifier.weight(1f), style = Type.Subhead, color = if (kept) Ink.Primary else Ink.Tertiary, textDecoration = if (kept) null else TextDecoration.LineThrough)
    }
    if (kept) GlassButton("Esquecer", Modifier.fillMaxWidth(), onClick = onDrop) else Text("Esquecido", style = Type.Footnote, color = Ink.Tertiary)
}
