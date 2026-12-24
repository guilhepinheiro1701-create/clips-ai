/** The clip along its length. The needle stays in the middle and the clip slides under it; two fingers bring it closer. */
package app.clipforge.android.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.clipforge.android.data.*
import kotlinx.serialization.json.JsonObject
import kotlin.math.abs
import kotlin.math.hypot

private enum class Grip { Start, End, Cue, CueStart, CueEnd, Needle }

@Composable
fun Timeline(edit: Editing, modifier: Modifier = Modifier, height: Dp = 96.dp) {
    val accent = LocalAccent.current
    val haptics = LocalHapticFeedback.current
    val writer = rememberTextMeasurer(64)
    /** Pixels a second. Null until the width is known. */
    var scale by remember { mutableStateOf<Float?>(null) }
    // Where the edges and the picked line go while a finger holds them; the draft changes when it lifts.
    var from by remember { mutableStateOf<Double?>(null) }
    var to by remember { mutableStateOf<Double?>(null) }
    var moved by remember { mutableStateOf<Triple<Int, Double, Double>?>(null) }
    LaunchedEffect(edit.draft) { from = null; to = null; moved = null }
    val bounds = edit.open.obj("bounds")
    val least = (bounds.num("min") ?: 0.0) - edit.start
    val most = (bounds.num("max") ?: edit.end) - edit.start

    Canvas(
        modifier.fillMaxWidth().height(height).clipToBounds()
            .semantics {
                contentDescription = "Linha do tempo"
                stateDescription = "${clock(edit.time)} de ${clock(edit.length)}"
                progressBarRangeInfo = ProgressBarRangeInfo((edit.time / edit.length).toFloat(), 0f..1f)
                setProgress { edit.playing = false; edit.time = it * edit.length; true }
            }
            .pointerInput(edit, least, most) {
                val reach = 24.dp.toPx()
                val top = 26.dp.toPx()
                val row = 34.dp.toPx()
                awaitEachGesture {
                    val down = awaitFirstDown()
                    val pace = scale ?: return@awaitEachGesture
                    val middle = size.width / 2f
                    val sec = { x: Float -> edit.time + (x - middle) / (scale ?: pace) }
                    val xOf = { t: Double -> middle + ((t - edit.time) * pace).toFloat() }
                    val x = down.position.x
                    val onRow = down.position.y in top..(top + row + 8.dp.toPx())
                    val i = edit.cue
                    val picked = i?.let { edit.cues.getOrNull(it) }
                    val a = picked.num("start") ?: 0.0
                    val b = picked.num("end") ?: 0.0
                    val grip = when {
                        onRow && picked != null && abs(x - xOf(a)) < reach * 0.6f -> Grip.CueStart
                        onRow && picked != null && abs(x - xOf(b)) < reach * 0.6f -> Grip.CueEnd
                        onRow && picked != null && x > xOf(a) && x < xOf(b) -> Grip.Cue
                        !onRow && x < xOf(0.0) + reach * 0.5f && x > xOf(0.0) - reach * 1.3f -> Grip.Start
                        !onRow && x > xOf(edit.length) - reach * 0.5f && x < xOf(edit.length) + reach * 1.3f -> Grip.End
                        else -> Grip.Needle
                    }
                    var travelled = 0f
                    var pinched = false
                    var spread = 0f
                    while (true) {
                        val event = awaitPointerEvent()
                        val fingers = event.changes.filter { it.pressed }
                        if (fingers.isEmpty()) break
                        if (fingers.size >= 2) {
                            pinched = true
                            val apart = hypot(fingers[0].position.x - fingers[1].position.x, fingers[0].position.y - fingers[1].position.y)
                            if (spread > 0 && apart > 0) scale = ((scale ?: pace) * apart / spread).coerceIn(minOf(34.dp.toPx(), (size.width * 0.5f / edit.length).toFloat()), 320.dp.toPx())
                            spread = apart
                            event.changes.forEach { it.consume() }
                            continue
                        }
                        val f = fingers[0]
                        val by = f.position.x - f.previousPosition.x
                        travelled += abs(by)
                        if (pinched || !f.positionChanged() || travelled < viewConfiguration.touchSlop) continue
                        if (edit.playing) edit.playing = false
                        f.consume()
                        val moveBy = (f.position.x - down.position.x) / pace
                        when (grip) {
                            Grip.Needle -> edit.time = (edit.time - by / (scale ?: pace)).coerceIn(0.0, edit.length)
                            Grip.Start -> from = moveBy.toDouble().coerceIn(least, edit.length - 0.5)
                            Grip.End -> to = (edit.length + moveBy).coerceIn(0.5, most.coerceAtLeast(edit.length))
                            Grip.Cue -> { val d = moveBy.toDouble().coerceIn(-a, (edit.length - b).coerceAtLeast(0.0)); moved = Triple(i!!, a + d, b + d) }
                            Grip.CueStart -> moved = Triple(i!!, (a + moveBy).coerceIn(0.0, b - 0.1), b)
                            Grip.CueEnd -> moved = Triple(i!!, a, (b + moveBy).coerceIn(a + 0.1, edit.length))
                        }
                    }
                    if (!pinched && travelled < viewConfiguration.touchSlop) {
                        val t = sec(x).coerceIn(0.0, edit.length)
                        haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                        edit.playing = false
                        val on = if (onRow) edit.cues.indexOfFirst { t >= (it.num("start") ?: 0.0) && t < (it.num("end") ?: 0.0) }.takeIf { it >= 0 } else null
                        edit.cue = if (on == edit.cue) null else on
                        edit.time = if (on != null) (edit.cues[on].num("start") ?: 0.0) + 0.01 else t
                        return@awaitEachGesture
                    }
                    if (from != null || to != null) {
                        val start = edit.start + (from ?: 0.0)
                        val end = edit.start + (to ?: edit.length)
                        edit.op("type" to "trim", "start" to start, "end" to end, failed = { from = null; to = null })
                    }
                    moved?.let { (n, s, e) -> edit.op("type" to "move", "index" to n, "start" to s, "end" to e, failed = { moved = null }) }
                }
            },
    ) {
        val pace = scale ?: (size.width * 1.4f / edit.length.toFloat()).coerceIn(34.dp.toPx(), 90.dp.toPx()).also { scale = it }
        val middle = size.width / 2
        fun x(t: Double) = middle + ((t - edit.time) * pace).toFloat()
        val a = from ?: 0.0
        val b = to ?: edit.length
        val top = 26.dp.toPx()
        val row = 34.dp.toPx()
        val low = top + row + 8.dp.toPx()
        val deep = size.height - low - 2.dp.toPx()
        ruler(edit, ::x, pace, writer)

        // The clip's body, with the cuts hatched.
        val round = CornerRadius(8.dp.toPx())
        if (least < 0 || most > edit.length) drawRoundRect(Color.White.copy(alpha = 0.05f), Offset(x(least), low), Size(((most - least) * pace).toFloat(), deep), round)
        drawRoundRect(accent.color.copy(alpha = 0.2f), Offset(x(a), low), Size(((b - a) * pace).toFloat(), deep), round)
        val s = edit.scene
        s?.footage?.forEach { band(s, it.a, it.b, ::x, low, deep, Color(0xFF4FDCF2)) }
        s?.removed?.forEach { cut ->
            clipRect(x(cut.start), low, x(cut.end), low + deep) {
                drawRect(Ink.Night.copy(alpha = 0.75f))
                var h = x(cut.start) - deep
                while (h < x(cut.end)) { drawLine(Color.White.copy(alpha = 0.3f), Offset(h, low + deep), Offset(h + deep, low), 1.dp.toPx()); h += 6.dp.toPx() }
            }
        }
        listOf(a to true, b to false).forEach { (t, first) ->
            val w = 13.dp.toPx()
            val at = if (first) x(t) - w else x(t)
            drawRoundRect(accent.color, Offset(at, low - 1.dp.toPx()), Size(w, deep + 2.dp.toPx()), CornerRadius(5.dp.toPx()))
            drawLine(Ink.Night.copy(alpha = 0.7f), Offset(at + w / 2, low + deep * 0.3f), Offset(at + w / 2, low + deep * 0.7f), 2.dp.toPx(), StrokeCap.Round)
        }

        edit.cues.forEachIndexed { i, c -> line(i, c, edit, moved, ::x, top, row, accent.color, writer) }

        drawLine(Color.White, Offset(middle, 14.dp.toPx()), Offset(middle, size.height), 2.dp.toPx(), StrokeCap.Round)
        drawCircle(Color.White, 4.dp.toPx(), Offset(middle, 14.dp.toPx()))
        val label = from?.let { "Começa ${clock(edit.start + it)} · ${clock(edit.length - it)}" } ?: to?.let { "Termina ${clock(edit.start + it)} · ${clock(it)}" }
        label?.let { drawText(writer, it, Offset(8.dp.toPx(), 0f), Type.Caption.copy(color = accent.light)) }
    }
}

/** A stretch of the finished clip, back on the clip's own seconds. */
private fun DrawScope.band(s: Scene, a: Double, b: Double, x: (Double) -> Float, low: Float, deep: Float, color: Color) {
    fun clip(o: Double): Double { var t = o; s.removed.forEach { if (t >= it.start) t += it.end - it.start }; return t }
    val l = x(clip(a))
    drawRoundRect(color.copy(alpha = 0.45f), Offset(l + 1, low + deep - 6.dp.toPx()), Size((x(clip(b)) - l - 2).coerceAtLeast(2f), 4.dp.toPx()), CornerRadius(2.dp.toPx()))
}

private fun DrawScope.line(i: Int, c: JsonObject, edit: Editing, moved: Triple<Int, Double, Double>?, x: (Double) -> Float, top: Float, row: Float, color: Color, writer: TextMeasurer) {
    val held = moved?.takeIf { it.first == i }
    val l = x(held?.second ?: c.num("start") ?: 0.0)
    val r = x(held?.third ?: c.num("end") ?: 0.0)
    if (r < 0 || l > size.width) return
    val on = edit.cue == i
    val box = Size((r - l - 2.dp.toPx()).coerceAtLeast(2f), row)
    val round = CornerRadius(7.dp.toPx())
    drawRoundRect(if (on) color.copy(alpha = 0.45f) else Color.White.copy(alpha = 0.13f), Offset(l, top), box, round)
    if (on) drawRoundRect(color, Offset(l, top), box, round, style = Stroke(1.5.dp.toPx()))
    val room = box.width - 12.dp.toPx()
    if (room > 18.dp.toPx()) {
        val text = writer.measure(c.str("text").orEmpty(), Type.Caption.copy(color = Ink.Primary), TextOverflow.Ellipsis, softWrap = false, maxLines = 1, constraints = Constraints(maxWidth = room.toInt()))
        drawText(text, topLeft = Offset(l + 6.dp.toPx(), top + (row - text.size.height) / 2))
    }
}

private fun DrawScope.ruler(edit: Editing, x: (Double) -> Float, pace: Float, writer: TextMeasurer) {
    val step = listOf(0.5, 1.0, 2.0, 5.0, 10.0, 15.0, 30.0, 60.0, 120.0, 300.0).firstOrNull { it * pace > 52.dp.toPx() } ?: 600.0
    var t = (((edit.time - size.width / 2 / pace) / step).toInt().coerceAtLeast(0)) * step
    while (t <= edit.length && x(t) < size.width) {
        drawText(writer.measure(if (step < 1 && t % 1 != 0.0) "·" else clock(t), Type.Caption.copy(color = Ink.Tertiary)), topLeft = Offset(x(t) + 3.dp.toPx(), 0f))
        drawLine(Color.White.copy(alpha = 0.18f), Offset(x(t), 4.dp.toPx()), Offset(x(t), 18.dp.toPx()), 1.dp.toPx())
        t += step
    }
}
