/**
 * The clip as its draft stands, on the phone: the source framed, footage, layers, captions and sound, following the
 * server's scene (data/Scene.kt). At rest, the server's own frame of the export takes its place.
 */
package app.clipforge.android.ui

import android.content.Context
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.Matrix
import android.graphics.RenderEffect
import android.graphics.Shader
import android.view.TextureView
import androidx.annotation.OptIn
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.*
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import app.clipforge.android.data.*
import coil3.compose.AsyncImage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.withContext
import kotlin.math.abs
import kotlin.math.max

@OptIn(UnstableApi::class)
private fun player(context: Context, url: String, looping: Boolean = false) = ExoPlayer.Builder(context).setMediaSourceFactory(DefaultMediaSourceFactory(Media.source(context)))
    // Several play at once here (the video, its twin, footage, sounds): each keeps little in memory.
    .setLoadControl(DefaultLoadControl.Builder().setBufferDurationsMs(10_000, 20_000, 1_000, 2_000).setTargetBufferBytes(16 * 1024 * 1024).setPrioritizeTimeOverSizeThresholds(false).build()).build().apply {
    setMediaItem(MediaItem.fromUri(url))
    repeatMode = if (looping) Player.REPEAT_MODE_ONE else Player.REPEAT_MODE_OFF
    prepare()
}

/** One thing that plays beside the clip: footage, a video layer, a sound, the music. */
private class Beside(val key: String, val url: String, val at: Double, val on: Boolean, val volume: Double, val speed: Double, val loop: Boolean = false)

/** The source and everything that plays along with it. The source leads; the rest is pulled to where it should be. */
@Stable
class Reel(private val context: Context, val url: String) {
    val main = player(context, url)
    /** The same video again, for the panel that stays still while the main one follows the action. */
    var second by mutableStateOf<ExoPlayer?>(null); private set
    val beside = mutableStateMapOf<String, ExoPlayer>()
    var waiting by mutableStateOf(true); private set
    var problem by mutableStateOf<String?>(null); private set
    var muted by mutableStateOf(false)

    init {
        main.setHandleAudioBecomingNoisy(true)
        main.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(state: Int) { waiting = state == Player.STATE_BUFFERING || state == Player.STATE_IDLE }
            override fun onPlayerError(error: PlaybackException) { problem = "O vídeo não abriu. Ele pode ainda estar chegando, ou o arquivo sumiu." }
        })
    }

    fun retry() { problem = null; main.prepare() }
    fun twin(wanted: Boolean) {
        if (wanted && second == null) second = player(context, url).apply { volume = 0f }
        if (!wanted) { second?.release(); second = null }
    }

    /** Put everything at clip second [t] of [s], running or resting. */
    internal fun place(s: Scene, start: Double, t: Double, playing: Boolean, absolute: (String) -> String) {
        val o = s.output(t)
        val speed = s.speed
        val sound = if (muted) 0.0 else 1.0
        val hushed = s.voice.mutes.any { o >= it.a && o < it.b }
        main.volume = (if (hushed) 0.0 else s.voice.volume.coerceAtMost(1.0) * sound).toFloat()
        second?.let { follow(it, start + t, playing, speed) }
        val wanted = buildList {
            s.footage.forEach { p -> if (!p.still && p.url != null && o > p.a - 2 && o < p.b) add(Beside("f-${p.id}", p.url, p.from + max(0.0, o - p.a) * p.speed, o >= p.a, p.volume * sound, p.speed * speed)) }
            s.layers.forEach { l -> if (!l.still && l.url != null && o > l.a - 2 && o < l.b) add(Beside("l-${l.id}", l.url, l.from + max(0.0, o - l.a) * l.speed, o >= l.a, l.volume * sound, l.speed * speed)) }
            // A sound keeps its own pace: the clip's speed moves when it starts, not how it plays.
            s.sounds.forEachIndexed { i, x ->
                if (x.url == null || o <= x.a - 2 || o >= x.b) return@forEachIndexed
                val into = max(0.0, o - x.a) / speed
                var gain = x.volume
                if (x.fadeIn > 0) gain *= (into / x.fadeIn).coerceIn(0.0, 1.0)
                if (x.fadeOut > 0) gain *= ((x.b - o) / speed / x.fadeOut).coerceIn(0.0, 1.0)
                if (x.duck) gain *= 1 - 0.65 * at(s.duck, o)
                add(Beside("s-$i-${x.url}", x.url, x.from + into, o >= x.a, gain * sound, 1.0, x.loop))
            }
            s.music?.let { m -> add(Beside("m-${m.url.substringBefore('?')}", m.url, m.offsetSec + o / speed, true, at(m.gain, o) * sound, 1.0, true)) }
        }
        val keys = wanted.map { it.key }.toSet()
        beside.keys.toList().filter { it !in keys }.forEach { beside.remove(it)?.release() }
        wanted.forEach { w ->
            val p = beside[w.key] ?: player(context, absolute(w.url), w.loop).also { beside[w.key] = it }
            p.volume = w.volume.coerceIn(0.0, 1.0).toFloat()
            val length = p.duration.takeIf { it != C.TIME_UNSET && it > 0 }?.div(1000.0)
            follow(p, if (w.loop && length != null) w.at % length else w.at, playing && w.on && (w.loop || length == null || w.at < length), w.speed)
        }
    }

    private fun at(curve: List<Double>, t: Double) = if (curve.isEmpty()) 0.0 else curve[(t * 10).toInt().coerceIn(0, curve.lastIndex)]

    private fun follow(p: ExoPlayer, sec: Double, run: Boolean, speed: Double) {
        if (abs(p.playbackParameters.speed - speed) > 0.001) p.playbackParameters = PlaybackParameters(speed.toFloat().coerceIn(0.1f, 8f))
        if (p.playWhenReady != run) p.playWhenReady = run
        // While a seek is still on its way, another would only start it over.
        if (p.playbackState != Player.STATE_BUFFERING && abs(p.currentPosition / 1000.0 - sec) > (if (run) 0.2 else 0.03)) p.seekTo((sec * 1000).toLong().coerceAtLeast(0))
    }

    fun release() { main.release(); second?.release(); second = null; beside.values.forEach { it.release() }; beside.clear() }
}

@Composable
fun rememberReel(edit: Editing): Reel? {
    val api = LocalApi.current
    val context = LocalContext.current.applicationContext
    val path = edit.source.str("url")
    val reel = remember(path) { path?.let { Reel(context, api.absolute(it)) } }
    DisposableEffect(reel) { onDispose { reel?.release() } }
    LifecycleEventEffect(Lifecycle.Event.ON_PAUSE) { edit.playing = false }
    if (reel == null) return null
    val split = edit.scene?.framing?.still != null
    LaunchedEffect(reel, split) { reel.twin(split) }

    // Running: the source's own clock is the clip's, jumping over what is cut.
    LaunchedEffect(reel, edit.playing) {
        if (!edit.playing) { reel.main.pause(); return@LaunchedEffect }
        if (edit.time >= edit.length - 0.05) edit.time = 0.0
        reel.main.seekTo(((edit.start + edit.time) * 1000).toLong())
        reel.main.play()
        while (true) {
            withFrameNanos { }
            val s = edit.scene ?: continue
            if (abs(reel.main.playbackParameters.speed - s.speed) > 0.001) reel.main.playbackParameters = PlaybackParameters(s.speed.toFloat())
            if (reel.waiting) { reel.place(s, edit.start, edit.time, false, api::absolute); continue }
            val t = reel.main.currentPosition / 1000.0 - edit.start
            val past = s.cutEnd(t)
            if (past != null && past < edit.length - 0.05) { edit.time = past; reel.main.seekTo(((edit.start + past) * 1000).toLong()); continue }
            if (t >= edit.length - 0.02 || past != null || reel.main.playbackState == Player.STATE_ENDED) { edit.playing = false; edit.time = 0.0; break }
            edit.time = t.coerceAtLeast(0.0)
            reel.place(s, edit.start, edit.time, true, api::absolute)
        }
    }
    // At rest: everything sits on the needle's second.
    LaunchedEffect(reel) { withContext(Dispatchers.Main.immediate) {
        snapshotFlow { if (edit.playing) null else Triple(edit.start + edit.time, edit.scene, reel.beside.size) }.conflate().collect { now ->
            val s = now?.second ?: return@collect
            val sec = now.first
            if (abs(reel.main.currentPosition / 1000.0 - sec) > 0.02) reel.main.seekTo((sec * 1000).toLong())
            reel.place(s, edit.start, edit.time, false, api::absolute)
            delay(70)
        }
    } }
    return reel
}

/** Android wants the matrix's offsets in 0–255. */
private fun LookOf?.effect(): RenderEffect? {
    val m = this?.matrix?.takeIf { it.size == 20 } ?: return null
    return RenderEffect.createColorFilterEffect(ColorMatrixColorFilter(ColorMatrix(FloatArray(20) { if (it % 5 == 4) m[it] * 255 else m[it] })))
}
private fun saturation(by: Float) = RenderEffect.createColorFilterEffect(ColorMatrixColorFilter(ColorMatrix().apply { setSaturation(by) }))
private infix fun RenderEffect?.then(next: RenderEffect?) = if (this == null) next else if (next == null) this else RenderEffect.createChainEffect(next, this)

@Composable
private fun Edges(look: LookOf?) {
    val strength = look?.vignette ?: return
    if (strength <= 0) return
    Box(Modifier.fillMaxSize().background(Brush.radialGradient(0.45f to Color.Transparent, 1f to Color.Black.copy(alpha = (strength * 0.75).toFloat().coerceIn(0f, 1f)))))
}

/** A video cut to [place]: what that returns is the matrix from the view, over which the video is stretched, to where it belongs. */
@Composable
private fun Film(player: ExoPlayer?, modifier: Modifier, place: (Float, Float) -> Matrix) {
    if (player == null) return
    val put by rememberUpdatedState(place)
    key(player) {
        AndroidView(
            { TextureView(it).apply { isOpaque = false }.also(player::setVideoTextureView) }, modifier,
            // Reads the needle, so every frame that moves it moves the crop.
            update = { v -> if (v.width > 0) v.setTransform(put(v.width.toFloat(), v.height.toFloat())) else v.post { v.setTransform(put(v.width.toFloat(), v.height.toFloat())) } },
            onRelease = { player.clearVideoTextureView(it) },
        )
    }
}

/** Fill a w×h view with a video of another shape, keeping [fx],[fy] in view and enlarged by [zoom]. */
private fun filling(player: ExoPlayer?, w: Float, h: Float, fx: Double, fy: Double, zoom: Double) = Matrix().apply {
    val size = player?.videoSize
    if (size == null || size.width == 0 || size.height == 0) return@apply
    val s = max(w / size.width, h / size.height)
    val dw = size.width * s
    val dh = size.height * s
    setScale(dw / w, dh / h)
    postTranslate(((w - dw) * fx).toFloat(), ((h - dh) * fy).toFloat())
    postScale(zoom.toFloat(), zoom.toFloat(), (w * fx).toFloat(), (h * fy).toFloat())
}

/**
 * The stage. A tap plays and pauses; a layer is dragged where it should be. [exact] asks for the export's own frame
 * whenever the needle rests.
 */
@Composable
fun EditorStage(edit: Editing, reel: Reel?, modifier: Modifier = Modifier) {
    val api = LocalApi.current
    val s = edit.scene
    val canvas = canvasOf(edit.aspect)
    var exact by remember { mutableStateOf<ImageBitmap?>(null) }
    var drawing by remember { mutableStateOf(false) }
    var drag by remember { mutableStateOf<Pair<String, Offset>?>(null) }
    LaunchedEffect(edit, s) { drag = null }
    LaunchedEffect(edit) {
        snapshotFlow { Triple(edit.playing, edit.scene, if (edit.playing) 0.0 else edit.time) to (drag != null) }.collectLatest { (now, dragging) ->
            exact = null
            drawing = false
            if (now.first || dragging || now.second == null) return@collectLatest
            delay(420)
            drawing = true
            try { exact = edit.frame(now.third, if (canvas.first > canvas.second) 960 else 640) } catch (e: CancellationException) { throw e } catch (_: Exception) { } finally { drawing = false }
        }
    }

    BoxWithConstraints(modifier, Alignment.Center) {
        val ratio = canvas.first.toFloat() / canvas.second
        val tall = maxWidth / ratio > maxHeight
        val height = if (tall) maxHeight else maxWidth / ratio
        val width = if (tall) maxHeight * ratio else maxWidth
        val unit: Dp = width / canvas.first // one canvas pixel
        val px = with(LocalDensity.current) { unit.toPx() }
        Box(
            Modifier.size(width, height).clip(Shapes.Small).background(Color.Black)
                .clearAndSetSemantics { contentDescription = "Prévia do clipe"; onClick(if (edit.playing) "Pausar" else "Reproduzir") { edit.playing = !edit.playing; true } }
                .pointerInput(edit) { detectTapGestures { edit.playing = !edit.playing } }
                .pointerInput(edit, px) {
                    var moving: SceneLayer? = null
                    detectDragGestures(
                        onDragStart = { at -> moving = edit.scene?.let { hit(it, edit.time, Offset(at.x / px, at.y / px)) }?.also { edit.playing = false; edit.layer = it.id; drag = it.id to Offset.Zero } },
                        onDragEnd = {
                            val l = moving
                            val by = drag?.second
                            if (l != null && by != null && by != Offset.Zero) edit.design.list("layers").find { it.str("id") == l.id }?.let { d ->
                                edit.setItem("layers", l.id, "x" to ((d.num("x") ?: 0.5) + by.x / size.width).coerceIn(-1.0, 2.0), "y" to ((d.num("y") ?: 0.5) + by.y / size.height).coerceIn(-1.0, 2.0), "anchor" to null)
                            } else drag = null
                            moving = null
                        },
                        onDragCancel = { drag = null; moving = null },
                    ) { change, by -> if (moving != null) { change.consume(); drag = drag?.let { it.first to it.second + by } } }
                },
        ) {
            if (s == null || reel == null) { Poster(edit.source.str("posterKey"), Modifier.fillMaxSize(), Shapes.Small); return@Box }
            val sheets = s.effects.filter { val o = s.output(edit.time); o >= it.a && o < it.b }
            Box(Modifier.fillMaxSize().graphicsLayer {
                val o = s.output(edit.time)
                var effect: RenderEffect? = null
                sheets.forEach { e ->
                    when (e.type) {
                        "blur" -> effect = effect then RenderEffect.createBlurEffect((e.blur * px).toFloat().coerceAtLeast(0.1f), (e.blur * px).toFloat().coerceAtLeast(0.1f), Shader.TileMode.CLAMP)
                        "bw" -> effect = effect then saturation((1 - e.strength).toFloat())
                        "shake" -> { val (x, y) = shake(o, e.strength); translationX = (x * px).toFloat(); translationY = (y * px).toFloat(); scaleX = s.shakeZoom.toFloat(); scaleY = s.shakeZoom.toFloat() }
                    }
                }
                renderEffect = effect?.asComposeRenderEffect()
            }) {
                Source(edit, s, reel, unit, px)
                s.footage.forEach { Piece(it, s, edit, reel, unit) }
                s.framing.seam?.let { Box(Modifier.offset(y = unit * (it - 3).toFloat()).fillMaxWidth().height(unit * 6).background(Color.Black)) }
            }
            sheets.forEach { e ->
                if (e.type == "darken") Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = e.strength.toFloat())))
                if (e.type == "flash") Box(Modifier.fillMaxSize().background(hexColor(e.color).copy(alpha = (e.strength * ((e.b - s.output(edit.time)) / (e.b - e.a)).coerceIn(0.0, 1.0)).toFloat())))
            }
            s.layers.filter { !it.over }.forEach { Layer(it, s, edit, reel, unit, px, drag) }
            if (s.captions && edit.state.flag("captionsOff") != true) {
                val at by remember(edit) { derivedStateOf { Math.floor(edit.time * 20) / 20 + 0.001 } }
                CaptionArt(edit.cues, s.captionStyle, at, height, aspect = edit.aspect)
            }
            s.overlays.forEach { o -> val shown by remember(o) { derivedStateOf { edit.time in o.start..o.end } }; if (shown) Written(o, unit, width, height) }
            s.layers.filter { it.over }.forEach { Layer(it, s, edit, reel, unit, px, drag) }
            s.progress?.let { p ->
                Box(Modifier.align(if (p.position == "top") Alignment.TopStart else Alignment.BottomStart).height(unit * p.height.toFloat()).fillMaxWidth()
                    .graphicsLayer { transformOrigin = TransformOrigin(0f, 0.5f); scaleX = (s.output(edit.time) / max(0.1, s.outDuration)).toFloat().coerceIn(0f, 1f) }.background(hexColor(p.color)))
            }
            exact?.let { Image(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.FillBounds) }

            AnimatedVisibility(!edit.playing && drag == null, Modifier.align(Alignment.Center), enter = fadeIn(), exit = fadeOut()) {
                Box(Modifier.size(58.dp).clip(Shapes.Pill).background(Color.Black.copy(alpha = 0.42f)).glass(Shapes.Pill), Alignment.Center) { Icon(Icons.Play, null, Modifier.padding(start = 3.dp).size(24.dp)) }
            }
            if ((edit.playing && reel.waiting) || drawing) Box(Modifier.align(Alignment.TopEnd).padding(9.dp)) { Spinner(18.dp) }
            reel.problem?.let {
                Column(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.8f)).padding(16.dp), Arrangement.spacedBy(10.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
                    Text(it, style = Type.Footnote)
                    GlassButton("Tentar de novo") { reel.retry() }
                }
            }
        }
    }
}

/** The topmost layer under a point of the canvas. */
private fun hit(s: Scene, t: Double, at: Offset): SceneLayer? {
    val o = s.output(t)
    return (s.layers.filter { !it.over } + s.layers.filter { it.over }).lastOrNull { l ->
        if (o < l.a || o >= l.b) return@lastOrNull false
        val pose = l.motion.pose(o - l.a, l.b - l.a)
        abs(at.x - pose.x * s.canvas.width) < max(60.0, l.w * pose.scale / 2) && abs(at.y - pose.y * s.canvas.height) < max(50.0, l.h * pose.scale / 2)
    }
}

/** The clip's own picture: the panel that follows the action and, when the screen is split, the one that stays. */
@Composable
private fun Source(edit: Editing, s: Scene, reel: Reel, unit: Dp, px: Float) {
    val f = s.framing
    Box(Modifier.fillMaxSize().graphicsLayer { renderEffect = s.look.effect()?.asComposeRenderEffect() }) {
        f.still?.let { still ->
            val r = still.rect
            Film(reel.second, Modifier.at(r, unit).clipToBounds().graphicsLayer {
                if (still.blur) renderEffect = (RenderEffect.createBlurEffect(40 * px, 40 * px, Shader.TileMode.CLAMP) then RenderEffect.createColorFilterEffect(ColorMatrixColorFilter(ColorMatrix().apply { setScale(0.6f, 0.6f, 0.6f, 1f) }))).asComposeRenderEffectOrNull()
            }) { w, h -> window(f.source, still.crop, 1.0, 0.5, w, h) }
        }
        val t = edit.time
        Film(reel.main, Modifier.at(f.main, unit).clipToBounds()) { w, h -> window(f.source, s.cropAt(t), s.zoomAt(t), f.zoomAnchor, w, h) }
    }
    Edges(s.look)
}

private fun RenderEffect?.asComposeRenderEffectOrNull() = this?.asComposeRenderEffect()
private fun Modifier.at(r: Box4, unit: Dp) = offset(unit * r.x.toFloat(), unit * r.y.toFloat()).size(unit * r.w.toFloat(), unit * r.h.toFloat())

/** Show [crop] of the source in a w×h view, enlarged around [anchor] of its height. */
private fun window(source: Size2, crop: Box4, zoom: Double, anchor: Double, w: Float, h: Float) = Matrix().apply {
    if (source.w <= 0 || crop.w <= 0 || crop.h <= 0) return@apply
    val fit = max(w / crop.w, h / crop.h)
    val k = fit * zoom
    setScale((source.w * k / w).toFloat(), (source.h * k / h).toFloat())
    postTranslate((w / 2 - (crop.x + crop.w / 2) * k).toFloat(), (h / 2 - (crop.y + crop.h / 2) * k + fit * (0.5 - anchor) * crop.h * (zoom - 1)).toFloat())
}

/** Footage or a picture over (or beside) whoever talks. */
@Composable
private fun Piece(p: FootagePiece, s: Scene, edit: Editing, reel: Reel, unit: Dp) {
    val near by remember(p, s) { derivedStateOf { val o = s.output(edit.time); o > p.a - 2 && o < p.b } }
    if (!near || p.url == null) return
    val o = s.output(edit.time)
    val fade = minOf(p.fade, (p.b - p.a) / 2)
    Box(Modifier.at(p.rect, unit).clipToBounds().graphicsLayer {
        alpha = (if (o < p.a) 0.0 else if (fade > 0.03) minOf((o - p.a) / fade, (p.b - o) / fade).coerceIn(0.0, 1.0) else 1.0).toFloat()
        renderEffect = s.footageLook.effect()?.asComposeRenderEffect()
    }) {
        val zoom = slowZoom(p.zoom, p.zoomTo, p.a, p.b, o)
        if (p.still) Still(p.url, p.focusX, p.focusY, zoom) else reel.beside["f-${p.id}"].let { film -> Film(film, Modifier.fillMaxSize()) { w, h -> filling(film, w, h, p.focusX, p.focusY, zoom) } }
        Edges(s.footageLook)
    }
}

@Composable
private fun Still(url: String, fx: Double, fy: Double, zoom: Double) {
    val api = LocalApi.current
    AsyncImage(
        remember(url) { api.absolute(url) }, null, Modifier.fillMaxSize().graphicsLayer { transformOrigin = TransformOrigin(fx.toFloat(), fy.toFloat()); scaleX = zoom.toFloat(); scaleY = zoom.toFloat() },
        contentScale = ContentScale.Crop, alignment = BiasAlignment((fx * 2 - 1).toFloat(), (fy * 2 - 1).toFloat()),
    )
}

@Composable
private fun Layer(l: SceneLayer, s: Scene, edit: Editing, reel: Reel, unit: Dp, px: Float, drag: Pair<String, Offset>?) {
    val near by remember(l, s) { derivedStateOf { val o = s.output(edit.time); o > l.a - 2 && o < l.b } }
    if (!near) return
    val shape = RoundedCornerShape(unit * l.radius.toFloat())
    Box(
        Modifier.wrapContentSize(Alignment.TopStart, unbounded = true).size(unit * l.w.toFloat(), unit * l.h.toFloat()).graphicsLayer {
            val o = s.output(edit.time)
            val pose = l.motion.pose((o - l.a).coerceIn(0.0, l.b - l.a), l.b - l.a)
            val by = drag?.takeIf { it.first == l.id }?.second ?: Offset.Zero
            translationX = ((pose.x * s.canvas.width - l.w / 2) * px).toFloat() + by.x
            translationY = ((pose.y * s.canvas.height - l.h / 2) * px).toFloat() + by.y
            scaleX = pose.scale.toFloat(); scaleY = pose.scale.toFloat()
            rotationZ = l.rotate.toFloat()
            alpha = if (o < l.a) 0f else (pose.opacity * l.opacity).toFloat()
        }.then(if (edit.layer == l.id && !edit.playing) Modifier.border(1.5.dp, LocalAccent.current.color, Shapes.Small) else Modifier),
    ) {
        if (l.artKey != null) { edit.art[l.artKey]?.let { Image(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.FillBounds) }; return@Box }
        val url = l.url ?: return@Box
        Box(Modifier.fillMaxSize().clip(shape).graphicsLayer { renderEffect = l.look.effect()?.asComposeRenderEffect() }) {
            val zoom = slowZoom(l.zoom, l.zoomTo, l.a, l.b, s.output(edit.time))
            if (l.still) Still(url, l.focusX, l.focusY, zoom) else reel.beside["l-${l.id}"].let { film -> Film(film, Modifier.fillMaxSize()) { w, h -> filling(film, w, h, l.focusX, l.focusY, zoom) } }
        }
        if (l.borderColor != null && l.borderWidth > 0) Box(Modifier.fillMaxSize().border(unit * l.borderWidth.toFloat(), hexColor(l.borderColor), shape))
    }
}

/** Text the first editor put on: one box a line, by the export's rules (src/lib/overlay-text.ts). */
@Composable
private fun BoxScope.Written(o: OldText, unit: Dp, width: Dp, height: Dp) {
    val size = unit * o.fontSize.toFloat()
    val boxed = o.backgroundColor != null && o.backgroundColor != "transparent"
    val sp = with(LocalDensity.current) { size.toSp() }
    Column(
        Modifier.align(Alignment.Center).offset(width * (o.x - 0.5).toFloat(), height * (o.y - 0.5).toFloat()).wrapContentSize(unbounded = true), horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        o.lines.forEach { line ->
            Box(Modifier.height(size * 1.5f), Alignment.Center) {
                Text(
                    line, Modifier.then(if (boxed) Modifier.background(hexColor(o.backgroundColor).copy(alpha = 0.75f)).padding(horizontal = size * 0.25f, vertical = size * 0.12f) else Modifier), softWrap = false,
                    style = TextStyle(fontFamily = captionFont(LocalContext.current.assets, "Inter"), fontWeight = FontWeight(o.fontWeight.toInt().coerceIn(100, 900)), fontSize = sp, lineHeight = sp * 1.21f, color = hexColor(o.color)),
                )
            }
        }
    }
}

/** The source as it is, whole, on the needle's second. */
@Composable
internal fun SourceFrame(edit: Editing) {
    val api = LocalApi.current
    val context = LocalContext.current.applicationContext
    val path = edit.source.str("url") ?: return
    val film = remember(path) { player(context, api.absolute(path)).apply { volume = 0f } }
    DisposableEffect(film) { onDispose { film.release() } }
    LaunchedEffect(film) { withContext(Dispatchers.Main.immediate) { snapshotFlow { edit.start + edit.time }.conflate().collect { film.seekTo((it * 1000).toLong()); delay(if (edit.playing) 500 else 90) } } }
    Film(film, Modifier.fillMaxSize()) { _, _ -> Matrix() }
}
