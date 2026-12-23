/** A stack of full-screen cards: push the front one aside and the next, already waiting under it, comes up. */
package app.clipforge.android.ui

import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.spring
import androidx.compose.foundation.MutatePriority
import androidx.compose.foundation.MutatorMutex
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import kotlin.math.abs
import kotlin.math.sign

/** What the card says as it leaves. */
class Stamp(val word: String, val color: Color)

private val Skipped = Stamp("Pular", Color.White)

@Stable
class Deck(start: Int = 0) {
    var index by mutableIntStateOf(start); internal set
    /** Where the stack is between cards: -1 the front card is gone, 1 the one before is back on top, 0 at rest. */
    internal var at by mutableFloatStateOf(0f)
    internal var stamp by mutableStateOf(Skipped)
    internal var size = 0
    private var heading = 0
    private val turn = MutatorMutex()

    fun has(step: Int) = index + step in 0 until size

    /** Move by one card. [speed] is the finger's, in screens a second. */
    suspend fun go(step: Int, speed: Float = 0f, stamp: Stamp? = null) {
        land()
        if (!has(step)) return settle()
        this.stamp = stamp ?: Skipped
        turn.mutate {
            heading = step
            animate(at, -step.toFloat(), speed, spring(Spring.DampingRatioNoBouncy, 190f, 0.002f)) { v, _ -> at = v }
            land()
        }
    }

    /** A move cut short by the next one still counts. */
    private fun land() {
        if (heading == 0) return
        index += heading
        at = (at + heading).let { if (abs(it) < 0.01f) 0f else it }
        heading = 0
    }

    suspend fun settle(speed: Float = 0f) = turn.mutate { animate(at, 0f, speed, spring(0.72f, 320f, 0.001f)) { v, _ -> at = v } }

    internal suspend fun hold() = turn.mutate(MutatePriority.UserInput) { land(); stamp = Skipped }

    internal fun drag(by: Float) {
        val open = has(if (at + by < 0f) 1 else -1)
        at = (at + if (open) by else by * 0.22f).coerceIn(-1f, 1f)
    }

    internal suspend fun release(speed: Float) {
        val step = -sign(at).toInt()
        val flung = abs(speed) > 0.9f && sign(speed) == sign(at)
        if (step != 0 && has(step) && (flung || abs(at) > 0.3f)) go(step, speed) else settle(speed)
    }

    /** Show, once, that the card moves. */
    suspend fun peek() {
        turn.mutate { animate(0f, -0.13f, animationSpec = spring(0.8f, 160f)) { v, _ -> at = v } }
        settle()
    }

    companion object { val Saver = listSaver<Deck, Int>({ listOf(it.index) }, { Deck(it[0]) }) }
}

@Composable
fun rememberDeck(start: Int) = rememberSaveable(saver = Deck.Saver) { Deck(start) }

@Composable
fun DeckView(deck: Deck, keys: List<String>, modifier: Modifier = Modifier, card: @Composable (index: Int, front: Boolean) -> Unit) {
    deck.size = keys.size
    val haptics = LocalHapticFeedback.current
    var width by remember { mutableIntStateOf(1) }
    val past by remember(deck) { derivedStateOf { abs(deck.at) > 0.3f } }
    val moving by remember(deck) { derivedStateOf { deck.at != 0f } }
    val back by remember(deck) { derivedStateOf { deck.at > 0f } }
    LaunchedEffect(past) { if (past) haptics.performHapticFeedback(HapticFeedbackType.GestureThresholdActivate) }

    Box(
        modifier.fillMaxSize().onSizeChanged { width = it.width.coerceAtLeast(1) }.draggable(
            rememberDraggableState { deck.drag(it / width) }, Orientation.Horizontal,
            onDragStarted = { deck.hold() }, onDragStopped = { deck.release(it / width) },
        ),
    ) {
        for (i in listOf(deck.index + 1, deck.index, deck.index - 1)) {
            if (i !in keys.indices || (i < deck.index && !back)) continue
            val rel = i - deck.index
            key(keys[i]) {
                val shape = if (moving) RoundedCornerShape(38.dp) else RectangleShape
                Box(
                    Modifier.fillMaxSize().zIndex(-rel.toFloat()).graphicsLayer {
                        val pos = rel + deck.at
                        if (pos < 0f) {
                            // On its way out: aside, tipping over from the bottom, like a card off a stack.
                            transformOrigin = TransformOrigin(0.5f, 1f)
                            translationX = pos * size.width * 1.2f
                            translationY = pos * pos * 26.dp.toPx()
                            rotationZ = pos * 11f
                            shadowElevation = 28.dp.toPx()
                        } else {
                            // Waiting underneath: a little smaller and lower, rising as the one above leaves.
                            val scale = 1f - 0.085f * pos.coerceAtMost(1f)
                            scaleX = scale; scaleY = scale
                            translationY = pos * 22.dp.toPx()
                            alpha = if (pos >= 1f) 0f else 1f
                        }
                        this.shape = shape
                        clip = moving
                    }.then(if (rel == 0) Modifier else Modifier.clearAndSetSemantics {}),
                ) {
                    Wallpaper()
                    card(i, rel == 0)
                    if (moving) Box(
                        Modifier.fillMaxSize().border(1.dp, Color.White.copy(alpha = 0.13f), shape)
                            .drawBehind { drawRect(Color.Black, alpha = 0.6f * (rel + deck.at).coerceIn(0f, 1f)) },
                    )
                    if (rel == 0 && moving && !back) Box(
                        Modifier.align(Alignment.TopEnd).safeDrawingPadding().padding(top = 74.dp, end = 26.dp).graphicsLayer {
                            alpha = (-deck.at / 0.3f).coerceIn(0f, 1f)
                            rotationZ = 9f
                            val s = 0.8f + 0.2f * alpha
                            scaleX = s; scaleY = s
                        }.border(2.5.dp, deck.stamp.color, Shapes.Small).padding(horizontal = 18.dp, vertical = 8.dp),
                    ) { Text(deck.stamp.word, style = Type.Title, color = deck.stamp.color) }
                }
            }
        }
    }
}
