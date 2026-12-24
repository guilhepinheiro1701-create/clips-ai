/** Captions drawn on the phone as the export burns them in: same files, same sizes, same words lit. */
package app.clipforge.android.ui

import android.content.res.AssetManager
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import app.clipforge.android.data.*
import kotlinx.serialization.json.JsonObject

/** A font's "em" against the height the export gives it (CAPTION_FONTS in the site). Filled from the server's list. */
val LocalFontRatios = staticCompositionLocalOf { mapOf("Inter" to 0.8265, "Montserrat" to 0.6402, "Anton" to 0.5769) }

private val Files = mapOf(
    "Inter" to listOf(400 to "Inter-Regular", 500 to "Inter-Medium", 600 to "Inter-SemiBold", 700 to "Inter-Bold", 800 to "Inter-ExtraBold", 900 to "Inter-Black"),
    "Montserrat" to listOf(700 to "Montserrat-Bold", 800 to "Montserrat-ExtraBold", 900 to "Montserrat-Black"), "Poppins" to listOf(700 to "Poppins-Bold", 900 to "Poppins-Black"),
    "Anton" to listOf(400 to "Anton-Regular"), "Bebas Neue" to listOf(400 to "BebasNeue-Regular"), "Archivo Black" to listOf(400 to "ArchivoBlack-Regular"),
    "Luckiest Guy" to listOf(400 to "LuckiestGuy-Regular"), "Permanent Marker" to listOf(400 to "PermanentMarker-Regular"),
)
private val loaded = HashMap<String, FontFamily>()

/** The family by its name in a caption style. Windows' own fonts have no file here: the nearest of Android's stands in. */
fun captionFont(assets: AssetManager, name: String?): FontFamily = loaded.getOrPut(name.orEmpty()) {
    Files[name]?.map { (weight, file) -> Font("captions/$file.ttf", assets, FontWeight(weight)) }?.let { FontFamily(it) }
        ?: when (name) { "Georgia" -> FontFamily.Serif; "Courier New" -> FontFamily.Monospace; else -> FontFamily.SansSerif }
}

/** Fill a frame of [aspect] with the caption showing at [time]. */
@Composable
fun CaptionArt(cues: List<JsonObject>, style: JsonObject, time: Double, height: Dp, modifier: Modifier = Modifier, aspect: String = "9:16") {
    val cue = remember(cues, time) { cues.cueAt(time) } ?: return
    val words = remember(cue) { cue.cueWords() }
    val density = LocalDensity.current
    val scale = with(density) { height.toPx() } / canvasOf(aspect).second
    val mode = style.str("animation").orEmpty()
    val active = if (mode in setOf("karaoke", "active-word", "word-by-word")) activeWord(words, time, mode) else -1
    if (mode == "word-by-word" && active < 0) return
    val strong = remember(cue) { (cue["emphasis"] as? kotlinx.serialization.json.JsonArray).orEmpty().mapNotNull { (it as? kotlinx.serialization.json.JsonPrimitive)?.content?.toIntOrNull() }.toSet() }
    val case = style.str("textCase")
    val shown = words.mapIndexed { i, w -> textCase(w.text, case).let { if (i in strong && style.flag("uppercaseKeywords") == true) it.uppercase() else it } }
    val lines = wrapText(shown.joinToString(" "), (style.num("maxCharsPerLine") ?: 24.0).toInt(), (style.num("maxLines") ?: 2.0).toInt())
    val rows = buildList {
        var at = 0
        lines.forEachIndexed { n, line ->
            val size = if (n == lines.lastIndex) shown.size - at else line.split(' ').count { it.isNotEmpty() }
            add((at until minOf(shown.size, at + size)).toList())
            at += size
        }
    }
    val bright = hexColor(style.str("highlightColor"))
    val family = style.str("fontFamily") ?: "Inter"
    val ratio = LocalFontRatios.current[family] ?: 0.86
    val px = ((style.num("fontSize") ?: 64.0) * scale).toFloat()
    val size = with(density) { px.toSp() }
    val boxed = (style.num("backgroundOpacity") ?: 0.0) > 0
    val stroke = if (boxed) 0f else ((style.num("strokeWidth") ?: 0.0) * scale).toFloat()
    val blur = ((style.num("shadowBlur") ?: 0.0) * scale).toFloat()
    val off = ((style.num("shadowOffset") ?: 0.0) * scale).toFloat()
    val base = TextStyle(
        fontFamily = captionFont(LocalContext.current.assets, family), fontSize = size, fontWeight = FontWeight((style.num("fontWeight") ?: 700.0).toInt().coerceIn(100, 900)),
        letterSpacing = with(density) { ((style.num("letterSpacing") ?: 0.0) * scale).toFloat().toSp() }, lineHeight = (1 / ratio).em, textAlign = TextAlign.Center,
        lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None),
    )
    val margin = height * (style.num("marginY") ?: 0.16).toFloat()
    val place = style.str("position")
    Box(modifier.fillMaxWidth().height(height).clipToBounds().clearAndSetSemantics {}, when (place) { "top" -> Alignment.TopCenter; "center" -> Alignment.Center; else -> Alignment.BottomCenter }) {
        val pad = with(density) { (Math.round((style.num("fontSize") ?: 64.0) * 0.2) * scale).toFloat().toDp() }
        Column(
            Modifier.padding(top = if (place == "top") margin else 0.dp, bottom = if (place != "top" && place != "center") margin else 0.dp).fillMaxWidth(0.88f).wrapContentWidth()
                .then(if (boxed) Modifier.background(hexColor(style.str("backgroundColor")).copy(alpha = (style.num("backgroundOpacity") ?: 0.0).toFloat().coerceIn(0f, 1f))).padding(pad) else Modifier),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            rows.forEach { row ->
                if (mode == "word-by-word" && active !in row) return@forEach
                val shownRow = if (mode == "word-by-word") listOf(active) else row
                fun text(tint: Boolean) = buildAnnotatedString {
                    shownRow.forEachIndexed { n, i ->
                        val lit = (i in strong && style.flag("highlightKeywords") == true && mode != "karaoke" && mode != "active-word") || (active >= 0 && (if (mode == "karaoke") i <= active else i == active))
                        if (lit && tint) withStyle(SpanStyle(color = bright)) { append(shown[i]) } else append(shown[i])
                        if (n < shownRow.lastIndex) append(' ')
                    }
                }
                Box {
                    // Behind the letters, the outline and the shadow; the letters on top cover its inner half.
                    val behind = Shadow(hexColor(style.str("shadowColor")), Offset(off, off), blur.coerceAtLeast(0.01f)).takeIf { blur > 0 && !boxed }
                    if (stroke > 0.05f) Text(text(false), color = hexColor(style.str("strokeColor")), style = base.copy(drawStyle = Stroke(stroke * 2, join = StrokeJoin.Round), shadow = behind))
                    Text(text(true), color = hexColor(style.str("color")), style = if (stroke > 0.05f) base else base.copy(shadow = behind))
                }
            }
        }
    }
}
