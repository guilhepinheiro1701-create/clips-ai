/** Bottom sheets of floating glass. Drawn in the app's own window, so they can blur what is behind them. */
package app.clipforge.android.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeState
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

class SheetHost {
    internal var title by mutableStateOf("")
    internal var content by mutableStateOf<(@Composable ColumnScope.() -> Unit)?>(null)
    internal var open by mutableStateOf(false)

    fun show(title: String, content: @Composable ColumnScope.() -> Unit) {
        this.title = title
        this.content = content
        open = true
    }

    fun hide() { open = false }

    /** Sheets sit above the navigation, so the signed-in app lends them its way to a screen. */
    internal var goTo: (String) -> Unit = {}

    /** Ask before something that can't be taken back. */
    fun confirm(title: String, text: String, action: String, look: Look = Look.Solid, onConfirm: () -> Unit) = show(title) {
        Text(text, Modifier.padding(horizontal = 4.dp), style = Type.Body, color = Ink.Secondary)
        Spacer(Modifier.height(8.dp))
        GlassButton(action, Modifier.fillMaxWidth(), look) { hide(); onConfirm() }
        GlassButton("Agora não", Modifier.fillMaxWidth()) { hide() }
    }
}

val LocalSheets = staticCompositionLocalOf<SheetHost> { error("No sheet host") }

@Composable
fun SheetLayer(host: SheetHost, backdrop: HazeState) {
    val content = host.content ?: return
    val away = remember { Animatable(1f) } // 0 resting, 1 off the screen
    var height by remember { mutableIntStateOf(1) }
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current

    LaunchedEffect(host.open) {
        if (host.open) {
            away.animateTo(0f, Motion.settle())
        } else {
            focus.clearFocus()
            away.animateTo(1f, Motion.settle())
            host.content = null
        }
    }
    BackHandler(host.open) { host.hide() }

    fun drag(delta: Float) { scope.launch { away.snapTo((away.value + delta / height).coerceAtLeast(0f)) } }
    fun release(velocity: Float) {
        if (away.value > 0.28f || (velocity > 1400f && away.value > 0.02f)) host.hide()
        else scope.launch { away.animateTo(0f, Motion.settle()) }
    }
    val scrollToDismiss = remember {
        object : NestedScrollConnection {
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                if (available.y >= 0 || away.value <= 0f) return Offset.Zero
                drag(available.y)
                return Offset(0f, available.y)
            }

            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
                if (available.y <= 0 || source != NestedScrollSource.UserInput) return Offset.Zero
                drag(available.y)
                return Offset(0f, available.y)
            }

            override suspend fun onPreFling(available: Velocity): Velocity {
                if (away.value <= 0f) return Velocity.Zero
                release(available.y)
                return available
            }
        }
    }

    Box(Modifier.fillMaxSize()) {
        Box(
            Modifier.fillMaxSize().drawBehind { drawRect(Color.Black, alpha = 0.48f * (1f - away.value).coerceIn(0f, 1f)) }
                .pointerInput(Unit) { detectTapGestures { host.hide() } },
        )
        Column(
            Modifier.align(Alignment.BottomCenter).widthIn(max = 640.dp).fillMaxWidth()
                .windowInsetsPadding(WindowInsets.statusBars).padding(top = if (isWide()) 6.dp else 24.dp)
                .onSizeChanged { height = it.height.coerceAtLeast(1) }
                .offset { IntOffset(0, (away.value * height).roundToInt()) }
                .floatingGlass(backdrop, RoundedCornerShape(topStart = 36.dp, topEnd = 36.dp))
                .background(Ink.Raised.copy(alpha = 0.45f)) // a bright button behind must not show through the ones in front
                .pointerInput(Unit) { detectTapGestures { focus.clearFocus() } }
                .semantics { paneTitle = host.title },
        ) {
            Column(Modifier.fillMaxWidth().draggable(rememberDraggableState(::drag), Orientation.Vertical, onDragStopped = { release(it) })) {
                Box(Modifier.align(Alignment.CenterHorizontally).padding(top = 10.dp).size(36.dp, 5.dp).clip(Shapes.Pill).background(Color.White.copy(alpha = 0.28f)))
                Row(Modifier.padding(start = 24.dp, end = 16.dp, top = 8.dp, bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(host.title, Modifier.weight(1f).semantics { heading() }, style = Type.Title)
                    Box(Modifier.pressable(sink = 0.88f) { host.hide() }.size(48.dp).padding(6.dp).well(Shapes.Pill), Alignment.Center) {
                        Icon(Icons.Close, "Fechar", Modifier.size(17.dp), Ink.Secondary)
                    }
                }
            }
            Column(
                Modifier.weight(1f, fill = false).nestedScroll(scrollToDismiss).verticalScroll(rememberScrollState())
                    .windowInsetsPadding(WindowInsets.navigationBars.union(WindowInsets.ime)).padding(start = 20.dp, end = 20.dp, bottom = 20.dp),
                Arrangement.spacedBy(12.dp), content = content,
            )
        }
    }
}
