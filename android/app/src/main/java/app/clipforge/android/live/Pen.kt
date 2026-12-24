/**
 * Draws the cards. The same strokes go to a home-screen widget (once, into a bitmap) and to the rest mode and the
 * gallery (every frame, moving), so a card looks the same everywhere. Every measure is in units: a unit is a dp on
 * a widget, and as many pixels as it takes to fill the screen in the rest mode.
 */
package app.clipforge.android.live

import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.VectorPath
import androidx.compose.ui.graphics.vector.toPath
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.clipforge.android.ui.Accent
import app.clipforge.android.ui.Ink
import app.clipforge.android.ui.Mood
import app.clipforge.android.ui.Motion
import app.clipforge.android.ui.Type
import app.clipforge.android.ui.lumiAt
import kotlin.math.max
import kotlin.math.roundToInt

private val drawn = HashMap<ImageVector, List<Path>>()
private fun paths(icon: ImageVector) = synchronized(drawn) { drawn.getOrPut(icon) { icon.root.filterIsInstance<VectorPath>().map { it.pathData.toPath() } } }

class Pen(
    val on: DrawScope, private val letters: TextMeasurer, val u: Float, val accent: Accent, private val art: (String) -> ImageBitmap? = { null },
    /** How far the card has come in, 0 to 1, and the seconds it has been there. A widget is always all there. */
    val t: Float = 1f, val clock: Float = 1f, /** The countdown is drawn by someone else: a widget's own clock. */ val clockOutside: Boolean = false,
    /** Lying down on the desk (ui/Rest.kt): the clock and the time of the numbers are drawn once, around the cards. */ val resting: Boolean = false,
    /** Which of Lumi's remarks, counted from the one of the hour. */ val turn: Int = 0,
    /** The card's own sign, beside its name. */ val sign: ImageVector = app.clipforge.android.ui.Icons.Overview,
) {
    val w = on.size.width / u
    val h = on.size.height / u
    private val density = Density(u, 1f)

    /** The share of an entrance that starts at [from] and takes [take] of the whole. */
    fun grow(from: Float = 0f, take: Float = 0.6f) = Motion.Out.transform(((t - from) / take).coerceIn(0f, 1f))
    fun wave(seconds: Float, late: Float = 0f) = kotlin.math.sin((clock - late) / seconds * 2 * Math.PI.toFloat())

    private fun layout(s: String, size: Float, weight: FontWeight, width: Float, lines: Int, align: TextAlign): TextLayoutResult = letters.measure(
        s, Type.Body.copy(fontSize = size.sp, lineHeight = (size * if (lines > 1) 1.28f else 1.2f).sp, fontWeight = weight, letterSpacing = (if (size >= 22) -0.03 else -0.01).em, textAlign = align, fontFeatureSettings = "tnum, cv11"),
        TextOverflow.Ellipsis, lines > 1, lines, constraints = Constraints(maxWidth = if (width.isFinite()) max(0, (width * u).roundToInt()) else Constraints.Infinity), density = density,
    )
    fun width(s: String, size: Float, weight: FontWeight = FontWeight.Medium) = layout(s, size, weight, Float.POSITIVE_INFINITY, 1, TextAlign.Start).size.width / u

    /** Text with its top at [y]. [x] is the left, the middle or the right edge, by [align]. Returns its height. */
    fun text(s: String, x: Float, y: Float, size: Float, color: Color = Ink.Primary, weight: FontWeight = FontWeight.Medium, width: Float = Float.POSITIVE_INFINITY, lines: Int = 1, align: TextAlign = TextAlign.Start, alpha: Float = 1f): Float {
        if (s.isEmpty() || width <= 0f) return 0f
        val l = layout(s, size, weight, width, lines, align)
        val left = when (align) { TextAlign.Center -> x * u - l.size.width / 2f; TextAlign.End -> x * u - l.size.width; else -> x * u }
        on.drawText(l, color, Offset(left, y * u), alpha.coerceIn(0f, 1f))
        return l.size.height / u
    }
    /** The largest size, up to [size], at which [s] fits in [width]. */
    fun fit(s: String, size: Float, width: Float, weight: FontWeight = FontWeight.SemiBold): Float { val now = width(s, size, weight); return if (now <= width) size else (size * width / now).coerceAtLeast(9f) }

    fun box(x: Float, y: Float, w: Float, h: Float, r: Float, brush: Brush, alpha: Float = 1f) {
        if (w <= 0f || h <= 0f) return
        on.drawRoundRect(brush, Offset(x * u, y * u), Size(w * u, h * u), CornerRadius(minOf(r, w / 2, h / 2) * u), alpha = alpha.coerceIn(0f, 1f))
    }
    fun box(x: Float, y: Float, w: Float, h: Float, r: Float, color: Color, alpha: Float = 1f) = box(x, y, w, h, r, SolidColor(color), alpha)
    fun dot(x: Float, y: Float, r: Float, color: Color, alpha: Float = 1f) = on.drawCircle(color, r * u, Offset(x * u, y * u), alpha.coerceIn(0f, 1f))
    fun glow(x: Float, y: Float, r: Float, color: Color, alpha: Float) =
        on.drawCircle(Brush.radialGradient(listOf(color.copy(alpha = alpha), color.copy(alpha = alpha * 0.4f), Color.Transparent), Offset(x * u, y * u), r * u), r * u, Offset(x * u, y * u))
    fun line(x1: Float, y1: Float, x2: Float, y2: Float, color: Color, thick: Float = 1f) = on.drawLine(color, Offset(x1 * u, y1 * u), Offset(x2 * u, y2 * u), thick * u, StrokeCap.Round)

    /** A ring from the top, clockwise. [part] of it is filled. */
    fun ring(x: Float, y: Float, r: Float, thick: Float, part: Float, brush: Brush, track: Boolean = true, from: Float = 0f) {
        val at = Offset((x - r) * u, (y - r) * u)
        val size = Size(2 * r * u, 2 * r * u)
        if (track) on.drawArc(Color.White.copy(alpha = 0.10f), 0f, 360f, false, at, size, style = Stroke(thick * u))
        if (part > 0.001f) on.drawArc(brush, -90f + 360f * from, 360f * part.coerceAtMost(1f), false, at, size, style = Stroke(thick * u, cap = StrokeCap.Round))
    }

    fun icon(i: ImageVector, x: Float, y: Float, size: Float, color: Color, alpha: Float = 1f, solid: Boolean = false) = on.translate(x * u, y * u) {
        scale(size * u / 24f, Offset.Zero) { paths(i).forEach { if (solid) drawPath(it, color, alpha); drawPath(it, color, alpha, Stroke(1.9f, cap = StrokeCap.Round, join = StrokeJoin.Round)) } }
    }

    /** A picture filling a rounded box, cut from its middle; a soft stand-in until it is there. */
    fun picture(key: String?, x: Float, y: Float, w: Float, h: Float, r: Float, alpha: Float = 1f) {
        val shape = Path().apply { addRoundRect(RoundRect(Rect(x * u, y * u, (x + w) * u, (y + h) * u), CornerRadius(r * u))) }
        val image = key?.let(art)
        if (image == null) {
            on.drawPath(shape, Brush.linearGradient(listOf(accent.deep.copy(alpha = 0.55f), accent.color.copy(alpha = 0.22f)), Offset(x * u, y * u), Offset((x + w) * u, (y + h) * u)), alpha)
            icon(app.clipforge.android.ui.Icons.Film, x + w / 2 - 9f, y + h / 2 - 9f, 18f, Color.White, 0.5f * alpha)
            return
        }
        val fill = max(w * u / image.width, h * u / image.height)
        val cut = IntSize((w * u / fill).roundToInt().coerceIn(1, image.width), (h * u / fill).roundToInt().coerceIn(1, image.height))
        on.clipPath(shape) {
            drawImage(image, IntOffset((image.width - cut.width) / 2, (image.height - cut.height) / 2), cut, IntOffset((x * u).roundToInt(), (y * u).roundToInt()), IntSize((w * u).roundToInt() + 1, (h * u).roundToInt() + 1), alpha, filterQuality = FilterQuality.Medium)
        }
        on.drawPath(shape, Color.White.copy(alpha = 0.12f * alpha), style = Stroke(1f * u))
    }

    fun lumi(x: Float, y: Float, size: Float, mood: Mood) = on.translate(x * u, y * u) { lumiAt(mood, clock, size * u) }

    /** Values as a soft curve over a fading floor, filling the box. Drawn from the left as the card comes in. */
    fun area(values: List<Double>, x: Float, y: Float, w: Float, h: Float, color: Color, thick: Float = 2.4f, floor: Boolean = true, top: Double = values.maxOrNull() ?: 0.0, alpha: Float = 1f, come: Float = grow(0.1f, 0.9f)) {
        if (values.size < 2 || w <= 0f || h <= 0f) return
        val high = top.coerceAtLeast(1.0)
        fun px(i: Int) = (x + w * i / (values.size - 1)) * u
        fun py(v: Double) = (y + h - (v / high).toFloat().coerceIn(0f, 1f) * h) * u
        val curve = Path().apply {
            moveTo(px(0), py(values[0]))
            for (i in 1 until values.size) { val mid = (px(i - 1) + px(i)) / 2; cubicTo(mid, py(values[i - 1]), mid, py(values[i]), px(i), py(values[i])) }
        }
        val seen = Path().apply { addRect(Rect((x - 6) * u, (y - 12) * u, (x + w * come + if (come >= 1f) 6 else 0) * u, (y + h + 40) * u)) }
        on.clipPath(seen) {
            if (floor) drawPath(Path().apply { addPath(curve); lineTo(px(values.size - 1), (y + h + 30) * u); lineTo(px(0), (y + h + 30) * u); close() }, Brush.verticalGradient(listOf(color.copy(alpha = 0.42f * alpha), color.copy(alpha = 0.02f)), y * u, (y + h) * u))
            drawPath(curve, color, alpha, Stroke(thick * u, cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
        if (floor && come >= 1f) {
            dot(x + w, y + h - (values.last() / high).toFloat().coerceIn(0f, 1f) * h, 8f + 1.5f * wave(2.4f), color, 0.22f)
            dot(x + w, y + h - (values.last() / high).toFloat().coerceIn(0f, 1f) * h, 3.6f, Color.White)
        }
    }

    /** Vertical bars, the last (or [bright]) in full colour. */
    fun bars(values: List<Double>, x: Float, y: Float, w: Float, h: Float, bright: Int = values.lastIndex, gap: Float = 0.34f, color: (Int) -> Color = { accent.color }) {
        if (values.isEmpty()) return
        val high = values.max().coerceAtLeast(1.0)
        val step = w / values.size
        values.forEachIndexed { i, v ->
            val tall = (3f + (h - 3f) * (v / high).toFloat()) * grow(0.04f + 0.4f * i / values.size, 0.5f).coerceAtLeast(0.02f)
            val wide = (step * (1 - gap)).coerceAtMost(26f)
            box(x + step * i + (step - wide) / 2, y + h - tall, wide, tall, wide * 0.32f, if (v <= 0) Color.White.copy(alpha = 0.12f) else color(i), if (i == bright || bright < 0 || v <= 0) 1f else 0.42f)
        }
    }
}
