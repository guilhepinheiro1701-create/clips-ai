package app.clipforge.android

import android.app.Application
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import android.content.Intent
import android.net.Uri
import androidx.core.content.IntentCompat
import app.clipforge.android.data.*
import app.clipforge.android.live.Glow
import app.clipforge.android.live.Live
import app.clipforge.android.ui.*
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.crossfade
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource

class ClipForgeApp : Application(), SingletonImageLoader.Factory {
    override fun onCreate() { super.onCreate(); Crashes.watch(this); Push.start(this) }

    /** Posters come from ClipForge too, so they need the same login. */
    override fun newImageLoader(context: PlatformContext) = ImageLoader.Builder(context)
        .components { add(OkHttpNetworkFetcherFactory(callFactory = { http })) }
        .crossfade(220)
        .build()
}

class MainActivity : ComponentActivity() {
    private val model: AppModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        val clear = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT)
        enableEdgeToEdge(clear, clear)
        super.onCreate(savedInstanceState)
        setContent { ClipForgeTheme { Root(model) } }
        if (savedInstanceState == null) take(intent)
        Notifier.apply(this)
        Live.apply(this)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        take(intent)
    }

    override fun onStart() { super.onStart(); Notifier.opened(this); Glow.front(this) }
    override fun onStop() { super.onStop(); Notifier.closed(this); Glow.front(null); Live.now(this) }

    /** Opened by one of our notifications, or by another app sharing a video or a link. */
    private fun take(intent: Intent) {
        // The activity is exported (it is the launcher): only the app's own screens can be asked for.
        intent.getStringExtra(Notifier.ROUTE)?.takeIf { it.matches(Regex("(home|review|calendar|metrics|ranking|talk|new|projects|notify-settings|live-settings|routines|rest-settings|widgets|rest|(clip|project)/[a-z0-9]+|lumi\\?chat=[a-z0-9]*)")) }?.let { model.goTo = it }
        if (intent.action != Intent.ACTION_SEND) return
        val file = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)?.takeIf { it.scheme == "content" }
        val link = intent.getStringExtra(Intent.EXTRA_TEXT)?.let(::firstLink)
        if (file != null) model.incoming = Source.FromFile(Picked.of(this, file)) else if (link != null) model.incoming = Source.Link(link)
    }
}

@Composable
private fun Root(model: AppModel) {
    val session by model.session.collectAsStateWithLifecycle()
    val notice by model.notice.collectAsStateWithLifecycle()
    val sheets = remember { SheetHost() }
    val screen = remember { HazeState() } // under the dock
    val everything = remember { HazeState() } // under sheets and notices
    val light = remember { mutableStateOf(Accent.Home) }

    CompositionLocalProvider(LocalApp provides model, LocalSheets provides sheets, LocalLight provides light, LocalAccent provides light.value) {
        Box(Modifier.fillMaxSize()) {
            Box(
                // Under a sheet, nothing takes keys or is read aloud.
                Modifier.fillMaxSize().then(if (sheets.open) Modifier.clearAndSetSemantics {}.onPreviewKeyEvent { it.key != Key.Back } else Modifier).hazeSource(everything),
            ) {
                CompositionLocalProvider(LocalBackdrop provides screen) {
                    Crossfade(session, animationSpec = tween(360, easing = Motion.Out), label = "session") { now ->
                        when (now) {
                            Session.NoServer -> Blurred(screen, Modifier.fillMaxSize()) { Wallpaper(); Lit(Accent.Home) { Connect() } }
                            is Session.SignIn -> Blurred(screen, Modifier.fillMaxSize()) { Wallpaper(); Lit(Accent.Home) { SignIn(now.api) } }
                            is Session.Ready -> CompositionLocalProvider(LocalApi provides now.api) { Main(screen) }
                        }
                    }
                }
            }
            CompositionLocalProvider(LocalBackdrop provides everything) {
                (session as? Session.Ready)?.let { ready ->
                    CompositionLocalProvider(LocalApi provides ready.api) { SheetLayer(sheets, everything) }
                }
                NoticeBar(notice, Modifier.align(Alignment.TopCenter).statusBarsPadding().padding(top = 8.dp)) { model.notice.value = null }
            }
        }
    }
}
