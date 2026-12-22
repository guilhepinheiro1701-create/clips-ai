/** The app's own updates, from the ClipForge server (data/Updater.kt): the check in the background and the Settings card. */
package app.clipforge.android.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import app.clipforge.android.BuildConfig
import app.clipforge.android.data.UpdateState
import app.clipforge.android.data.Updater
import kotlinx.coroutines.launch

private const val EVERY = 3 * 60 * 60 * 1000L

/** Checks on start and every three hours while the app is open; tells the owner only when they have something to do. */
@Composable
fun AutoUpdate() {
    val app = LocalApp.current
    val api = LocalApi.current
    val context = LocalContext.current
    WhileVisible(api, EVERY) { Updater.run(context, api, install = Updater.autoInstall(context)) }
    // Back from Android's "allow installs" page: go on with the install.
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        if (Updater.state is UpdateState.NeedsPermission && context.packageManager.canRequestPackageInstalls()) Updater.install(context)
    }
    val state = Updater.state
    LaunchedEffect(state) {
        when (state) {
            is UpdateState.NeedsPermission -> app.tell("ClipForge ${state.version} is ready. Allow ClipForge to install its updates.", action = "Allow") {
                context.startActivity(Updater.permissionIntent(context))
            }
            is UpdateState.Ready -> if (!Updater.autoInstall(context)) app.tell("ClipForge ${state.version} is ready to install.", action = "Install") { Updater.install(context) }
            is UpdateState.Failed -> app.tell(state.message, bad = true)
            else -> {}
        }
    }
}

@Composable
fun UpdatesCard() {
    val api = LocalApi.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var auto by remember { mutableStateOf(Updater.autoInstall(context)) }
    val state = Updater.state
    Column(Modifier.fillMaxWidth().well().padding(18.dp), Arrangement.spacedBy(10.dp)) {
        Text("App updates", style = Type.Footnote, color = Ink.Secondary)
        Text("ClipForge for Android ${BuildConfig.VERSION_NAME}", style = Type.Headline)
        val (line, ink) = when (state) {
            UpdateState.Idle -> "Updates come from your ClipForge server: update ClipForge on the Umbrel and the phone follows." to Ink.Tertiary
            UpdateState.Checking -> "Checking…" to Ink.Secondary
            UpdateState.UpToDate -> "Up to date." to Ink.Good
            UpdateState.NotOffered -> "This server doesn't carry the phone app yet. Update ClipForge on the Umbrel." to Ink.Warn
            is UpdateState.Downloading -> "Downloading ${state.version}… ${state.percent}%" to Ink.Secondary
            is UpdateState.Ready -> "${state.version} is ready to install." to Ink.Good
            is UpdateState.Installing -> "Installing ${state.version}. The app restarts on its own; open it again if it closes." to Ink.Secondary
            is UpdateState.NeedsPermission -> "Allow ClipForge to install apps, once, and ${state.version} goes in." to Ink.Warn
            is UpdateState.Failed -> state.message to Ink.Bad
        }
        Status(line, ink, lines = 4)
        Segments(listOf(true to "Install on its own", false to "Ask first"), auto) { auto = it; Updater.setAutoInstall(context, it) }
        when (state) {
            is UpdateState.Ready -> GlassButton("Install ${state.version}", Modifier.fillMaxWidth(), Look.Solid, Icons.Check) { Updater.install(context) }
            is UpdateState.NeedsPermission -> GlassButton("Allow installs", Modifier.fillMaxWidth(), Look.Solid, Icons.Check) {
                context.startActivity(Updater.permissionIntent(context))
            }
            else -> GlassButton(
                "Check for updates", Modifier.fillMaxWidth(), icon = Icons.Retry,
                busy = state == UpdateState.Checking || state is UpdateState.Downloading,
            ) { scope.launch { Updater.run(context, api, install = auto) } }
        }
    }
}
