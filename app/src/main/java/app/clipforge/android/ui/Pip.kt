/** Pip, ClipForge's play mark with a face, and the small glossy icons made of the same stuff. */
package app.clipforge.android.ui

import androidx.compose.animation.core.*
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.PaintingStyle
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathOperation
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.asAndroidPath
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

@Composable
fun Pip(size: Dp, modifier: Modifier = Modifier, accent: Accent = LocalAccent.current) {
    val blink by rememberInfiniteTransition(label = "pip").animateFloat(
        1f, 1f, infiniteRepeatable(keyframes { durationMillis = 4600; 1f at 4300; 0.08f at 4400; 1f at 4520 }), label = "blink",
    )
    Canvas(modifier.size(size)) { pip(accent, blink) }
}

private fun DrawScope.pip(accent: Accent, blink: Float) {
    val s = size.minDimension
    fun at(x: Float, y: Float) = Offset(s * x, s * y)
    // A play triangle so round it is nearly a pebble: the outline does the rounding.
    val body = Path().apply { moveTo(s * 0.30f, s * 0.27f); lineTo(s * 0.30f, s * 0.73f); lineTo(s * 0.71f, s * 0.50f); close() }
    val outline = Path()
    Paint().apply { style = PaintingStyle.Stroke; strokeWidth = s * 0.36f; strokeJoin = StrokeJoin.Round }
        .asFrameworkPaint().getFillPath(body.asAndroidPath(), outline.asAndroidPath())
    val whole = Path.combine(PathOperation.Union, body, outline)
    drawPath(whole, Brush.verticalGradient(0f to accent.light, 0.42f to accent.color, 1f to accent.deep, startY = s * 0.09f, endY = s * 0.91f))
    drawPath(whole, Brush.radialGradient(0.72f to Color.Transparent, 1f to accent.deep.copy(alpha = 0.55f), center = at(0.40f, 0.40f), radius = s * 0.60f))
    drawPath(whole, Brush.radialGradient(0f to Color.White.copy(alpha = 0.50f), 1f to Color.Transparent, center = at(0.27f, 0.20f), radius = s * 0.36f))

    val eye = Size(s * 0.085f, s * 0.15f)
    listOf(0.33f, 0.53f).forEach { x ->
        val open = eye.height * blink
        drawOval(Color(0xFF15131C), Offset(s * x - eye.width / 2, s * 0.47f - open / 2), Size(eye.width, open))
        if (blink > 0.7f) drawCircle(Color.White.copy(alpha = 0.92f), s * 0.017f, at(x + 0.012f, 0.43f))
    }
}

/** A glossy app-icon chip. */
@Composable
fun Gem(icon: ImageVector, size: Dp = 46.dp, accent: Accent = LocalAccent.current) {
    val shape = RoundedCornerShape(size * 0.3f)
    Box(
        Modifier.size(size).background(Brush.verticalGradient(listOf(accent.color, accent.deep)), shape)
            .border(1.dp, Brush.verticalGradient(listOf(Color.White.copy(alpha = 0.42f), Color.White.copy(alpha = 0.04f))), shape),
        Alignment.Center,
    ) { Icon(icon, null, Modifier.size(size * 0.5f), Color.White) }
}
