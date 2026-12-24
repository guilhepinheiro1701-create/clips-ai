/** The small parts every screen is made of. */
package app.clipforge.android.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.*
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import app.clipforge.android.AppModel
import app.clipforge.android.Notice
import app.clipforge.android.data.Api
import app.clipforge.android.data.Post
import app.clipforge.android.data.PostKind
import app.clipforge.android.data.kind
import coil3.compose.AsyncImage
import kotlinx.coroutines.delay
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

val LocalApp = staticCompositionLocalOf<AppModel> { error("No model") }
val LocalApi = staticCompositionLocalOf<Api> { error("No server") }

// --- Words ------------------------------------------------------------------

/** Dates read in Portuguese: "sex. 26 dez.", "dezembro 2026". */
fun ptBr(pattern: String): DateTimeFormatter = DateTimeFormatter.ofPattern(pattern, Locale.forLanguageTag("pt-BR"))
private val Time = ptBr("HH:mm")
private val DayName = ptBr("EEE d MMM")

fun Instant.local() = atZone(ZoneId.systemDefault())
fun Instant.time(): String = local().format(Time)

/** "Hoje, 18:00", "Amanhã, 09:30", "sex. 26 dez., 18:00". */
fun Instant.dayAndTime(): String {
    val day = local().toLocalDate()
    val today = Instant.now().local().toLocalDate()
    val name = when (ChronoUnit.DAYS.between(today, day)) { 0L -> "Hoje"; 1L -> "Amanhã"; -1L -> "Ontem"; else -> day.format(DayName) }
    return "$name, ${time()}"
}

fun clock(seconds: Double): String {
    val s = seconds.toLong().coerceAtLeast(0)
    return if (s >= 3600) "%d:%02d:%02d".format(s / 3600, s / 60 % 60, s % 60) else "%d:%02d".format(s / 60, s % 60)
}

fun count(n: Int, one: String, many: String = one + "s") = "$n ${if (n == 1) one else many}"

// --- Polling ----------------------------------------------------------------

/** Run [block] now and every [every] ms, only while the screen is in front. */
@Composable
fun WhileVisible(key: Any?, every: Long, block: suspend () -> Unit) {
    val owner = LocalLifecycleOwner.current
    val latest by rememberUpdatedState(block)
    LaunchedEffect(key, every) {
        owner.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                // It runs with nobody touching anything: one bad answer waits for the next turn, never ends the app.
                try { latest() } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (e: Exception) { app.clipforge.android.data.Crashes.caught(e) }
                delay(every)
            }
        }
    }
}

// --- Controls ---------------------------------------------------------------

enum class Look { Solid, Glass, Danger }

@Composable
fun GlassButton(
    text: String, modifier: Modifier = Modifier, look: Look = Look.Glass, icon: ImageVector? = null, enabled: Boolean = true, busy: Boolean = false, onClick: () -> Unit,
) {
    val ink = when (look) { Look.Solid -> Ink.Night; Look.Glass -> Ink.Primary; Look.Danger -> Ink.Bad }
    Row(
        modifier.pressable(enabled && !busy, onClick = onClick).graphicsLayer { alpha = if (enabled) 1f else 0.42f }
            .then(if (look == Look.Solid) Modifier.solid() else Modifier.glass(Shapes.Pill))
            .heightIn(min = 56.dp).padding(horizontal = 20.dp),
        Arrangement.spacedBy(9.dp, Alignment.CenterHorizontally), Alignment.CenterVertically,
    ) {
        if (busy) Spinner(18.dp, ink) else icon?.let { Icon(it, null, Modifier.size(19.dp), ink) }
        Text(text, color = ink, style = Type.Headline, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
fun RoundButton(
    icon: ImageVector, label: String, modifier: Modifier = Modifier, tint: Color = Ink.Primary, size: Dp = 48.dp, floating: Boolean = false, onClick: () -> Unit,
) {
    Box(
        modifier.pressable(sink = 0.9f, onClick = onClick).size(size)
            .then(if (floating) Modifier.floatingGlass(LocalBackdrop.current, Shapes.Pill) else Modifier.glass(Shapes.Pill)).semantics { contentDescription = label },
        Alignment.Center,
    ) { Icon(icon, null, Modifier.size(21.dp), tint) }
}

@Composable
fun <T> Segments(options: List<Pair<T, String>>, selected: T, modifier: Modifier = Modifier, onSelect: (T) -> Unit) {
    Row(modifier.fillMaxWidth().well(Shapes.Pill).padding(4.dp), Arrangement.spacedBy(2.dp)) {
        options.forEach { (value, label) ->
            val on = value == selected
            val fill by animateColorAsState(Color.White.copy(alpha = if (on) 0.14f else 0f), tween(220), label = "segment")
            Box(
                // Longer labels get more room, so "Campanhas" fits beside "Metas" on a 360 dp phone.
                Modifier.weight(label.length.coerceIn(4, 12).toFloat()).pressable(role = Role.Tab) { onSelect(value) }.semantics { this.selected = on }
                    .clip(Shapes.Pill).background(fill).heightIn(min = 44.dp).padding(horizontal = 3.dp),
                Alignment.Center,
            ) {
                // Long labels (Portuguese runs longer) shrink to fit instead of being cut.
                BasicText(
                    label, style = Type.Footnote.copy(color = if (on) Ink.Primary else Ink.Secondary, textAlign = TextAlign.Center), maxLines = 1,
                    autoSize = TextAutoSize.StepBased(minFontSize = 10.sp, maxFontSize = Type.Footnote.fontSize),
                )
            }
        }
    }
}

@Composable
fun Chip(label: String, on: Boolean, modifier: Modifier = Modifier, enabled: Boolean = true, icon: ImageVector? = null, lead: (@Composable () -> Unit)? = null, onClick: () -> Unit) {
    val accent = LocalAccent.current
    Box(
        modifier.pressable(enabled, role = Role.Checkbox, onClick = onClick).semantics { selected = on }
            .graphicsLayer { alpha = if (enabled) 1f else 0.5f }
            .well(Shapes.Pill).then(if (on) Modifier.background(accent.soft).border(1.5.dp, accent.color, Shapes.Pill) else Modifier)
            .heightIn(min = 44.dp).padding(start = if (lead != null) 7.dp else if (icon != null) 14.dp else 18.dp, end = 18.dp),
        Alignment.Center,
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            lead?.invoke()
            icon?.let { Icon(it, null, Modifier.size(18.dp), if (on) accent.light else Ink.Secondary) }
            Text(label, style = Type.Subhead, color = if (on) accent.light else Ink.Primary, maxLines = 1)
        }
    }
}

@Composable
fun ChipRow(modifier: Modifier = Modifier, content: @Composable RowScope.() -> Unit) =
    Row(modifier.horizontalScroll(rememberScrollState()), Arrangement.spacedBy(8.dp), content = content)

@Composable
fun Field(
    value: String, label: String, modifier: Modifier = Modifier, hint: String = "", lines: Int = 1, focus: Boolean = false,
    keyboard: KeyboardOptions = KeyboardOptions.Default, actions: KeyboardActions = KeyboardActions.Default, secret: Boolean = false,
    onChange: (String) -> Unit,
) {
    val focusRequester = remember { FocusRequester() }
    if (focus) LaunchedEffect(Unit) { focusRequester.requestFocus() }
    Column(modifier, Arrangement.spacedBy(7.dp)) {
        Text(label, Modifier.padding(start = 16.dp), style = Type.Footnote, color = Ink.Secondary)
        BasicTextField(
            value, onChange, Modifier.fillMaxWidth().focusRequester(focusRequester).semantics { contentDescription = label },
            textStyle = Type.Body.copy(color = Ink.Primary), singleLine = lines == 1, minLines = lines, maxLines = if (lines == 1) 1 else 8,
            cursorBrush = SolidColor(LocalAccent.current.color), keyboardOptions = keyboard, keyboardActions = actions,
            visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None,
        ) { field ->
            Box(
                Modifier.well().heightIn(min = 52.dp).padding(horizontal = 16.dp, vertical = 14.dp),
                if (lines == 1) Alignment.CenterStart else Alignment.TopStart,
            ) {
                if (value.isEmpty()) Text(hint, style = Type.Body, color = Ink.Tertiary)
                field()
            }
        }
    }
}

// --- Signs ------------------------------------------------------------------

@Composable
fun Spinner(size: Dp = 22.dp, color: Color = Ink.Primary) {
    val turn by rememberInfiniteTransition(label = "spin").animateFloat(0f, 360f, infiniteRepeatable(tween(900, easing = LinearEasing)), label = "turn")
    Canvas(Modifier.size(size).graphicsLayer { rotationZ = turn }.semantics { contentDescription = "Trabalhando" }) {
        val w = this.size.minDimension * 0.12f
        drawArc(
            Brush.sweepGradient(listOf(Color.Transparent, color)), 20f, 320f, false, Offset(w / 2, w / 2), Size(this.size.width - w, this.size.height - w),
            style = Stroke(w, cap = StrokeCap.Round),
        )
    }
}

@Composable
fun Ring(progress: Float, size: Dp, width: Dp = 6.dp, content: @Composable BoxScope.() -> Unit = {}) {
    val accent = LocalAccent.current
    val shown by animateFloatAsState(progress.coerceIn(0f, 1f), spring(dampingRatio = 1f, stiffness = 60f), label = "ring")
    Box(Modifier.size(size).semantics { progressBarRangeInfo = ProgressBarRangeInfo(progress, 0f..1f) }, Alignment.Center) {
        Canvas(Modifier.matchParentSize()) {
            val w = width.toPx()
            val at = Offset(w / 2, w / 2)
            val box = Size(this.size.width - w, this.size.height - w)
            drawArc(Color.White.copy(alpha = 0.10f), 0f, 360f, false, at, box, style = Stroke(w))
            drawArc(accent.color, -90f, 360f * shown, false, at, box, style = Stroke(w, cap = StrokeCap.Round))
        }
        content()
    }
}

/** A status that stands alone under a title. */
@Composable
fun Tag(word: String, color: Color, modifier: Modifier = Modifier, onClick: (() -> Unit)? = null) = Box(
    modifier.then(if (onClick != null) Modifier.pressable(onClick = onClick) else Modifier).well(Shapes.Pill)
        .heightIn(min = if (onClick != null) 44.dp else 34.dp).padding(horizontal = 15.dp),
    Alignment.Center,
) { Status(word, color) }

/** A coloured dot and a word: never colour alone. */
@Composable
fun Status(word: String, color: Color, modifier: Modifier = Modifier, lines: Int = 3) {
    Row(modifier, Arrangement.spacedBy(7.dp), Alignment.CenterVertically) {
        Box(Modifier.size(8.dp).clip(Shapes.Pill).background(color))
        Text(word, style = Type.Footnote, color = Ink.Secondary, maxLines = lines, overflow = TextOverflow.Ellipsis)
    }
}

val Post.color
    get() = when (kind) {
        PostKind.Scheduled -> Ink.Violet
        PostKind.Working -> Ink.Cyan
        PostKind.Live -> Ink.Good
        PostKind.Draft -> Ink.Warn
        PostKind.Failed -> Ink.Bad
        PostKind.Cancelled -> Ink.Tertiary
    }

@Composable
fun Poster(key: String?, modifier: Modifier = Modifier, shape: Shape = Shapes.Inner, description: String? = null) {
    val api = LocalApi.current
    Box(modifier.clip(shape).background(Color.White.copy(alpha = 0.06f)), Alignment.Center) {
        Icon(Icons.Film, null, Modifier.size(22.dp), Ink.Tertiary)
        if (key != null) AsyncImage(remember(key) { api.fileUrl(key) }, description, Modifier.matchParentSize(), contentScale = ContentScale.Crop)
    }
}

@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier) =
    Text(text, modifier.padding(start = 20.dp, top = 18.dp).semantics { heading() }, style = Type.Subhead, color = Ink.Secondary)

@Composable
fun Empty(icon: ImageVector, title: String, text: String, modifier: Modifier = Modifier, action: @Composable () -> Unit = {}) {
    Column(modifier.fillMaxWidth().padding(horizontal = 28.dp, vertical = 56.dp), Arrangement.spacedBy(10.dp), Alignment.CenterHorizontally) {
        Gem(icon, 64.dp)
        Spacer(Modifier.height(4.dp))
        Text(title, style = Type.Title, textAlign = TextAlign.Center)
        Text(text, style = Type.Subhead, color = Ink.Secondary, textAlign = TextAlign.Center)
        action()
    }
}

/** The first load: nothing, then a spinner if it drags on; or what went wrong and a way out. */
@Composable
fun Loading(problem: String?, modifier: Modifier = Modifier, retry: () -> Unit) {
    if (problem != null) {
        Empty(Icons.WifiOff, "Sem resposta", problem, modifier) {
            Spacer(Modifier.height(8.dp))
            GlassButton("Tentar de novo", icon = Icons.Retry, onClick = retry)
        }
        return
    }
    var late by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { delay(400); late = true }
    Box(modifier.fillMaxWidth().padding(vertical = 120.dp), Alignment.Center) { AnimatedVisibility(late, enter = fadeIn(), exit = fadeOut()) { Spinner(28.dp) } }
}

@Composable
fun NoticeBar(notice: Notice?, modifier: Modifier = Modifier, onGone: () -> Unit) {
    var last by remember { mutableStateOf(notice) }
    LaunchedEffect(notice) { if (notice != null) { last = notice; delay(if (notice.bad || notice.action != null) 5200 else 2600); onGone() } }
    AnimatedVisibility(
        notice != null, modifier, enter = slideInVertically(Motion.settle()) { -it * 2 } + fadeIn(), exit = slideOutVertically(tween(260)) { -it * 2 } + fadeOut(),
    ) {
        last?.let {
            Row(
                Modifier.padding(horizontal = 16.dp).widthIn(max = 560.dp).floatingGlass(LocalBackdrop.current, Shapes.Inner).pressable(label = "Dispensar", onClick = onGone)
                    .padding(horizontal = 18.dp, vertical = 14.dp).semantics { liveRegion = LiveRegionMode.Polite },
                Arrangement.spacedBy(11.dp), Alignment.CenterVertically,
            ) {
                Icon(if (it.bad) Icons.Alert else Icons.Check, null, Modifier.size(19.dp), if (it.bad) Ink.Bad else Ink.Good)
                Text(it.text, Modifier.weight(1f, fill = false), style = Type.Subhead)
                if (it.action != null) Text(
                    it.action,
                    Modifier.pressable(label = it.action) { it.onAction?.invoke(); onGone() }.padding(horizontal = 6.dp, vertical = 4.dp),
                    style = Type.Headline, color = LocalAccent.current.light,
                )
            }
        }
    }
}

// --- Pages ------------------------------------------------------------------

/** Content fades out under the status bar instead of running into the clock. */
fun Modifier.fadeTop(height: Dp) = graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }.drawWithContent {
    drawContent()
    drawRect(
        Brush.verticalGradient(0f to Color.Transparent, 0.6f to Color.Black.copy(alpha = 0.06f), 1f to Color.Black, endY = height.toPx()),
        size = Size(size.width, height.toPx()), blendMode = BlendMode.DstIn,
    )
}

/** Rows that scroll sideways run to the screen's edges, past the page's own margin. */
fun Modifier.bleed(margin: Dp = 16.dp) = layout { measurable, constraints ->
    val wide = constraints.maxWidth + margin.roundToPx() * 2
    val placeable = measurable.measure(constraints.copy(minWidth = wide, maxWidth = wide))
    layout(constraints.maxWidth, placeable.height) { placeable.place(-margin.roundToPx(), 0) }
}

/** Clear of the bars and, with the default [bottom], of the dock. */
@Composable
fun screenPadding(bottom: Dp = 120.dp): PaddingValues {
    val bars = WindowInsets.safeDrawing.asPaddingValues()
    val way = LocalLayoutDirection.current
    val left = bars.calculateStartPadding(way) + 16.dp + LocalRail.current
    val right = bars.calculateEndPadding(way) + 16.dp
    // On its side there is no dock to clear, and height is what is short.
    return if (isWide()) PaddingValues(left, bars.calculateTopPadding() + 10.dp, right, bars.calculateBottomPadding() + 20.dp)
    else PaddingValues(left, bars.calculateTopPadding() + 20.dp, right, bars.calculateBottomPadding() + bottom)
}

@Composable
fun statusBarHeight() = WindowInsets.statusBars.asPaddingValues().calculateTopPadding() + 12.dp

@Composable
fun LargeTitle(text: String, modifier: Modifier = Modifier, style: TextStyle = if (isWide()) Type.Title else Type.Large, trailing: @Composable () -> Unit = {}) {
    Row(modifier.fillMaxWidth().padding(start = 6.dp, bottom = 8.dp).heightIn(min = 48.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) {
        Text(text, Modifier.weight(1f).semantics { heading() }, style = style)
        trailing()
    }
}
