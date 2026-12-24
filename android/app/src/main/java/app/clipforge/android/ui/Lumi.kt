/**
 * Lumi, the firefly that lives in the app. Flat shapes made to look solid: a
 * soft light from the upper left and a shade that gathers toward the lower
 * right edge, with no outlines. The website draws the same one
 * with the same numbers (src/components/lumi/lumi.tsx).
 */
package app.clipforge.android.ui

import androidx.compose.animation.core.*
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

enum class Mood { Idle, Thinking, Learning, Talking, Happy, Sleeping }

val LumiAccent = Accent(72f)

/** Where every moving part is at one moment. */
private class Pose(
    val blink: Float = 1f, val wing: Float = 1f, val glow: Float = 1f, val talk: Float = 0.6f, val lookX: Float = 0f, val lookY: Float = 0f,
    val page: Float = 1f, val tilt: Float = 0f, val lift: Float = 0f, val wide: Float = 1f, val tall: Float = 1f, val puff: (Int) -> Float = { 1f }, val snore: (Int) -> Float = { 0.35f },
)

/** The value at [t] (0..1) between marks of time and value, eased. */
private fun along(t: Float, vararg marks: Pair<Float, Float>): Float {
    val next = marks.indexOfFirst { it.first >= t }
    if (next <= 0) return marks[if (next == 0) 0 else marks.lastIndex].second
    val (t0, v0) = marks[next - 1]
    val (t1, v1) = marks[next]
    return v0 + (v1 - v0) * EaseInOutSine.transform((t - t0) / (t1 - t0))
}
private fun wave(t: Float) = kotlin.math.sin(t * 2 * Math.PI.toFloat())

private fun pose(mood: Mood, s: Float): Pose {
    fun loop(seconds: Float, late: Float = 0f) = ((s - late).coerceAtLeast(0f) / seconds) % 1f
    val glance = loop(7f)
    val hop = loop(2.6f)
    val read = loop(3.6f)
    val moves = mood != Mood.Sleeping
    return Pose(
        blink = if (moves && mood != Mood.Learning) along(loop(4.6f), 0f to 1f, 0.935f to 1f, 0.957f to 0.08f, 0.983f to 1f, 1f to 1f) else 1f,
        wing = if (moves) 0.86f + 0.14f * wave(loop(0.34f)) else 1f,
        glow = 0.775f + 0.225f * wave(loop(if (mood == Mood.Thinking) 0.8f else 2.6f)),
        talk = 0.675f + 0.325f * wave(loop(0.32f)),
        lookX = when (mood) {
            Mood.Thinking -> 0.2f + 2.2f * wave(loop(3.2f))
            Mood.Learning -> if (read < 0.5f) -2.8f + 5.6f * (read / 0.5f) else -2.8f + 5.6f * ((read - 0.5f) / 0.5f)
            else -> along(glance, 0f to 0f, 0.38f to 0f, 0.41f to 3f, 0.56f to 3f, 0.6f to -3f, 0.74f to -3f, 0.78f to 0f, 1f to 0f)
        },
        lookY = when (mood) { Mood.Thinking -> -3.3f; Mood.Learning -> if (read < 0.5f) 3.4f else 4.4f; else -> 0f },
        page = along(read, 0f to 1f, 0.72f to 1f, 1f to -1f),
        tilt = if (mood == Mood.Thinking) 3f * wave(loop(3.6f)) else 0f,
        lift = (if (moves) -3f * wave(loop(3.4f)) else 0f) + if (mood == Mood.Happy) along(hop, 0f to 0f, 0.58f to 0f, 0.7f to -10f, 0.82f to 0f, 1f to 0f) else 0f,
        wide = when (mood) { Mood.Happy -> along(hop, 0f to 1f, 0.52f to 1f, 0.58f to 1.05f, 0.7f to 0.97f, 0.82f to 1.05f, 0.9f to 1f, 1f to 1f); Mood.Sleeping -> 1.0125f + 0.0125f * wave(loop(3.6f)); else -> 1f },
        tall = when (mood) { Mood.Happy -> along(hop, 0f to 1f, 0.52f to 1f, 0.58f to 0.94f, 0.7f to 1.04f, 0.82f to 0.95f, 0.9f to 1f, 1f to 1f); Mood.Sleeping -> 0.9875f - 0.0125f * wave(loop(3.6f)); else -> 1f },
        puff = { i -> if (s < i * 0.28f) 0f else along(loop(2.1f, i * 0.28f), 0f to 0f, 0.3f to 1f, 0.75f to 1f, 1f to 0f) },
        snore = { i -> if (s < i * 1.2f) 0f else loop(3.2f, i * 1.2f) },
    )
}

@Composable
fun Lumi(size: Dp, modifier: Modifier = Modifier, mood: Mood = Mood.Idle, still: Boolean = false) {
    if (still) {
        val pose = remember(mood) { when (mood) { Mood.Thinking -> Pose(lookX = 2.4f, lookY = -3f); Mood.Learning -> Pose(lookY = 3.6f); else -> Pose() } }
        return Canvas(modifier.size(size)) { lumi(mood, pose) }
    }
    // One clock for every part, read only while drawing: the screen around it is never composed again. The phone's
    // "remover animações" stops it.
    val clock by rememberInfiniteTransition(label = "lumi").animateFloat(0f, 3600f, infiniteRepeatable(tween(3_600_000, easing = LinearEasing)), label = "clock")
    val start = remember(mood) { floatArrayOf(-1f) }
    Canvas(modifier.size(size)) {
        if (start[0] < 0f || clock < start[0]) start[0] = clock
        lumi(mood, pose(mood, clock - start[0]))
    }
}

/** Lumi at one moment, for the cards that draw every frame by themselves (live/Pen.kt). [side] is in pixels. */
internal fun DrawScope.lumiAt(mood: Mood, seconds: Float, side: Float) = scale(side / size.minDimension, Offset.Zero) { lumi(mood, pose(mood, seconds)) }

private fun path(d: String) = PathParser().parsePathString(d).toPath()
private val Body = path("M60 27C85 27 97 46 97 69C97 94 82 109 60 109C38 109 23 94 23 69C23 46 35 27 60 27Z")
private val Antennae = path("M49 32C46 20 40 14 32 12M71 32C74 20 80 14 88 12")
private val Laugh = path("M53 73Q60 83 67 73Q60 75 53 73Z")
private val Smile = path("M54.5 74Q60 79 65.5 74")
private val SmallMouth = path("M57 76Q60 77.6 63 76")
private val Shut = path("M39 61.5Q45 66 51 61.5M69 61.5Q75 66 81 61.5")
private val Glad = path("M39 63.5Q45 55 51 63.5M69 63.5Q75 55 81 63.5")
private val Cover = path("M60 91Q48 85 32.5 88V108.5Q48 105.5 60 110.5Q72 105.5 87.5 108.5V88Q72 85 60 91Z")
private val Page = path("M60 89Q71 83.5 86 86.5V105.5Q71 102.5 60 107.5Z")
private val Lines = path("M66 92.5Q73 89.8 81 91M66 97Q73 94.3 81 95.5M66 101.5Q71 99.4 77 99.7")
private val Dark = Color(0xFF3A2015)
private val Mouth = Color(0xFF7D2F1C)

private typealias Stops = Array<Pair<Float, Color>>
private fun stops(vararg s: Pair<Float, Long>): Stops = Array(s.size) { s[it].first to Color(s[it].second) }
private val Halo = stops(0f to 0x80FFE45C, 1f to 0x00FFE45C)
private val Floor = stops(0f to 0x80000000, 0.5f to 0x33000000, 1f to 0x00000000)
private val Ball = stops(0f to 0xFFFFFEF2, 0.5f to 0xFFFFF0A0, 1f to 0xFFFCCB52)
private val DimBall = stops(0f to 0xFFEAC28A, 1f to 0xFFB67B36)
private val Foot = stops(0f to 0xFFF7A63F, 1f to 0xFFCB6A1C)
private val Belly = stops(0f to 0xFFFFFDE6, 0.45f to 0xE6FFF3A0, 0.75f to 0x73FFE26A, 1f to 0x00FFD24A)
private val DimBelly = stops(0f to 0xB3FFDF9C, 0.55f to 0x66FFD386, 1f to 0x00FFC766)
private val Cheek = stops(0f to 0x99FF6A4D, 1f to 0x00FF6A4D)
private val Wing = stops(0f to 0xF2FFFFFF, 0.55f to 0xB8DCEFFF, 1f to 0x9EA9D2FA)
// The body's box is 74 by 82 from (23, 27).
private val Honey = Brush.linearGradient(*stops(0f to 0xFFFFCB5C, 0.5f to 0xFFFFB136, 1f to 0xFFF59423), start = Offset(45f, 27f), end = Offset(75f, 109f))
private val Shade = Brush.radialGradient(*stops(0.5f to 0x00C65A10, 1f to 0x80B24A0C), center = Offset(51f, 55f), radius = 62.4f)
private val Light = Brush.radialGradient(*stops(0f to 0xE6FFF7DC, 0.4f to 0x7AFFE9A8, 1f to 0x00FFD569), center = Offset(46.7f, 43.4f), radius = 40.6f)
private val Stem = Brush.verticalGradient(0f to Color(0xFFFFD27A), 1f to Color(0xFFF3A13C), startY = 12f, endY = 32f)
private val Paper = Brush.horizontalGradient(0f to Color(0xFFE4D6BD), 0.22f to Color(0xFFFFFAF0), 1f to Color(0xFFF6ECD8), startX = 60f, endX = 86f)
private val Leather = Brush.verticalGradient(0f to Color(0xFFA99BFF), 1f to Color(0xFF6A4BD8), startY = 86f, endY = 110f)
/** Faint strokes over each other inside the shape: together a shade with no visible line. */
private val Edge = floatArrayOf(26f, 23f, 20f, 17f, 14f, 11f, 8f, 5f)

/** Drawn on a board of 120 by 120. */
private fun DrawScope.lumi(mood: Mood, p: Pose) = scale(size.minDimension / 120f, Offset.Zero) {
    val asleep = mood == Mood.Sleeping
    /** An ellipse with a light in it: at (cx, cy), reaching r, all as shares of its box. */
    fun oval(x: Float, y: Float, rx: Float, ry: Float, colors: Stops, cx: Float = 0.5f, cy: Float = 0.5f, r: Float = 0.5f, alpha: Float = 1f) = scale(1f, ry / rx, Offset(x, y)) {
        drawCircle(Brush.radialGradient(*colors, center = Offset(x + rx * (2 * cx - 1), y + rx * (2 * cy - 1)), radius = 2 * rx * r), rx, Offset(x, y), alpha)
    }
    fun flat(x: Float, y: Float, rx: Float, ry: Float, color: Color) = drawOval(color, Offset(x - rx, y - ry), Size(rx * 2, ry * 2))
    fun line(width: Float) = Stroke(width, cap = StrokeCap.Round, join = StrokeJoin.Round)

    oval(60f, 114.5f, 31f, 4.5f, Floor)
    translate(0f, p.lift) { rotate(p.tilt, Offset(60f, 110f)) { scale(p.wide, p.tall, Offset(60f, 110f)) {
        if (!asleep) oval(60f, 84f, 46f, 46f, Halo, alpha = p.glow)
        listOf(1f, -1f).forEach { side ->
            scale(side, 1f, Offset(60f, 60f)) {
                scale(p.wing, 1f, Offset(88f, 66f)) {
                    rotate(14f, Offset(102f, 73f)) { oval(102f, 73f, 12f, 8f, Wing, 0.42f, 0.36f, 0.62f, 0.8f) }
                    rotate(-34f, Offset(103f, 52f)) { oval(103f, 52f, 17f, 11.5f, Wing, 0.42f, 0.36f, 0.62f) }
                }
            }
        }
        drawPath(Antennae, Stem, style = line(2.8f))
        listOf(31f, 89f).forEach { x ->
            val shine = if (mood == Mood.Thinking) p.glow else 1f
            drawCircle(Color(0xFFE5A44C), 5.8f, Offset(x, 11.5f))
            if (!asleep) oval(x, 11.5f, 11.5f, 11.5f, Halo, alpha = shine)
            oval(x, 11.5f, 5.8f, 5.8f, if (asleep) DimBall else Ball, 0.38f, 0.34f, 0.7f, shine)
        }
        listOf(48f, 72f).forEach { oval(it, 108.5f, 8.6f, 5.2f, Foot, 0.4f, 0.2f, 0.85f) }

        drawPath(Body, Honey)
        clipPath(Body) {
            oval(60f, 95f, 33f, 21f, if (asleep) DimBelly else Belly, 0.48f, 0.52f)
            drawPath(Body, Shade)
            translate(-2f, -2.5f) { Edge.forEach { drawPath(Body, Color(0xFFC05510), 0.03f, Stroke(it)) } }
            drawPath(Body, Light)
        }

        listOf(35f, 85f).forEach { oval(it, 73.5f, 8.5f, 5.6f, Cheek) }
        when (mood) {
            Mood.Sleeping -> drawPath(Shut, Dark, style = line(3f))
            Mood.Happy -> drawPath(Glad, Dark, style = line(3f))
            else -> translate(p.lookX, p.lookY) {
                scale(1f, p.blink, Offset(60f, 61f)) {
                    listOf(45f, 75f).forEach { x ->
                        flat(x, 61f, 6.6f, if (mood == Mood.Learning) 7.4f else 9f, Dark)
                        flat(x - 1.9f, 57f, 2.4f, 2.9f, Color.White.copy(alpha = 0.95f))
                    }
                }
            }
        }
        when (mood) {
            Mood.Talking -> flat(60f, 74f + 2f * p.talk, 4.6f, 4.6f * p.talk, Mouth)
            Mood.Happy -> { drawPath(Laugh, Mouth); drawPath(Laugh, Mouth, style = line(1.6f)) }
            Mood.Idle -> drawPath(Smile, Dark, style = line(2.3f))
            else -> drawPath(SmallMouth, Dark, style = line(2.3f))
        }
        if (mood == Mood.Learning) {
            drawPath(Cover, Leather)
            // The left page, the right one, and the one being turned from right to left.
            listOf(-1f, 1f, p.page).forEach { side ->
                scale(side, 1f, Offset(60f, 97f)) { drawPath(Page, Paper); drawPath(Lines, Color(0xB3B9A88C), style = line(1.3f)) }
            }
            listOf(33f, 87f).forEach { oval(it, 99f, 5f, 6f, Foot, 0.4f, 0.2f, 0.85f) }
        }
    } } }
    if (mood == Mood.Thinking) Bubbles.forEachIndexed { i, (x, y, r) -> val a = p.puff(i); drawCircle(Color(0xFFFFF3CF), r, Offset(x, y + 3f * (1f - a)), a) }
    if (asleep) Snores.forEachIndexed { i, z ->
        val t = p.snore(i)
        translate(-4f + 9f * t, 6f - 14f * t) { drawPath(z, Color(0xFFFFE3A3), along(t, 0f to 0f, 0.35f to 0.65f, 1f to 0f), line(1.8f)) }
    }
}
private val Bubbles = listOf(Triple(101f, 33f, 2f), Triple(107f, 25f, 3f), Triple(115f, 13f, 4.6f))
private val Snores = listOf(path("M94 34h5l-5 5h5"), path("M103 21h7.5l-7.5 7.5h7.5"))

/** The way to Lumi from the top of every tab: its face and its name. It looks up now and then. */
@Composable
fun LumiPill(modifier: Modifier = Modifier) {
    val nav = LocalNav.current
    var awake by remember { mutableStateOf(false) }
    // Alive for a few seconds at a time: moving for ever would draw the whole screen, glass and all, all day.
    LaunchedEffect(Unit) { while (true) { delay(5_000); awake = true; delay(3_400); awake = false } }
    CompositionLocalProvider(LocalAccent provides LumiAccent) {
        Row(
            modifier.pressable(label = "Falar com o Lumi") { nav.openLumi() }.height(44.dp).glass(Shapes.Pill)
                .background(LumiAccent.color.copy(alpha = 0.10f), Shapes.Pill).padding(start = 5.dp, end = 15.dp),
            Arrangement.spacedBy(7.dp), Alignment.CenterVertically,
        ) {
            Box(Modifier.shared("lumi", Shapes.Pill)) { Lumi(34.dp, mood = if (awake) Mood.Happy else Mood.Idle, still = !awake) }
            Text("Lumi", style = Type.Headline, color = LumiAccent.light, maxLines = 1, softWrap = false)
        }
    }
}
