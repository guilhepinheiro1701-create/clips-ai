/** One clip, playing. Tap to pause, drag the line to scrub. */
package app.clipforge.android.ui

import android.content.Context
import android.view.TextureView
import androidx.annotation.OptIn
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.VideoSize
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.HttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import kotlinx.coroutines.delay

/** What to play: a rendered file, or a stretch of the source video when the clip isn't rendered. */
data class Footage(val url: String, val startSec: Double? = null, val endSec: Double? = null)

@Stable
class ClipPlayer(val exo: ExoPlayer) {
    var playing by mutableStateOf(false); internal set
    var waiting by mutableStateOf(true); internal set
    var drawn by mutableStateOf(false); internal set
    var aspect by mutableFloatStateOf(9f / 16f); internal set
    var problem by mutableStateOf<String?>(null); internal set
    var position by mutableLongStateOf(0L); internal set
    var duration by mutableLongStateOf(0L); internal set
    var muted by mutableStateOf(false); private set
    /** How much of the video has arrived, 0–100. */
    var loaded by mutableIntStateOf(0); internal set

    val seconds get() = position / 1000.0
    val fraction get() = if (duration > 0) (position.toFloat() / duration).coerceIn(0f, 1f) else 0f

    fun toggle() {
        if (problem != null) { problem = null; exo.prepare(); exo.play() } else if (exo.playWhenReady) exo.pause() else exo.play()
    }
    fun mute() { muted = !muted; exo.volume = if (muted) 0f else 1f }
    fun seek(fraction: Float) { if (duration > 0) seekSec(duration * fraction.coerceIn(0f, 1f) / 1000.0) }
    fun seekSec(sec: Double) { position = (sec * 1000).toLong(); exo.seekTo(position) }
}

@OptIn(UnstableApi::class)
private fun open(context: Context, footage: Footage, silent: Boolean = false): ClipPlayer {
    // Through the same client as the API, kept on the phone as it arrives (Media).
    val source = Media.source(context)
    // A clip is short: fetch all of it ahead rather than just enough to start.
    // After a stall, wait for 8 s in hand before going on, so a slow link
    // pauses once instead of stuttering every second.
    val load = DefaultLoadControl.Builder().setBufferDurationsMs(60_000, 180_000, 2_000, 8_000)
        // What waits is in the app's own memory: without a ceiling a long source video fills it and the app falls.
        .setTargetBufferBytes(32 * 1024 * 1024).setPrioritizeTimeOverSizeThresholds(false).build()
    val exo = ExoPlayer.Builder(context).setMediaSourceFactory(DefaultMediaSourceFactory(source)).setLoadControl(load).build()
    val item = MediaItem.Builder().setUri(footage.url)
    if (footage.startSec != null && footage.endSec != null) item.setClippingConfiguration(
        MediaItem.ClippingConfiguration.Builder()
            .setStartPositionMs((footage.startSec * 1000).toLong()).setEndPositionMs((footage.endSec * 1000).toLong()).build(),
    )
    exo.setMediaItem(item.build())
    exo.repeatMode = Player.REPEAT_MODE_ONE
    exo.setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), !silent)
    // Only the picture: whatever the owner is listening to goes on.
    if (silent) exo.trackSelectionParameters = exo.trackSelectionParameters.buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_AUDIO, true).build()
    exo.setHandleAudioBecomingNoisy(true)
    return ClipPlayer(exo).also { player ->
        exo.addListener(object : Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) { player.playing = isPlaying }
            override fun onRenderedFirstFrame() { player.drawn = true }
            override fun onVideoSizeChanged(size: VideoSize) { if (size.height > 0) player.aspect = size.width * size.pixelWidthHeightRatio / size.height }
            override fun onPlaybackStateChanged(state: Int) {
                player.waiting = state == Player.STATE_BUFFERING
                if (exo.duration != C.TIME_UNSET) player.duration = exo.duration
            }
            override fun onPlayerError(error: PlaybackException) { player.problem = whyNot(error) }
        })
        exo.prepare()
    }
}

private const val STALL_SEC = 20

/** What went wrong, in words the owner can act on. */
@OptIn(UnstableApi::class)
private fun whyNot(error: PlaybackException): String {
    val http = generateSequence(error.cause) { it.cause }.filterIsInstance<HttpDataSource.InvalidResponseCodeException>().firstOrNull()
    return when {
        http == null && error.errorCode == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT -> "O ClipForge demorou demais para responder. Toque para tentar de novo."
        http == null && error.errorCode == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED -> "O ClipForge não está acessível agora. Toque para tentar de novo."
        http == null -> "Este vídeo não carregou (${error.errorCodeName}). Toque para tentar de novo."
        http.responseCode in 300..399 -> "O Umbrel pede login de novo. Entre e toque para tentar de novo."
        http.responseCode == 404 -> "O arquivo do vídeo não está mais no servidor. Renderize o clipe de novo."
        else -> "Este vídeo não carregou (HTTP ${http.responseCode}). Toque para tentar de novo."
    }
}

@Composable
fun rememberClipPlayer(footage: Footage?, silent: Boolean = false): ClipPlayer? {
    val context = LocalContext.current
    val player = remember(footage) { footage?.let { open(context.applicationContext, it, silent) } }
    DisposableEffect(player) { onDispose { player?.exo?.release() } }
    // A load that stops arriving never ends on its own: the spinner would turn
    // forever. After [STALL_SEC] with no new byte, say so and offer a retry.
    LaunchedEffect(player) {
        if (player == null) return@LaunchedEffect
        var last = -1L
        var still = 0
        while (true) {
            delay(1000)
            player.loaded = player.exo.bufferedPercentage
            val stuck = player.problem == null && player.exo.playbackState == Player.STATE_BUFFERING
            val buffered = player.exo.bufferedPosition
            if (!stuck || buffered != last) { still = 0; last = buffered; continue }
            if (++still >= STALL_SEC) {
                player.exo.stop()
                player.waiting = false
                player.problem = "O vídeo parou de chegar do ClipForge (nada por $STALL_SEC s). Toque para tentar de novo."
                still = 0
            }
        }
    }
    LifecycleEventEffect(Lifecycle.Event.ON_PAUSE) { player?.exo?.pause() }
    LaunchedEffect(player, player?.playing) {
        while (player?.playing == true) { player.position = player.exo.currentPosition; delay(33) }
    }
    return player
}

@Composable
fun PlayerPane(player: ClipPlayer?, poster: String?, modifier: Modifier = Modifier, marks: List<Double> = emptyList()) {
    Box(
        modifier.clip(Shapes.Pane).background(Color.Black)
            .clickable(null, null, enabled = player != null, onClickLabel = if (player?.playing == true) "Pausar" else "Reproduzir") { player?.toggle() },
        Alignment.Center,
    ) {
        if (player != null) AndroidView(
            { TextureView(it).also(player.exo::setVideoTextureView) },
            Modifier.aspectRatio(player.aspect, matchHeightConstraintsFirst = player.aspect < 1f),
            onRelease = { player.exo.clearVideoTextureView(it) },
        )
        AnimatedVisibility(player?.drawn != true, Modifier.matchParentSize(), enter = fadeIn(), exit = fadeOut()) {
            Poster(poster, Modifier.fillMaxSize(), Shapes.Pane)
        }
        if (player == null) return@Box

        AnimatedVisibility(!player.playing, enter = fadeIn() + scaleIn(initialScale = 0.8f), exit = fadeOut() + scaleOut(targetScale = 1.15f)) {
            Box(Modifier.size(76.dp).clip(Shapes.Pill).background(Color.Black.copy(alpha = 0.42f)).glass(Shapes.Pill), Alignment.Center) {
                when {
                    player.problem != null -> Icon(Icons.Retry, null, Modifier.size(28.dp))
                    player.waiting -> Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Spinner(24.dp)
                        if (player.loaded in 1..99) Text("${player.loaded}%", style = Type.Caption, color = Ink.Secondary)
                    }
                    else -> Icon(Icons.Play, null, Modifier.padding(start = 4.dp).size(30.dp))
                }
            }
        }
        player.problem?.let { Text(it, Modifier.align(Alignment.TopCenter).padding(24.dp), style = Type.Subhead) }

        Column(
            Modifier.align(Alignment.BottomCenter).fillMaxWidth()
                .background(Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.6f))))
                .padding(start = 20.dp, end = 10.dp, top = 36.dp, bottom = 8.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("${clock(player.seconds)} / ${clock(player.duration / 1000.0)}", Modifier.weight(1f), style = Type.Caption, color = Ink.Secondary)
                Box(
                    Modifier.pressable(sink = 0.88f, label = if (player.muted) "Ligar som" else "Silenciar", onClick = player::mute).size(48.dp)
                        .semantics { contentDescription = if (player.muted) "Som desligado" else "Som ligado" },
                    Alignment.Center,
                ) { Icon(if (player.muted) Icons.Mute else Icons.Sound, null, Modifier.size(20.dp)) }
            }
            Scrubber(player, marks, Modifier.padding(end = 10.dp))
        }
    }
}

@Composable
private fun Scrubber(player: ClipPlayer, marks: List<Double>, modifier: Modifier) {
    Canvas(
        modifier.fillMaxWidth().height(32.dp)
            .pointerInput(player) { detectTapGestures { player.seek(it.x / size.width) } }
            .pointerInput(player) { detectHorizontalDragGestures { change, _ -> change.consume(); player.seek(change.position.x / size.width) } }
            .semantics {
                contentDescription = "Posição"
                progressBarRangeInfo = ProgressBarRangeInfo(player.fraction, 0f..1f)
                setProgress { player.seek(it); true }
            },
    ) {
        val y = size.height / 2
        val at = player.fraction * size.width
        drawLine(Color.White.copy(alpha = 0.26f), Offset(0f, y), Offset(size.width, y), 4.dp.toPx(), StrokeCap.Round)
        drawLine(Color.White, Offset(0f, y), Offset(at, y), 4.dp.toPx(), StrokeCap.Round)
        // Where the notes point.
        if (player.duration > 0) marks.forEach { s -> drawCircle(Ink.Warn, 4.dp.toPx(), Offset((s * 1000 / player.duration).toFloat().coerceIn(0f, 1f) * size.width, y)) }
        drawCircle(Color.White, 6.dp.toPx(), Offset(at, y))
    }
}
