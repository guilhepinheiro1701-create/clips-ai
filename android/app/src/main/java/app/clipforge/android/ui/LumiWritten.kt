/** Lumi's words (data/LumiWords.kt) on the screen, and the even pace at which they are written there. */
package app.clipforge.android.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import app.clipforge.android.data.Block
import app.clipforge.android.data.ListLine
import app.clipforge.android.data.Span
import app.clipforge.android.data.Words

/** Letters over which a new word goes from unseen to full. */
private const val FADE = 26f

/**
 * How far into [text] the writing is. An answer arrives in bursts; this goes on evenly, faster the more is waiting,
 * and past the end until the last word has faded in. While more words are on the way ([running]) it waits at the end,
 * so that the next ones fade in too. What was there when the screen opened is shown at once.
 */
@Composable
internal fun rememberWriting(text: String, running: Boolean): Float {
    var at by remember { mutableFloatStateOf(if (text.isEmpty()) 0f else text.length + FADE) }
    val now by rememberUpdatedState(text)
    val live by rememberUpdatedState(running)
    val behind = at < text.length + if (running) 0f else FADE
    LaunchedEffect(behind) {
        if (!behind) return@LaunchedEffect
        // Never ahead of the text while it waited for more.
        var last = withFrameNanos { it }
        while (at < now.length + if (live) 0f else FADE) withFrameNanos { t ->
            val passed = ((t - last) / 1e9f).coerceAtMost(0.1f)
            last = t
            val left = now.length - at
            at = (at + maxOf(if (live) 45f else 130f, left * (if (live) 1.6f else 3f)) * passed).coerceAtMost(maxOf(at, now.length + if (live) 0f else FADE))
        }
    }
    return at.coerceAtMost(text.length + FADE)
}

/** The end of the word being written at [at], so none shows by halves. */
internal fun wordEnd(text: String, at: Float): Int {
    if (at >= text.length) return text.length
    var i = at.toInt().coerceAtLeast(0)
    while (i < text.length && !text[i].isWhitespace()) i++
    while (i < text.length && text[i].isWhitespace()) i++
    return i
}

internal fun copy(context: Context, text: String) = (context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText("Lumi", text))

/** [fresh]: how many letters before the end the writing is still fading in, negative once past it; null for words that just stand there. */
@Composable
internal fun Written(text: String, cut: Boolean = false, fresh: Float? = null) {
    val blocks = remember(text, cut) { Words.blocks(if (cut) Words.settled(text) else text) }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        blocks.forEachIndexed { i, b -> One(b, if (i == blocks.lastIndex) fresh else null) }
    }
}

@Composable
private fun Say(text: String, modifier: Modifier = Modifier, style: TextStyle = Type.Body, color: Color = Ink.Primary, fresh: Float? = null, strike: Boolean = false, align: TextAlign? = null) {
    val go = openLink()
    val link = LocalAccent.current.light
    val mark = LocalAccent.current.color.copy(alpha = 0.26f)
    val words = remember(text, link) { buildAnnotatedString { put(Words.spans(text), link, mark, go) } }
    val shown = if (fresh == null) words else fading(words, color, fresh)
    Text(shown, modifier, style = style, color = color, textDecoration = if (strike) TextDecoration.LineThrough else null, textAlign = align)
}

/** The last words of [words], each a little less there than the one before. */
private fun fading(words: AnnotatedString, color: Color, fresh: Float): AnnotatedString {
    val end = words.length
    val from = (end + fresh - FADE).toInt()
    if (from >= end) return words
    return AnnotatedString.Builder(words).apply {
        var i = from.coerceAtLeast(0)
        while (i > 0 && !words[i - 1].isWhitespace()) i--
        while (i < end) {
            var to = i
            while (to < end && !words[to].isWhitespace()) to++
            while (to < end && words[to].isWhitespace()) to++
            addStyle(SpanStyle(color = color.copy(alpha = color.alpha * ((end + fresh - i) / FADE).coerceIn(0f, 1f))), i, to)
            i = to
        }
    }.toAnnotatedString()
}

private fun AnnotatedString.Builder.put(spans: List<Span>, link: Color, mark: Color, go: (String) -> Unit) {
    spans.forEach { s ->
        when (s) {
            is Span.Plain -> append(s.text)
            is Span.Code -> withStyle(SpanStyle(fontFamily = FontFamily.Monospace, background = Color.White.copy(alpha = 0.1f))) { append(s.text) }
            is Span.Link -> withLink(LinkAnnotation.Clickable(s.url, TextLinkStyles(SpanStyle(color = link, textDecoration = TextDecoration.Underline))) { go(s.url) }) { append(s.text) }
            is Span.Styled -> withStyle(
                when (s.look) {
                    Span.Look.Bold -> SpanStyle(fontWeight = FontWeight.SemiBold)
                    Span.Look.Soft -> SpanStyle(fontStyle = FontStyle.Italic)
                    Span.Look.Strike -> SpanStyle(color = Ink.Tertiary, textDecoration = TextDecoration.LineThrough)
                    Span.Look.Mark -> SpanStyle(background = mark)
                },
            ) { put(s.inside, link, mark, go) }
        }
    }
}

@Composable
private fun One(b: Block, fresh: Float?) {
    val accent = LocalAccent.current
    when (b) {
        is Block.Paragraph -> Say(b.text, fresh = fresh)
        is Block.Head -> Say(b.text, Modifier.padding(top = 6.dp).semantics { heading() }, if (b.level <= 2) Type.Title.copy(fontSize = Type.Headline.fontSize * 1.18f) else Type.Headline, fresh = fresh)
        is Block.Lines -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { b.items.forEachIndexed { i, l -> Line(l, if (i == b.items.lastIndex) fresh else null) } }
        is Block.Quote -> Say(b.text, Modifier.drawBehind { drawRoundRect(accent.color.copy(alpha = 0.6f), size = Size(2.5.dp.toPx(), size.height), cornerRadius = CornerRadius(2.dp.toPx())) }.padding(start = 16.dp), color = Ink.Secondary, fresh = fresh)
        is Block.Callout -> {
            val (icon, tint) = when (b.tone) { Block.Tone.Tip -> Icons.Star to accent.light; Block.Tone.Warn -> Icons.Alert to Ink.Warn; Block.Tone.Info -> Icons.Note to Ink.Secondary }
            Row(Modifier.fillMaxWidth().clip(Shapes.Inner).background(tint.copy(alpha = 0.12f)).padding(horizontal = 16.dp, vertical = 13.dp), Arrangement.spacedBy(12.dp)) {
                Icon(icon, null, Modifier.padding(top = 1.dp).size(18.dp), tint)
                Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) { Text(b.title, style = Type.Footnote, color = tint); Say(b.text, fresh = fresh) }
            }
        }
        is Block.Code -> CodeBlock(b.text)
        is Block.Table -> TableBlock(b)
        Block.Rule -> Box(Modifier.fillMaxWidth().height(1.dp).background(Color.White.copy(alpha = 0.1f)))
    }
}

@Composable
private fun Line(l: ListLine, fresh: Float?) {
    val accent = LocalAccent.current
    Row(Modifier.padding(start = (l.depth * 22).dp), Arrangement.spacedBy(10.dp)) {
        when {
            l.done != null -> Box(
                Modifier.padding(top = 3.dp).size(18.dp).semantics { contentDescription = if (l.done) "Feito" else "A fazer" }.clip(RoundedCornerShape(6.dp))
                    .then(if (l.done) Modifier.background(accent.color) else Modifier.border(1.5.dp, Color.White.copy(alpha = 0.3f), RoundedCornerShape(6.dp))),
                Alignment.Center,
            ) { if (l.done) Icon(Icons.Check, null, Modifier.size(12.dp), Ink.Night) }
            l.number != null -> Text(l.number, Modifier.widthIn(min = 20.dp), style = Type.Body, fontWeight = FontWeight.Medium, color = accent.light, textAlign = TextAlign.End)
            else -> Box(Modifier.padding(start = 6.dp, end = 4.dp, top = 10.dp).size(5.dp).clip(Shapes.Pill).background(if (l.depth == 0) accent.color else Ink.Tertiary))
        }
        Say(l.text, Modifier.weight(1f), color = if (l.done == true) Ink.Tertiary else Ink.Primary, strike = l.done == true, fresh = fresh)
    }
}

@Composable
private fun CodeBlock(text: String) {
    val context = LocalContext.current
    var copied by remember { mutableStateOf(false) }
    LaunchedEffect(copied) { if (copied) { kotlinx.coroutines.delay(1_600); copied = false } }
    Row(Modifier.fillMaxWidth().well().padding(start = 16.dp, end = 4.dp, top = 4.dp, bottom = 4.dp)) {
        Text(text, Modifier.weight(1f).padding(vertical = 10.dp), style = Type.Subhead)
        RoundButton(if (copied) Icons.Check else Icons.Copy, if (copied) "Copiado" else "Copiar", size = 44.dp, tint = if (copied) Ink.Good else Ink.Secondary) { copy(context, text); copied = true }
    }
}

/** Columns as wide as their longest word asks, up to a limit; a wide table slides sideways. */
@Composable
private fun TableBlock(t: Block.Table) = BoxWithConstraints(Modifier.fillMaxWidth().well()) {
    val longest = t.head.indices.map { n -> maxOf(t.head[n].length, t.rows.maxOfOrNull { it[n].replace("*", "").length } ?: 0).coerceIn(4, 22) }
    val asked = longest.sumOf { it * 8 + 24 }
    val room = maxWidth
    val stretch = maxOf(1f, room.value / asked)
    val width = (asked * stretch).dp
    Column(Modifier.horizontalScroll(rememberScrollState())) {
        (listOf(t.head) + t.rows).forEachIndexed { y, row ->
            if (y > 0) Box(Modifier.width(width).height(1.dp).background(Color.White.copy(alpha = 0.07f)))
            Row(Modifier.width(width)) {
                row.forEachIndexed { x, cell ->
                    Say(
                        cell, Modifier.width(((longest[x] * 8 + 24) * stretch).dp).padding(horizontal = 12.dp, vertical = 10.dp), if (y == 0) Type.Footnote else Type.Subhead,
                        if (y == 0) Ink.Tertiary else if (x == 0) Ink.Primary else Ink.Secondary, align = if (t.right[x]) TextAlign.End else TextAlign.Start,
                    )
                }
            }
        }
    }
}
