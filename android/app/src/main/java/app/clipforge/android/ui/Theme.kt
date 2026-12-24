package app.clipforge.android.ui

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.spring
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.LocalTextSelectionColors
import androidx.compose.foundation.text.selection.TextSelectionColors
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.colorspace.ColorSpaces
import androidx.compose.ui.text.PlatformTextStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.clipforge.android.R
import kotlin.math.cos
import kotlin.math.sin

/** White ink on near-black. Colour comes from the [Accent] of the place, the clips, and a few signals. */
object Ink {
    val Primary = Color.White.copy(alpha = 0.95f)
    val Secondary = Color.White.copy(alpha = 0.70f)
    val Tertiary = Color.White.copy(alpha = 0.54f)
    val Night = Color(0xFF0B0B0C)
    val Raised = Color(0xFF161618)

    val Violet = Color(0xFF9D86FF)
    val Cyan = Color(0xFF4FDCF2)
    val Good = Color(0xFF6BE3A4)
    val Warn = Color(0xFFFFC46B)
    val Bad = Color(0xFFFF8A85)
}

internal fun oklch(light: Float, chroma: Float, hue: Float): Color {
    val turn = Math.toRadians(hue.toDouble())
    return Color(light, (chroma * cos(turn)).toFloat(), (chroma * sin(turn)).toFloat(), 1f, ColorSpaces.Oklab).convert(ColorSpaces.Srgb)
}

/** One hue, in the steps the app draws with. OKLCH keeps every hue equally bright, so dark ink reads on all of them. */
@Immutable
data class Accent(val hue: Float) {
    val color = oklch(0.74f, 0.15f, hue)
    val light = oklch(0.84f, 0.10f, hue)
    val deep = oklch(0.53f, 0.19f, hue)
    val soft = color.copy(alpha = 0.15f)

    companion object {
        val Home = Accent(285f)
        private val wheel = listOf(278f, 252f, 225f, 195f, 158f, 130f, 78f, 52f, 28f, 8f, 345f, 308f).map(::Accent)

        /** A project keeps its colour wherever it or its clips appear. */
        fun of(projectId: String) = wheel[Math.floorMod(projectId.hashCode(), wheel.size)]
    }
}

val LocalAccent = staticCompositionLocalOf { Accent.Home }

private val Inter = FontFamily(
    Font(R.font.inter_regular, FontWeight.Normal),
    Font(R.font.inter_medium, FontWeight.Medium),
    Font(R.font.inter_semibold, FontWeight.SemiBold),
    Font(R.font.inter_bold, FontWeight.Bold),
)

private fun type(size: Int, line: Int, weight: FontWeight, tracking: Double, figures: String = "cv11, ss03") = TextStyle(
    fontFamily = Inter, fontSize = size.sp, lineHeight = line.sp, fontWeight = weight, letterSpacing = tracking.em,
    fontFeatureSettings = figures, platformStyle = PlatformTextStyle(includeFontPadding = false),
    lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None),
)

object Type {
    val Large = type(30, 36, FontWeight.SemiBold, -0.028)
    val Title = type(22, 28, FontWeight.SemiBold, -0.02)
    val Headline = type(17, 23, FontWeight.SemiBold, -0.015)
    val Body = type(16, 24, FontWeight.Normal, -0.011)
    val Subhead = type(15, 21, FontWeight.Medium, -0.01)
    val Footnote = type(13, 18, FontWeight.Medium, -0.004)
    val Caption = type(12, 16, FontWeight.Medium, 0.0, "tnum, cv11")
}

object Shapes {
    val Pane = RoundedCornerShape(26.dp)
    val Inner = RoundedCornerShape(20.dp)
    val Small = RoundedCornerShape(14.dp)
    val Pill = RoundedCornerShape(percent = 50)
}

object Motion {
    val Out = CubicBezierEasing(0.16f, 1f, 0.3f, 1f)
    fun <T> settle() = spring<T>(dampingRatio = 0.86f, stiffness = 380f)
    fun <T> press() = spring<T>(dampingRatio = 0.7f, stiffness = 900f)
}

@Composable
fun ClipForgeTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = darkColorScheme(primary = Accent.Home.color, surface = Ink.Night, background = Ink.Night)) {
        CompositionLocalProvider(
            LocalContentColor provides Ink.Primary,
            LocalTextStyle provides Type.Body,
            LocalTextSelectionColors provides TextSelectionColors(Color.White, Ink.Violet.copy(alpha = 0.45f)),
            content = content,
        )
    }
}
