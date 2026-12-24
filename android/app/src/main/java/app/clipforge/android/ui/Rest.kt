/**
 * Modo descanso: the phone lying on the desk as a panel. One card at a time fills the screen, drawn by the same
 * strokes as the widgets (live/Faces.kt) but moving: views, networks, the queue, Viewx, a clip playing without
 * sound, and what Lumi makes of it all. It starts from the rail or by itself, and any touch ends it.
 */
package app.clipforge.android.ui

import android.app.Activity
import android.content.Context
import android.view.TextureView
import androidx.compose.animation.*
import androidx.compose.animation.core.*
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.background
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.edit
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import app.clipforge.android.data.*
import app.clipforge.android.live.*
import kotlinx.coroutines.delay
import kotlinx.serialization.Serializable
import java.time.Duration
import java.time.Instant
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.sin

@Serializable data class RestPrefs(
    /** Start by itself on a phone lying still, after so many seconds. */ val auto: Boolean = true, val after: Int = 60,
    /** Seconds on each card. */ val each: Int = 12, val hidden: List<String> = emptyList(), val videos: Boolean = true, val dim: Boolean = false,
) {
    companion object {
        private fun store(c: Context) = c.applicationContext.getSharedPreferences("rest", 0)
        fun of(c: Context) = store(c).getString("prefs", null)?.let { runCatching { json.decodeFromString<RestPrefs>(it) }.getOrNull() } ?: RestPrefs()
        fun set(c: Context, p: RestPrefs) = store(c).edit { putString("prefs", json.encodeToString(serializer(), p)) }
    }
}

/** Counts touches anywhere in the app, without taking any. */
class Idle {
    var touches by mutableIntStateOf(0); private set
    val watch = Modifier.pointerInput(Unit) { awaitEachGesture { awaitFirstDown(false, PointerEventPass.Initial); touches++ } }
}

/** One thing to show: a card, or a clip playing. */
class RestCard(val face: Face, val turn: Int = 0, val video: Pair<String, String>? = null)

/** The order: numbers, then something of Lumi's, then a clip, over and over, so no two alike follow each other. */
fun scenes(p: Pulse, prefs: RestPrefs): List<RestCard> {
    val cards = Face.entries.filter { it != Face.Lumi && it.name !in prefs.hidden && it.worth(p) }
    val tips = if (Face.Lumi.name in prefs.hidden) 0 else p.insights().size.coerceAtMost(6)
    val clips = if (!prefs.videos) emptyList() else (p.recent.mapNotNull { c -> c.render?.file?.let { it to c.title } } + p.waiting.mapNotNull { i -> i.render?.file?.let { it to i.clip.title } }).distinctBy { it.first }.take(6)
    return buildList {
        cards.forEachIndexed { i, f ->
            add(RestCard(f))
            if (i % 3 == 1 && i / 3 < tips) add(RestCard(Face.Lumi, i / 3))
            if (i % 3 == 2) clips.getOrNull(i / 3)?.let { add(RestCard(Face.Star, video = it)) }
        }
        if (isEmpty()) add(RestCard(Face.Lumi))
    }
}

/** A card moving on the screen. [t] is how far in it has come. */
@Composable
fun FaceView(face: Face, pulse: Pulse, modifier: Modifier = Modifier, art: Map<String, ImageBitmap> = emptyMap(), t: () -> Float = { 1f }, clock: () -> Float = { 1f }, resting: Boolean = false, turn: Int = 0, ground: Float = 1f, tall: Float? = null) {
    val letters = rememberTextMeasurer(64)
    Spacer(modifier.semantics { contentDescription = face.brief(pulse).let { "${face.title}: ${it.value}, ${it.label}" } }.drawBehind {
        if (size.minDimension < 1f) return@drawBehind
        Pen(this, letters, if (tall != null) size.height / tall else density, face.accent, art::get, t(), clock(), resting = resting, turn = turn, sign = face.icon).apply { ground(ground); card(face, pulse) }
    })
}

/** Seconds since it appeared, every frame. */
@Composable
fun seconds(): State<Float> {
    val s = remember { mutableFloatStateOf(0f) }
    LaunchedEffect(Unit) {
        var from = 0L
        while (true) withInfiniteAnimationFrameNanos { if (from == 0L) from = it; s.floatValue = (it - from) / 1e9f }
    }
    return s
}

@Composable
fun RestScreen() {
    val context = LocalContext.current
    val api = LocalApi.current
    val nav = LocalNav.current
    val prefs = remember { RestPrefs.of(context) }
    var pulse by remember { mutableStateOf<Pulse?>(null) }
    var art by remember { mutableStateOf(emptyMap<String, ImageBitmap>()) }
    LaunchedEffect(Unit) { pulse = Pulse.last(context) }
    WhileVisible(Unit, 90_000) { try { pulse = Pulse.fetch(context, api) } catch (_: java.io.IOException) { } }
    LaunchedEffect(pulse) { pulse?.let { p -> art = Widgets.pictures(context, Face.entries.flatMap { it.pictures(p).filterNotNull() }, 900) } }
    // Turned upright again, it is a phone again.
    val wide = isWide()
    var lay by remember { mutableStateOf(wide) }
    LaunchedEffect(wide) { if (wide) lay = true else if (lay) nav.back() }
    Awake(prefs.dim)
    Box(Modifier.fillMaxSize().background(Color(0xFF070709))) {
        val p = pulse
        if (p == null) Box(Modifier.fillMaxSize(), Alignment.Center) { Spinner() } else Rest(p, prefs, art) { nav.back() }
    }
}

/** No bars and no sleep while it is on. */
@Composable
private fun Awake(dim: Boolean) {
    val view = LocalView.current
    DisposableEffect(Unit) {
        val window = (view.context as? Activity)?.window
        val bars = window?.let { WindowCompat.getInsetsController(it, view) }
        view.keepScreenOn = true
        bars?.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        bars?.hide(WindowInsetsCompat.Type.systemBars())
        val light = window?.attributes?.screenBrightness
        if (dim) window?.let { it.attributes = it.attributes.apply { screenBrightness = 0.12f } }
        onDispose {
            view.keepScreenOn = false
            bars?.show(WindowInsetsCompat.Type.systemBars())
            if (dim && light != null) window.attributes = window.attributes.apply { screenBrightness = light }
        }
    }
}

private val Clock = DateTimeFormatter.ofPattern("HH:mm")

@Composable
internal fun Rest(p: Pulse, prefs: RestPrefs, art: Map<String, ImageBitmap>, still: Boolean = false, first: Int = 0, onLeave: () -> Unit) {
    val scenes = remember(p, prefs) { scenes(p, prefs) }
    var at by remember { mutableIntStateOf(first) }
    val scene = scenes[Math.floorMod(at, scenes.size)]
    val time = if (still) remember { mutableFloatStateOf(1.2f) } else seconds()
    var since by remember { mutableFloatStateOf(0f) }
    LaunchedEffect(at) { since = time.value; if (!still) { delay(prefs.each * 1000L); at++ } }
    val hue by animateFloatAsState(nearest(scene.face.hue), tween(1800, easing = FastOutSlowInEasing), label = "light")
    val letters = rememberTextMeasurer(32)

    Box(
        Modifier.fillMaxSize()
            .drawBehind { sky(Accent(Math.round(hue / 3) * 3f), time.value) }
            .pointerInput(Unit) { detectTapGestures { onLeave() } }
            .pointerInput(Unit) {
                var far = 0f
                detectHorizontalDragGestures({ far = 0f }, { if (abs(far) > 40.dp.toPx()) at += if (far < 0) 1 else -1 }) { _, by -> far += by }
            }
            // The same pixels never burn in: everything drifts a little, too slowly to see.
            .graphicsLayer { translationX = 5.dp.toPx() * sin(time.value / 47f * 2 * PI.toFloat()); translationY = 4.dp.toPx() * sin(time.value / 61f * 2 * PI.toFloat()) }
            .windowInsetsPadding(WindowInsets.displayCutout),
    ) {
        AnimatedContent(
            at, Modifier.fillMaxSize().padding(start = 22.dp, end = 22.dp, top = 12.dp, bottom = 44.dp),
            transitionSpec = {
                val on = targetState > initialState
                (fadeIn(tween(700, 160)) + slideInHorizontally(tween(1000, easing = Motion.Out)) { (if (on) it else -it) / 5 } + scaleIn(tween(1000, easing = Motion.Out), 0.9f))
                    .togetherWith(fadeOut(tween(420)) + slideOutHorizontally(tween(620, easing = FastOutSlowInEasing)) { (if (on) -it else it) / 7 } + scaleOut(tween(620), 1.06f)) using null
            }, label = "scene",
        ) { n ->
            val now = scenes[Math.floorMod(n, scenes.size)]
            val began = remember { time.value }
            val t = { if (still) 1f else ((time.value - began - 0.15f) / 1.9f).coerceIn(0f, 1f) }
            if (now.video != null) Showing(now.video.first, now.video.second)
            else FaceView(now.face, p, Modifier.fillMaxSize(), art, t, { time.value }, resting = true, turn = now.turn, ground = 0f, tall = 208f)
        }
        // The time, how long this card stays, and what goes out next.
        var minute by remember { mutableStateOf(LocalTime.now()) }
        LaunchedEffect(Unit) { while (true) { minute = LocalTime.now(); delay(1_000) } }
        val next = p.next()
        Row(Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(horizontal = 34.dp).height(44.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(minute.format(Clock), Modifier.weight(1f), style = Type.Title, fontWeight = FontWeight.Bold)
            Row(Modifier.drawBehind {
                val n = scenes.size
                val step = size.width / n
                val here = Math.floorMod(at, n)
                for (i in 0 until n) {
                    val part = if (i == here) (if (still) 0.4f else ((time.value - since) / prefs.each).coerceIn(0f, 1f)) else 0f
                    val left = step * i + 2.dp.toPx(); val long = step - 4.dp.toPx()
                    drawLine(Color.White.copy(alpha = if (i < here) 0.4f else 0.14f), Offset(left, size.height / 2), Offset(left + long, size.height / 2), 3.dp.toPx(), StrokeCap.Round)
                    if (part > 0f) drawLine(Accent(Math.round(hue / 3) * 3f).light, Offset(left, size.height / 2), Offset(left + long * part, size.height / 2), 3.dp.toPx(), StrokeCap.Round)
                }
            }.width((scenes.size * 18).coerceAtMost(300).dp).height(10.dp)) {}
            Text(
                next?.let { "Próximo post em ${span(Duration.between(minute.atDate(java.time.LocalDate.now()).atZone(java.time.ZoneId.systemDefault()).toInstant(), it.at).coerceAtLeast(Duration.ZERO))}" } ?: "Nada agendado",
                Modifier.weight(1f), style = Type.Subhead, color = Ink.Secondary, textAlign = TextAlign.End, maxLines = 1,
            )
        }
    }
}

/** The same colour the short way round the wheel. */
private fun nearest(hue: Float) = ((hue % 360f) + 360f) % 360f

/** A clip without sound, beside its name, with its own light behind. */
@Composable
private fun Showing(file: String, title: String) {
    val api = LocalApi.current
    val player = rememberClipPlayer(remember(file) { Footage(api.fileUrl(file)) }, silent = true)
    LaunchedEffect(player) { player?.exo?.play() }
    Row(Modifier.fillMaxSize().padding(horizontal = 24.dp, vertical = 6.dp), Arrangement.spacedBy(36.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
        val seen by animateFloatAsState(if (player?.drawn == true) 1f else 0f, tween(900), label = "video")
        if (player != null) AndroidView(
            { TextureView(it).also(player.exo::setVideoTextureView) },
            Modifier.fillMaxHeight().aspectRatio(player.aspect.coerceIn(0.4f, 1.9f), true).graphicsLayer { alpha = seen; val s = 0.94f + 0.06f * seen; scaleX = s; scaleY = s; clip = true; shape = Shapes.Pane },
            onRelease = { player.exo.clearVideoTextureView(it) },
        )
        Column(Modifier.widthIn(max = 380.dp), Arrangement.spacedBy(10.dp)) {
            Gem(Icons.Film, 44.dp)
            Text(title.ifBlank { "Clipe pronto" }, style = Type.Large, maxLines = 4)
            Text("Um dos seus clipes mais recentes", style = Type.Body, color = Ink.Secondary)
        }
    }
}

/** Night behind the cards: three slow lights in the card's colour, and a few sparks rising. */
private fun DrawScope.sky(a: Accent, s: Float) {
    drawRect(Color(0xFF070709))
    fun light(x: Float, y: Float, r: Float, c: Color, alpha: Float) = Offset(size.width * x, size.height * y).let { at -> drawCircle(Brush.radialGradient(listOf(c.copy(alpha = alpha), c.copy(alpha = alpha * 0.35f), Color.Transparent), at, size.width * r), size.width * r, at) }
    light(0.14f + 0.07f * sin(s / 11f), 0.05f + 0.1f * sin(s / 9f), 0.55f, a.deep, 0.42f)
    light(0.9f + 0.06f * sin(s / 13f + 2), 1f + 0.08f * sin(s / 10f), 0.45f, a.deep, 0.30f)
    light(0.6f + 0.16f * sin(s / 17f + 4), -0.1f, 0.3f, a.color, 0.12f)
    for (i in 0 until 26) {
        val speed = 0.012f + (i * 37 % 11) * 0.0016f
        val y = 1.05f - ((s * speed + i * 0.379f) % 1.1f)
        val x = (i * 0.6180340f) % 1f + 0.012f * sin(s / 3f + i)
        val glow = 0.10f + 0.22f * abs(sin(s / (2.2f + i % 5) + i))
        drawCircle(a.light, (0.8f + i % 3 * 0.6f) * density, Offset(size.width * x, size.height * y), glow * (1f - abs(y - 0.5f)).coerceIn(0f, 1f))
    }
}

@Composable
fun RestSettingsScreen() = Lit(Accent(300f)) {
    val nav = LocalNav.current
    val context = LocalContext.current
    var p by remember { mutableStateOf(RestPrefs.of(context)) }
    fun set(new: RestPrefs) { p = new; RestPrefs.set(context, new) }
    var pulse by remember { mutableStateOf(Pulse()) }
    LaunchedEffect(Unit) { pulse = Pulse.last(context) }
    Column(Modifier.fillMaxSize().fadeTop(statusBarHeight()).verticalScroll(rememberScrollState()).padding(screenPadding(32.dp)), Arrangement.spacedBy(6.dp)) {
        PageTitle("Modo descanso") { nav.back() }
        Text("Deite o celular na mesa e ele vira um painel: um card por vez, com movimento, até você tocar na tela.", Modifier.padding(horizontal = 20.dp, vertical = 6.dp), style = Type.Body, color = Ink.Secondary)
        GlassButton("Ver agora", Modifier.fillMaxWidth(), Look.Solid, Icons.Play) { nav.navigate("rest") }
        Board(gap = 6.dp) {
            Panel("Quando começa") {
                Toggle("Começar sozinho", p.auto, "Com o celular deitado e sem ninguém tocar, em qualquer aba menos a Revisão") { set(p.copy(auto = it)) }
                if (p.auto) ChipRow { listOf(30, 60, 120, 300).forEach { n -> Chip(if (n < 60) "$n s" else "${n / 60} min", p.after == n) { set(p.copy(after = n)) } } }
                Text("Pela lua na barra lateral, você liga na hora.", style = Type.Footnote, color = Ink.Tertiary)
            }
            Panel("Como passa") {
                Text("Tempo em cada card", style = Type.Subhead)
                ChipRow { listOf(8, 12, 20, 30, 60).forEach { n -> Chip("$n s", p.each == n) { set(p.copy(each = n)) } } }
                Toggle("Clipes sem som", p.videos, "Entre os números, um dos seus clipes toca mudo") { set(p.copy(videos = it)) }
                Toggle("Tela mais escura", p.dim, "Bom para a noite e para a bateria") { set(p.copy(dim = it)) }
            }
            Panel("O que passa") {
                Face.entries.filter { it != Face.Keys && it != Face.Summary }.forEach { f ->
                    Toggle(f.title, f.name !in p.hidden, if (!pulse.empty && !f.worth(pulse)) "Sem nada para mostrar agora" else f.detail) { on -> set(p.copy(hidden = if (on) p.hidden - f.name else p.hidden + f.name)) }
                }
            }
        }
    }
}
