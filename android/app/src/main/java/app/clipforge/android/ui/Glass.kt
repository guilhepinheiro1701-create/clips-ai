/** The material: a dark room with one coloured light, and panes of glass that catch it. */
package app.clipforge.android.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.HazeStyle
import dev.chrisbanes.haze.HazeTint
import dev.chrisbanes.haze.hazeEffect
import dev.chrisbanes.haze.hazeSource

/**
 * What a floating pane blurs: everything drawn under it. Null inside that very area ([Blurred]): a pane cannot blur
 * the picture it is part of. Asked to, the graphics card draws a layer that holds itself, for ever, and the app
 * dies without a Kotlin error.
 */
val LocalBackdrop = staticCompositionLocalOf<HazeState?> { null }

/** Content that panes outside it may blur, and panes inside it never do. */
@Composable
fun Blurred(state: HazeState, modifier: Modifier = Modifier, content: @Composable BoxScope.() -> Unit) =
    Box(modifier.hazeSource(state)) { CompositionLocalProvider(LocalBackdrop provides null) { content() } }

/** Whose light the room is in. The screen in front sets it; the wallpaper, the dock and the sheets follow. */
val LocalLight = staticCompositionLocalOf<MutableState<Accent>> { error("No light") }

/** A screen, in its own colour. */
@Composable
fun Lit(accent: Accent, on: Boolean = true, content: @Composable () -> Unit) {
    val light = LocalLight.current
    LaunchedEffect(accent, on) { if (on) light.value = accent }
    CompositionLocalProvider(LocalAccent provides accent, content = content)
}

/** Near-black, with one light above the screen and its faint return from below, so glass has something to catch. */
@Composable
fun Wallpaper(modifier: Modifier = Modifier) {
    val color by animateColorAsState(LocalLight.current.value.deep, tween(700), label = "light")
    Box(
        modifier.fillMaxSize().drawBehind {
            drawRect(Ink.Night)
            glow(color, 0.46f, Offset(size.width * 0.5f, size.height * 0.04f), size.width * 1.05f)
            glow(color, 0.17f, Offset(size.width * 0.5f, size.height * 1.04f), size.width * 0.9f)
        },
    )
}

fun DrawScope.glow(color: Color, strength: Float, center: Offset, reach: Float) {
    // Eased stops: a plain two-stop fade shows its edge and bands on a dark screen.
    drawCircle(
        Brush.radialGradient(
            0f to color.copy(alpha = strength), 0.25f to color.copy(alpha = strength * 0.72f), 0.5f to color.copy(alpha = strength * 0.34f),
            0.75f to color.copy(alpha = strength * 0.09f), 1f to color.copy(alpha = 0f),
            center = center, radius = reach,
        ),
        radius = reach, center = center,
    )
}

private val Edge = Brush.verticalGradient(
    0f to Color.White.copy(alpha = 0.17f), 0.4f to Color.White.copy(alpha = 0.07f), 1f to Color.White.copy(alpha = 0.05f),
)
private val Sheen = Brush.verticalGradient(listOf(Color.White.copy(alpha = 0.085f), Color.White.copy(alpha = 0.05f)))

/**
 * A resting pane. The wallpaper under it is already soft, so this is tint and a lit top edge alone: a real blur
 * would look the same here and cost a pass per card at 120 Hz.
 */
fun Modifier.glass(shape: Shape = Shapes.Pane) = clip(shape).background(Sheen).border(0.75.dp, Edge, shape)

/** A field, a track or a group inside a pane or a sheet. */
fun Modifier.well(shape: Shape = Shapes.Inner) = clip(shape).background(Color.White.copy(alpha = 0.06f))

/** The one solid control: the thing to press. */
@Composable
fun Modifier.solid(shape: Shape = Shapes.Pill) = clip(shape).background(LocalAccent.current.color)

private val Floating = HazeStyle(
    backgroundColor = Ink.Night,
    tints = listOf(HazeTint(Ink.Raised.copy(alpha = 0.66f)), HazeTint(Color.White.copy(alpha = 0.035f))),
    blurRadius = 32.dp, noiseFactor = 0.03f, fallbackTint = HazeTint(Ink.Raised),
)

/**
 * A pane that floats over moving content, and truly blurs it. Panes sit inside larger blurred areas (a sheet
 * blurs the dock too); left alone, haze refuses to draw those.
 */
fun Modifier.floatingGlass(backdrop: HazeState?, shape: Shape) = clip(shape)
    .then(if (backdrop == null) Modifier.background(Ink.Raised.copy(alpha = 0.96f)) else Modifier.hazeEffect(backdrop, Floating) { canDrawArea = { true } })
    .border(0.75.dp, Edge, shape)

/** Pressing sinks the thing pressed, at once, and springs back. */
fun Modifier.pressable(enabled: Boolean = true, label: String? = null, role: Role = Role.Button, sink: Float = 0.97f, onClick: () -> Unit) = composed {
    val touch = remember { MutableInteractionSource() }
    val pressed by touch.collectIsPressedAsState()
    val haptics = LocalHapticFeedback.current
    val scale by animateFloatAsState(if (pressed) sink else 1f, Motion.press(), label = "press")
    graphicsLayer { scaleX = scale; scaleY = scale }.clickable(touch, null, enabled, label, role) {
        haptics.performHapticFeedback(HapticFeedbackType.ContextClick)
        onClick()
    }
}
