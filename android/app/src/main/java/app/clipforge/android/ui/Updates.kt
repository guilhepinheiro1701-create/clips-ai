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
    WhileVisible(api, EVERY) { Updater.run(context, api, install = false) }
    // Android closes the app to replace it. Doing that while it is being used looks like a crash: it waits until the
    // owner leaves.
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { if (Updater.state is UpdateState.Ready && Updater.autoInstall(context)) Updater.install(context) }
    // Back from Android's "allow installs" page: go on with the install.
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        if (Updater.state is UpdateState.NeedsPermission && context.packageManager.canRequestPackageInstalls()) Updater.install(context)
    }
    val state = Updater.state
    LaunchedEffect(state) {
        when (state) {
            is UpdateState.NeedsPermission -> app.tell("O ClipForge ${state.version} está pronto. Permita que o ClipForge instale as atualizações.", action = "Permitir") {
                context.startActivity(Updater.permissionIntent(context))
            }
            is UpdateState.Ready -> app.tell(
                if (Updater.autoInstall(context)) "O ClipForge ${state.version} entra quando você sair do app." else "O ClipForge ${state.version} está pronto para instalar.",
                action = "Instalar agora",
            ) { Updater.install(context) }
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
        Text("Atualizações do app", style = Type.Footnote, color = Ink.Secondary)
        Text("ClipForge para Android ${BuildConfig.VERSION_NAME}", style = Type.Headline)
        val (line, ink) = when (state) {
            UpdateState.Idle -> "As atualizações vêm do seu servidor ClipForge: atualize o ClipForge no Umbrel e o celular acompanha." to Ink.Tertiary
            UpdateState.Checking -> "Verificando…" to Ink.Secondary
            UpdateState.UpToDate -> "Atualizado." to Ink.Good
            UpdateState.NotOffered -> "Este servidor ainda não traz o app do celular. Atualize o ClipForge no Umbrel." to Ink.Warn
            is UpdateState.Downloading -> "Baixando ${state.version}… ${state.percent}%" to Ink.Secondary
            is UpdateState.Ready -> "${state.version} está pronto para instalar." to Ink.Good
            is UpdateState.Installing -> "Instalando ${state.version}. O app reinicia sozinho; abra de novo se ele fechar." to Ink.Secondary
            is UpdateState.NeedsPermission -> "Permita, uma vez, que o ClipForge instale apps, e a ${state.version} entra." to Ink.Warn
            is UpdateState.Failed -> state.message to Ink.Bad
        }
        Status(line, ink, lines = 4)
        Segments(listOf(true to "Instalar ao sair", false to "Perguntar antes"), auto) { auto = it; Updater.setAutoInstall(context, it) }
        when (state) {
            is UpdateState.Ready -> GlassButton("Instalar ${state.version}", Modifier.fillMaxWidth(), Look.Solid, Icons.Check) { Updater.install(context) }
            is UpdateState.NeedsPermission -> GlassButton("Permitir instalações", Modifier.fillMaxWidth(), Look.Solid, Icons.Check) {
                context.startActivity(Updater.permissionIntent(context))
            }
            else -> GlassButton(
                "Procurar atualizações", Modifier.fillMaxWidth(), icon = Icons.Retry,
                busy = state == UpdateState.Checking || state is UpdateState.Downloading,
            ) { scope.launch { Updater.run(context, api, install = false) } }
        }
    }
}
