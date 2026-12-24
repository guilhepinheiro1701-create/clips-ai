/** Controls the editing pages share: a slider, a list to pick from, a colour, a text to copy, a video frame. */
package app.clipforge.android.ui

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.os.PersistableBundle
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt

val Sentences = KeyboardOptions(KeyboardCapitalization.Sentences)
/** For keys, addresses and codes: no capitals, no corrections. */
val Exact = KeyboardOptions(KeyboardCapitalization.None, false, KeyboardType.Uri, ImeAction.Done)

/** Move [value] between two ends. [onDone] is when the finger lifts: the moment to save. */
@Composable
fun Slide(
    label: String, value: Double, range: ClosedFloatingPointRange<Double>, step: Double, modifier: Modifier = Modifier, enabled: Boolean = true,
    format: (Double) -> String = { if (it == Math.rint(it)) "${it.toLong()}" else "%.2f".format(java.util.Locale.forLanguageTag("pt-BR"), it) }, onDone: (Double) -> Unit = {}, onChange: (Double) -> Unit,
) {
    val accent = LocalAccent.current
    val haptics = LocalHapticFeedback.current
    val now by rememberUpdatedState(value)
    val change by rememberUpdatedState(onChange)
    val done by rememberUpdatedState(onDone)
    val low = range.start
    val span = (range.endInclusive - low).coerceAtLeast(1e-9)
    fun snapped(raw: Double) = (low + ((raw - low) / step).roundToInt() * step).coerceIn(low, range.endInclusive)
    fun set(raw: Double): Double {
        val next = snapped(raw)
        if (kotlin.math.abs(next - now) > step / 10) { haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove); change(next) }
        return next
    }
    Column(modifier.fillMaxWidth().graphicsLayer { alpha = if (enabled) 1f else 0.45f }) {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            Text(label, Modifier.weight(1f), style = Type.Subhead)
            Text(format(value), style = Type.Subhead, color = accent.light, maxLines = 1)
        }
        Canvas(
            Modifier.fillMaxWidth().height(40.dp)
                .semantics {
                    contentDescription = label
                    stateDescription = format(value)
                    progressBarRangeInfo = ProgressBarRangeInfo(value.toFloat(), low.toFloat()..range.endInclusive.toFloat())
                    setProgress { set(it.toDouble()); done(snapped(it.toDouble())); true }
                }
                .then(if (!enabled) Modifier else Modifier
                    .pointerInput(low, span, step) { detectTapGestures { at -> done(set(low + (at.x / size.width) * span)) } }
                    .pointerInput(low, span, step) {
                        var last = 0.0
                        detectHorizontalDragGestures(onDragStart = { last = now }, onDragEnd = { done(last) }, onDragCancel = { done(last) }) { it, _ ->
                            it.consume()
                            last = set(low + (it.position.x / size.width) * span)
                        }
                    }),
        ) {
            val tall = 6.dp.toPx()
            val y = size.height / 2
            val knob = 11.dp.toPx()
            val x = (((value - low) / span).toFloat().coerceIn(0f, 1f) * (size.width - knob * 2)) + knob
            drawRoundRect(Color.White.copy(alpha = 0.12f), Offset(0f, y - tall / 2), Size(size.width, tall), CornerRadius(tall))
            drawRoundRect(accent.color, Offset(0f, y - tall / 2), Size(x, tall), CornerRadius(tall))
            drawCircle(Color.White, knob, Offset(x, y))
        }
    }
}

/** One of a list too long for a row: its name now, and the list in a sheet. */
@Composable
fun <T> Pick(label: String, value: T, options: List<Pair<T, String>>, modifier: Modifier = Modifier, enabled: Boolean = true, onPick: (T) -> Unit) {
    val sheets = LocalSheets.current
    val pick by rememberUpdatedState(onPick)
    Row(
        modifier.fillMaxWidth().pressable(enabled, label, sink = 0.98f) {
            sheets.show(label) {
                var words by remember { mutableStateOf("") }
                if (options.size > 14) Field(words, "Buscar") { words = it }
                options.filter { it.second.contains(words.trim(), true) }.forEach { (id, name) ->
                    Row(
                        Modifier.fillMaxWidth().pressable(label = name, sink = 0.98f) { sheets.hide(); pick(id) }.well()
                            .then(if (id == value) Modifier.background(LocalAccent.current.soft) else Modifier).heightIn(min = 52.dp).padding(horizontal = 16.dp, vertical = 12.dp),
                        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
                    ) {
                        Text(name, Modifier.weight(1f), style = Type.Subhead)
                        if (id == value) Icon(Icons.Check, "Escolhido", Modifier.size(19.dp), LocalAccent.current.light)
                    }
                }
            }
        }.graphicsLayer { alpha = if (enabled) 1f else 0.5f }.well().heightIn(min = 56.dp).padding(horizontal = 16.dp, vertical = 9.dp),
        Arrangement.spacedBy(10.dp), Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(label, style = Type.Caption, color = Ink.Secondary)
            Text(options.find { it.first == value }?.second ?: "Escolha", style = Type.Subhead, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        Icon(Icons.Down, null, Modifier.size(18.dp), Ink.Tertiary)
    }
}

/** "#7c5cff" as a colour; nonsense is white. */
fun hexColor(hex: String?): Color = runCatching {
    val h = hex!!.trim().removePrefix("#")
    val full = if (h.length == 3) h.map { "$it$it" }.joinToString("") else h
    // The site writes the opacity last (#rrggbbaa), Android first.
    Color(android.graphics.Color.parseColor("#" + if (full.length == 8) full.takeLast(2) + full.take(6) else full))
}.getOrDefault(Color.White)

fun hexOf(color: Color): String = "#%02x%02x%02x".format((color.red * 255).roundToInt(), (color.green * 255).roundToInt(), (color.blue * 255).roundToInt())

private val Swatches = listOf("#ffffff", "#000000", "#ffe600", "#ffb800", "#ff7a00", "#ff3b30", "#ff2d8a", "#c44dff", "#7c5cff", "#2f7bff", "#22d3ee", "#19e68c", "#a3ff12", "#8a8a8f")

@Composable
fun Colour(label: String, value: String, modifier: Modifier = Modifier, onChange: (String) -> Unit) {
    val sheets = LocalSheets.current
    val change by rememberUpdatedState(onChange)
    Row(
        modifier.pressable(label = "$label: $value", sink = 0.97f) { sheets.show(label) { ColourSheet(value) { change(it) } } }.well().heightIn(min = 56.dp).padding(horizontal = 12.dp, vertical = 9.dp),
        Arrangement.spacedBy(11.dp), Alignment.CenterVertically,
    ) {
        Box(Modifier.size(32.dp).clip(Shapes.Pill).background(hexColor(value)).border(1.5.dp, Color.White.copy(alpha = 0.3f), Shapes.Pill))
        Column { Text(label, style = Type.Subhead, maxLines = 1); Text(value.uppercase().take(7), style = Type.Caption, color = Ink.Tertiary) }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ColumnScope.ColourSheet(start: String, onChange: (String) -> Unit) {
    val sheets = LocalSheets.current
    val hsv = remember { FloatArray(3).also { android.graphics.Color.colorToHSV(android.graphics.Color.parseColor(hexOf(hexColor(start))), it) } }
    var hue by remember { mutableFloatStateOf(hsv[0]) }
    var rich by remember { mutableFloatStateOf(hsv[1]) }
    var light by remember { mutableFloatStateOf(hsv[2]) }
    var typed by remember { mutableStateOf(hexOf(hexColor(start))) }
    fun moved() { typed = hexOf(Color.hsv(hue, rich, light)); onChange(typed) }
    fun take(hex: String) {
        val h = FloatArray(3).also { android.graphics.Color.colorToHSV(android.graphics.Color.parseColor(hexOf(hexColor(hex))), it) }
        hue = h[0]; rich = h[1]; light = h[2]; typed = hexOf(hexColor(hex)); onChange(typed)
    }
    Box(Modifier.fillMaxWidth().height(64.dp).clip(Shapes.Inner).background(Color.hsv(hue, rich, light)))
    FlowRow(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp)) {
        Swatches.forEach { s ->
            Box(Modifier.pressable(label = s) { take(s) }.size(42.dp).clip(Shapes.Pill).background(hexColor(s)).border(if (s == typed) 3.dp else 1.dp, Color.White.copy(alpha = if (s == typed) 0.9f else 0.25f), Shapes.Pill))
        }
    }
    Strip("Cor", hue / 360f, Brush.horizontalGradient((0..6).map { Color.hsv(it * 60f % 360f, 1f, 1f) })) { hue = (it * 359.9f); if (rich < 0.05f) rich = 0.8f; if (light < 0.1f) light = 1f; moved() }
    Strip("Força", rich, Brush.horizontalGradient(listOf(Color.hsv(hue, 0f, light), Color.hsv(hue, 1f, light)))) { rich = it; moved() }
    Strip("Claridade", light, Brush.horizontalGradient(listOf(Color.Black, Color.hsv(hue, rich, 1f)))) { light = it; moved() }
    Field(typed, "Código", keyboard = Exact) { t -> typed = t.take(7); if (Regex("#[0-9a-fA-F]{6}").matches(t)) take(t) }
    GlassButton("Pronto", Modifier.fillMaxWidth(), Look.Solid) { sheets.hide() }
}

@Composable
private fun Strip(label: String, at: Float, fill: Brush, onMove: (Float) -> Unit) {
    val move by rememberUpdatedState(onMove)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(label, Modifier.padding(start = 4.dp), style = Type.Footnote, color = Ink.Secondary)
        Canvas(
            Modifier.fillMaxWidth().height(34.dp).semantics { contentDescription = label; progressBarRangeInfo = ProgressBarRangeInfo(at, 0f..1f); setProgress { move(it.coerceIn(0f, 1f)); true } }
                .pointerInput(Unit) { detectTapGestures { move((it.x / size.width).coerceIn(0f, 1f)) } }
                .pointerInput(Unit) { detectHorizontalDragGestures { it, _ -> it.consume(); move((it.position.x / size.width).coerceIn(0f, 1f)) } },
        ) {
            drawRoundRect(fill, cornerRadius = CornerRadius(size.height / 2))
            val r = size.height / 2
            val x = r + at.coerceIn(0f, 1f) * (size.width - 2 * r)
            drawCircle(Color.Black.copy(alpha = 0.35f), r - 1.dp.toPx(), Offset(x, r))
            drawCircle(Color.White, r - 3.dp.toPx(), Offset(x, r), style = androidx.compose.ui.graphics.drawscope.Stroke(3.dp.toPx()))
        }
    }
}

/** A line to paste elsewhere. [secret] keeps it out of Android's clipboard preview. */
@Composable
fun CopyBox(label: String, text: String, secret: Boolean = false) {
    val context = LocalContext.current
    val app = LocalApp.current
    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(7.dp)) {
        Text(label, Modifier.padding(start = 4.dp), style = Type.Footnote, color = Ink.Secondary)
        Row(
            Modifier.fillMaxWidth().pressable(label = "Copiar $label", sink = 0.98f) { copyText(context, text, secret); app.tell("Copiado") }.well().padding(14.dp),
            Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
        ) {
            Text(text, Modifier.weight(1f), style = Type.Footnote.copy(fontFamily = FontFamily.Monospace), maxLines = 5, overflow = TextOverflow.Ellipsis)
            Icon(Icons.Copy, null, Modifier.size(19.dp), LocalAccent.current.light)
        }
    }
}

fun copyText(context: Context, text: String, secret: Boolean = false) {
    val data = ClipData.newPlainText("ClipForge", text)
    if (secret) data.description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) }
    context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(data)
}

/** A paragraph inside a panel. */
@Composable
fun Say(text: String, color: Color = Ink.Secondary) = Text(text, style = Type.Footnote, color = color)

/** Numbered things to do, one under the other. */
@Composable
fun Steps(vararg steps: String) = Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
    steps.forEachIndexed { i, s ->
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.size(24.dp).clip(Shapes.Pill).background(LocalAccent.current.soft), Alignment.Center) { Text("${i + 1}", style = Type.Caption, color = LocalAccent.current.light) }
            Text(s, Modifier.weight(1f), style = Type.Subhead, color = Ink.Secondary)
        }
    }
}

/** A label, how much of the whole, and a bar. */
@Composable
fun Measure(label: String, value: String, part: Double, color: Color = LocalAccent.current.color) = Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(6.dp)) {
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp)) {
        Text(label, Modifier.weight(1f), style = Type.Subhead, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Text(value, style = Type.Subhead, color = Ink.Secondary)
    }
    Bar(part.coerceIn(0.0, 1.0), color)
}
