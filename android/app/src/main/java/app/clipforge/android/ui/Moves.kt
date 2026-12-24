/** Small movements shared by every page: things arrive in turn, numbers count, bars grow. Each runs once and stops. */
package app.clipforge.android.ui

import androidx.compose.animation.core.*
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp

/** From 0 to 1 when the page opens. Quicker the next times the owner comes back to it. */
@Composable
fun arrival(): State<Float> {
    var before by rememberSaveable { mutableStateOf(false) }
    val quick = remember { before }
    val t = remember { Animatable(0f) }
    LaunchedEffect(Unit) { before = true; t.animateTo(1f, tween(if (quick) 420 else 900, easing = LinearEasing)) }
    return t.asState()
}
/** The share of [t] that belongs to the thing in place [i]: each starts a little after the one before. */
fun turnOf(t: Float, i: Int): Float = Motion.Out.transform(((t - 0.07f * i.coerceAtMost(7)) / 0.5f).coerceIn(0f, 1f))

/** A number on its way to [value]: from zero the first time, then from what it was. */
@Composable
fun counted(value: Double): Double {
    val way = remember { Animatable(0f) }
    var from by remember { mutableDoubleStateOf(0.0) }
    var to by remember { mutableDoubleStateOf(value) }
    LaunchedEffect(value) {
        if (way.value > 0f) { from = from + (to - from) * way.value; to = value; way.snapTo(0f) }
        way.animateTo(1f, tween(1100, easing = Motion.Out))
    }
    return if (way.value >= 1f) to else from + (to - from) * way.value
}

/** How much of a bar is there, 0 to 1. The one in place [i] starts after the ones before. */
@Composable
fun grown(i: Int = 0): Float {
    val t = remember { Animatable(0f) }
    LaunchedEffect(Unit) { t.animateTo(1f, tween(800, 80 + 55 * i.coerceAtMost(12), Motion.Out)) }
    return t.value
}

/** A chart drawn from left to right: only the first [part] of it shows. */
fun Modifier.drawnTo(part: Float) = drawWithContent { clipRect(right = size.width * part + 4f, top = -size.height, bottom = size.height * 2) { this@drawWithContent.drawContent() } }

/** Swings like a bell each time [times] changes to something above zero. */
@Composable
fun Modifier.swing(times: Int): Modifier {
    val turn = remember { Animatable(0f) }
    LaunchedEffect(times) { if (times > 0) turn.animateTo(0f, keyframes { durationMillis = 1100; 0f at 0; 16f at 120; -13f at 290; 9f at 460; -6f at 640; 3f at 830 }) }
    return graphicsLayer { rotationZ = turn.value; transformOrigin = TransformOrigin(0.5f, 0.1f) }
}

/** The shape of a page while its first answer comes. */
@Composable
fun Skeleton(modifier: Modifier = Modifier) {
    val at by rememberInfiniteTransition(label = "sheen").animateFloat(-0.6f, 1.6f, infiniteRepeatable(tween(1500, easing = LinearEasing)), "sheen")
    Column(modifier.fillMaxWidth().padding(top = 12.dp), Arrangement.spacedBy(12.dp)) {
        listOf(150, 96, 210, 120).forEach { h ->
            Box(Modifier.fillMaxWidth().height(h.dp).clip(Shapes.Pane).background(Color.White.copy(alpha = 0.05f)).drawBehind {
                drawRect(Brush.linearGradient(listOf(Color.Transparent, Color.White.copy(alpha = 0.07f), Color.Transparent), Offset(size.width * (at - 0.4f), 0f), Offset(size.width * (at + 0.4f), size.height)))
            })
        }
    }
}
