/** Ajustes › Notificações: what arrives, how it is grouped, when it stays quiet, and how it looks. */
package app.clipforge.android.ui

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.clipforge.android.data.*
import java.time.LocalTime

/** A line with a name, what it means, and a switch. */
@Composable
fun Toggle(title: String, on: Boolean, detail: String = "", enabled: Boolean = true, trailing: @Composable () -> Unit = {}, onChange: (Boolean) -> Unit) {
    val accent = LocalAccent.current
    val track by animateColorAsState(if (on) accent.color else Color.White.copy(alpha = 0.16f), label = "track")
    val x by animateDpAsState(if (on) 23.dp else 3.dp, Motion.press(), label = "thumb")
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        Row(
            Modifier.weight(1f).pressable(enabled, title, Role.Switch, 0.99f) { onChange(!on) }.semantics { toggleableState = ToggleableState(on) }.heightIn(min = 48.dp),
            Arrangement.spacedBy(14.dp), Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(title, style = Type.Subhead, color = if (enabled) Ink.Primary else Ink.Tertiary)
                if (detail.isNotEmpty()) Text(detail, style = Type.Footnote, color = Ink.Tertiary)
            }
            Box(Modifier.size(48.dp, 28.dp).clip(Shapes.Pill).background(track)) {
                Box(Modifier.offset(x, 3.dp).size(22.dp).clip(Shapes.Pill).background(if (on) Ink.Night else Color.White.copy(alpha = 0.8f)))
            }
        }
        trailing()
    }
}

@SuppressLint("BatteryLife") // The app is installed from the owner's own server, and they choose this.
@Composable
fun NotifySettingsScreen() = Lit(Accent(28f)) {
    val app = LocalApp.current
    val api = LocalApi.current
    val nav = LocalNav.current
    val sheets = LocalSheets.current
    val context = LocalContext.current
    var p by remember { mutableStateOf(Notifier.prefs(context)) }
    var allowed by remember { mutableStateOf(Notifier.allowed(context)) }
    var unrestricted by remember { mutableStateOf(Notifier.unrestricted(context)) }
    // Coming back from a system page.
    WhileVisible(Unit, 2_000) {
        allowed = Notifier.allowed(context)
        val free = Notifier.unrestricted(context)
        if (free != unrestricted) { unrestricted = free; Notifier.apply(context) }
    }
    fun set(new: NotePrefs) { p = new; Notifier.setPrefs(context, new) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        allowed = ok
        if (ok) set(p.copy(on = true)) else app.tell("O Android bloqueou. Libere em Configurações do Android › Apps › ClipForge › Notificações.", bad = true)
    }
    fun turn(on: Boolean) = if (on && !allowed) ask.launch(Manifest.permission.POST_NOTIFICATIONS) else set(p.copy(on = on))
    val picture = app.overview.collectAsState().value.recent?.firstOrNull()?.thumbnailKey

    Column(Modifier.fillMaxSize().fadeTop(statusBarHeight()).verticalScroll(rememberScrollState()).padding(screenPadding(32.dp)), Arrangement.spacedBy(6.dp)) {
        PageTitle("Notificações") { nav.back() }
        Board(gap = 6.dp) {
        Panel("Geral") {
            Toggle("Receber notificações", p.on && allowed, "Vêm do seu servidor, sem outro app no meio") { turn(it) }
            if (p.on && !allowed) Text("O Android está bloqueando. Toque na chave para liberar.", style = Type.Footnote, color = Ink.Warn)
            if (p.on && allowed) {
                val push = Push.state == Push.State.On
                Text(
                    if (push) "Chegam na hora pelo push do Google, mesmo com o app fechado ou fora de casa. Vão criptografadas: o Google não lê."
                    else if (unrestricted) "Chegam em até 3 minutos, sem aviso fixo na barra. Com o app aberto, na hora."
                    else "Chegam em até 15 minutos, ou mais com o celular parado. Para chegarem mais rápido, libere o ClipForge em segundo plano.",
                    style = Type.Footnote, color = Ink.Tertiary,
                )
                if (!push) Text(
                    if (Push.state == Push.State.Broken) "O push do Google não respondeu neste celular. Confira se o Google Play Services está ativo e abra o app de novo."
                    else "Para chegarem na hora, ligue o push do Google no site, em Ajustes › Avisos no celular.",
                    style = Type.Footnote, color = if (Push.state == Push.State.Broken) Ink.Warn else Ink.Tertiary,
                )
                if (!push && !unrestricted) GlassButton("Liberar em segundo plano", Modifier.fillMaxWidth(), icon = Icons.Alert) {
                    runCatching { context.startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${context.packageName}"))) }
                }
                GlassButton("Mandar um exemplo", Modifier.fillMaxWidth(), icon = Icons.Bell) { Notifier.example(context, api, picture) }
                if (!push) Text("Fora de casa, chegam com o Tailscale ligado. O que saiu nesse meio tempo chega quando reconectar.", style = Type.Footnote, color = Ink.Tertiary)
            }
        }
        if (!p.on || !allowed) return@Board

        Panel("Como juntar os posts") {
            Choice("Uma por vídeo", "“Postado no YouTube, Instagram e Facebook · Falta publicar no TikTok”", p.grouping == Grouping.Clip) { set(p.copy(grouping = Grouping.Clip)) }
            Choice("Uma só para tudo", "Uma notificação de postagens que vai somando os vídeos", p.grouping == Grouping.All) { set(p.copy(grouping = Grouping.All)) }
            Choice("Uma por rede", "Cada rede avisa separado", p.grouping == Grouping.Network) { set(p.copy(grouping = Grouping.Network)) }
            if (p.grouping == Grouping.Clip) Toggle("Esperar todas as redes", p.waitAll, "Avisa quando a última terminar, ou depois de 30 minutos. Desligado, a mesma notificação vai se atualizando") { set(p.copy(waitAll = it)) }
            Toggle("Juntar clipes para revisar", p.groupReviews, "“5 clipes para revisar” em vez de cinco avisos") { set(p.copy(groupReviews = it)) }
            Toggle("Tocar só uma vez", p.alertOnce, "Quando uma notificação se atualiza, ela não toca de novo") { set(p.copy(alertOnce = it)) }
        }

        Panel("O que avisar") {
            Kind.entries.forEach { k ->
                Toggle(k.label, p.wants(k), k.hint, trailing = { RoundButton(Icons.Sound, "Som de ${k.label}", size = 40.dp, tint = Ink.Secondary) { openChannel(context, k.name) } }) { set(p.with(k, it)) }
            }
        }

        Panel("De quais redes") {
            Text("Vale para os avisos de posts.", style = Type.Footnote, color = Ink.Tertiary)
            PLATFORMS.forEach { n -> Toggle(platformName(n), n !in p.muted) { set(p.copy(muted = if (it) p.muted - n else p.muted + n)) } }
        }

        Panel("Horário de silêncio") {
            Toggle("Silenciar num horário", p.quiet, "As notificações chegam sem som nem vibração") { set(p.copy(quiet = it)) }
            if (p.quiet) {
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp)) {
                    listOf(true to "Das ${hour(p.quietFrom)}", false to "Até ${hour(p.quietTo)}").forEach { (from, label) ->
                        GlassButton(label, Modifier.weight(1f)) {
                            sheets.show(if (from) "Silenciar a partir de" else "Silenciar até") {
                                val m = if (from) p.quietFrom else p.quietTo
                                var t by remember { mutableStateOf(LocalTime.of(m / 60, m % 60)) }
                                TimeWheels(t) { t = it }
                                GlassButton("Salvar", Modifier.fillMaxWidth(), Look.Solid) {
                                    val v = t.hour * 60 + t.minute
                                    set(if (from) p.copy(quietFrom = v) else p.copy(quietTo = v)); sheets.hide()
                                }
                            }
                        }
                    }
                }
                Toggle("Falhas tocam mesmo assim", p.failuresBreakQuiet, "Um post que falhou fura o silêncio") { set(p.copy(failuresBreakQuiet = it)) }
                Toggle("Nem mostrar", p.hideInQuiet, "Nada aparece nesse horário. Fica só em Avisos, dentro do app") { set(p.copy(hideInQuiet = it)) }
            }
        }

        Panel("Aparência") {
            Toggle("Foto do vídeo", p.picture, "A capa do clipe ao lado do texto") { set(p.copy(picture = it)) }
            Toggle("Botões para abrir o post", p.links, "Abre direto no YouTube, Instagram ou Facebook") { set(p.copy(links = it)) }
            Toggle("Esconder na tela bloqueada", p.privateOnLock, "Mostra só “ClipForge”, sem o nome do vídeo") { set(p.copy(privateOnLock = it)) }
            Toggle("Avisar com o app aberto", p.whileOpen, "Desligado, nada aparece enquanto você usa o app") { set(p.copy(whileOpen = it)) }
            GlassButton("Sons e canais no Android", Modifier.fillMaxWidth(), icon = Icons.Sound) {
                Notifier.channels(context)
                runCatching { context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)) }
            }
        }
        Text(
            "Se você usa o ntfy, tire o tópico dele em Ferramentas › Configurações do ClipForge para não receber em dobro.",
            Modifier.padding(horizontal = 20.dp, vertical = 14.dp), style = Type.Footnote, color = Ink.Tertiary,
        )
        }
    }
}

private fun hour(minutes: Int) = "%02d:%02d".format(minutes / 60, minutes % 60)

private fun openChannel(context: Context, id: String) {
    Notifier.channels(context)
    if (context.getSystemService(NotificationManager::class.java).getNotificationChannel(id) != null) runCatching {
        context.startActivity(Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName).putExtra(Settings.EXTRA_CHANNEL_ID, id))
    }
}

/** One of a few, with what it means under it. */
@Composable
fun Choice(title: String, detail: String, on: Boolean, onPick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().pressable(label = title, role = Role.RadioButton, sink = 0.98f, onClick = onPick).well()
            .then(if (on) Modifier.background(LocalAccent.current.soft) else Modifier).padding(16.dp),
        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, style = Type.Subhead)
            Text(detail, style = Type.Footnote, color = Ink.Secondary)
        }
        Box(Modifier.size(20.dp)) { if (on) Icon(Icons.Check, "Escolhido", Modifier.size(20.dp), LocalAccent.current.light) }
    }
}

/** Back, and the page's name, on a screen opened over the tabs. */
@Composable
fun PageTitle(text: String, trailing: @Composable RowScope.() -> Unit = {}, onBack: () -> Unit) {
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        RoundButton(Icons.Back, "Voltar", onClick = onBack)
        LargeTitle(text, Modifier.weight(1f), Type.Title)
        trailing()
    }
}

/** A thing to do, on its own line: an icon, a name and what it does. */
@Composable
fun ActionRow(icon: androidx.compose.ui.graphics.vector.ImageVector, title: String, detail: String = "", color: Color = Ink.Primary, enabled: Boolean = true, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().pressable(enabled, title, sink = 0.98f, onClick = onClick).heightIn(min = 52.dp).padding(vertical = 4.dp),
        Arrangement.spacedBy(16.dp), Alignment.CenterVertically,
    ) {
        Icon(icon, null, Modifier.size(21.dp), if (!enabled) Ink.Tertiary else if (color == Ink.Primary) LocalAccent.current.light else color)
        Column(Modifier.weight(1f)) {
            Text(title, style = Type.Subhead, color = if (enabled) color else Ink.Tertiary)
            if (detail.isNotEmpty()) Text(detail, style = Type.Footnote, color = Ink.Tertiary, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        Icon(Icons.Forward, null, Modifier.size(17.dp), Ink.Tertiary)
    }
}
