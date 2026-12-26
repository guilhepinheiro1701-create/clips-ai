/** Rotinas da Samsung: what to choose for one of our conditions (opened by Samsung's app), and the page that explains it. */
package app.clipforge.android.ui

import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import app.clipforge.android.data.*
import app.clipforge.android.live.*

val Cause.icon: ImageVector get() = when (this) {
    Cause.DayViews, Cause.WeekViews -> Icons.Trend
    Cause.VideoViews -> Icons.Star
    Cause.Posted -> Icons.Send
    Cause.Failed -> Icons.Alert
    Cause.Before -> Icons.Clock
    Cause.Review -> Icons.Review
    Cause.Place -> Icons.Trophy
}

/**
 * Samsung's app opens it by one of its other names in the manifest, whose last word is the condition's (or the light's)
 * tag, with what was chosen before, and waits for what is chosen now.
 */
class RoutineActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        val clear = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT)
        enableEdgeToEdge(clear, clear)
        super.onCreate(savedInstanceState)
        val tag = intent.component?.className.orEmpty().substringAfterLast('.')
        val before = intent.getStringExtra("parameterValues")
        fun done(values: String) { setResult(RESULT_OK, Intent().putExtra("intent_params", values)); finish() }
        val cause = Cause.of(tag)
        if (cause == null && tag != RoutineDoor.EDGE) return finish()
        setContent {
            ClipForgeTheme {
                Box(Modifier.fillMaxSize().background(Ink.Night)) {
                    if (cause != null) WishScreen(Written.wish(cause, before), ::finish) { done(Written.of(it)) }
                    else ColourScreen(RoutineDoor.colour(before).first, ::finish) { done(Written.write("colour" to it)) }
                }
            }
        }
    }
}

@Composable
private fun Setup(title: String, hue: Float, onBack: () -> Unit, ready: Boolean, onDone: () -> Unit, content: @Composable ColumnScope.() -> Unit) = Lit(Accent(hue)) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).imePadding().padding(screenPadding(32.dp)), Arrangement.spacedBy(14.dp)) {
        PageTitle(title) { onBack() }
        content()
        GlassButton("Concluir", Modifier.fillMaxWidth(), Look.Solid, Icons.Check, enabled = ready, onClick = onDone)
    }
}

@Composable
fun WishScreen(start: Wish, onBack: () -> Unit, onDone: (Wish) -> Unit) {
    var w by remember { mutableStateOf(start) }
    val cause = w.cause
    val views = cause.unit == "views"
    Setup(cause.label, 150f, onBack, w.ready, { onDone(w) }) {
        Say(cause.hint + ".")
        if (cause.amounts.isNotEmpty()) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                cause.amounts.forEach { n -> Chip(when (cause) { Cause.Before -> "$n min"; Cause.Place -> "${n}º"; else -> whole(n.toDouble()) }, w.amount == n) { w = w.copy(amount = n) } }
            }
            Field(if (w.amount == 0) "" else w.amount.toString(), "Outro número", keyboard = KeyboardOptions(keyboardType = KeyboardType.Number)) { t -> w = w.copy(amount = t.filter(Char::isDigit).take(if (views) 9 else 3).toIntOrNull() ?: 0) }
        }
        if (cause.networks) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Chip("Todas as redes", w.network == null) { w = w.copy(network = null) }
            PLATFORMS.forEach { n -> Chip(platformName(n), w.network == n) { w = w.copy(network = n) } }
        }
        if (views) Say("As redes contam as views com atraso, às vezes de um dia. O celular confere a cada 15 minutos.", Ink.Tertiary)
        if (cause.event) Say("Fica verdadeiro por 2 minutos e volta. Se a rotina muda algo que deve continuar, desligue nela a volta ao normal no fim.", Ink.Tertiary)
    }
}

@Composable
private fun ColourScreen(start: String, onBack: () -> Unit, onDone: (String) -> Unit) {
    val context = LocalContext.current
    var name by remember { mutableStateOf(start) }
    val hue = RoutineDoor.Colours.first { it.first == name }.second
    Setup("Luz na borda", hue, onBack, true, { onDone(name) }) {
        Say("Dá a volta na tela por 5 segundos. Com a tela apagada, espera você ligar.")
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) { RoutineDoor.Colours.forEach { (word, h) -> Chip(word, word == name) { name = word; if (Glow.possible(context)) Glow.show(context, h) } } }
    }
}

@Composable
fun RoutinesScreen() = Lit(Accent(150f)) {
    val app = LocalApp.current
    val nav = LocalNav.current
    val context = LocalContext.current
    var over by remember { mutableStateOf(Glow.overApps(context)) }
    var heard by remember { mutableStateOf(Routines.heard(context)) }
    var using by remember { mutableStateOf(Routines.watches(context).values.toList()) }
    WhileVisible(Unit, 1_500) { over = Glow.overApps(context); heard = Routines.heard(context); using = Routines.watches(context).values.toList() }

    Column(Modifier.fillMaxSize().fadeTop(statusBarHeight()).verticalScroll(rememberScrollState()).padding(screenPadding(32.dp)), Arrangement.spacedBy(6.dp)) {
        PageTitle("Rotinas da Samsung") { nav.back() }
        Board(gap = 6.dp) {
            Panel("No app Modos e Rotinas") {
                Say("O ClipForge entra na lista do “Se” e do “Então” das Rotinas, junto com as opções do celular. Você monta tudo lá.")
                Row(horizontalArrangement = Arrangement.spacedBy(9.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(9.dp).clip(Shapes.Pill).background(if (heard != null) Ink.Good else Ink.Tertiary))
                    Say(heard?.let { "As Rotinas falaram com o ClipForge às ${it.time()}" } ?: "As Rotinas ainda não falaram com o ClipForge neste celular", if (heard != null) Ink.Primary else Ink.Secondary)
                }
                GlassButton("Abrir Modos e Rotinas", Modifier.fillMaxWidth(), Look.Solid, Icons.External) {
                    val page = context.packageManager.getLaunchIntentForPackage(Routines.APP)
                    if (page == null || runCatching { context.startActivity(page) }.isFailure) app.tell("Abra em Configurações › Modos e Rotinas.", bad = true)
                }
                if (heard == null) Say("Se o ClipForge não aparecer nas listas, feche o app Modos e Rotinas, abra de novo e procure por “ClipForge” ou no fim da lista.", Ink.Tertiary)
            }
            if (using.isNotEmpty()) Panel("Em uso agora") {
                using.forEach { u -> Line(u.wish.cause.icon, u.wish.cause.label, u.wish.label) }
            }
            Panel("Opções do “Se”") { Cause.entries.forEach { Line(it.icon, it.label, it.hint) } }
            Panel("Opções do “Então”") {
                Line(Icons.Bell, "Notificação ao vivo", "Liga ou desliga a Now Bar do ClipForge")
                Line(Icons.Bell, "Avisos do ClipForge", "Liga ou desliga as notificações do app")
                Line(Icons.Wand, "Luz na borda", "Uma luz colorida dá a volta na tela")
                if (!over) {
                    Say("A luz precisa da permissão “Aparecer em cima”.", Ink.Warn)
                    GlassButton("Permitir", Modifier.fillMaxWidth(), icon = Icons.External) { runCatching { context.startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, "package:${context.packageName}".toUri())) } }
                }
                GlassButton("Ver a luz", Modifier.fillMaxWidth(), icon = Icons.Play) { Glow.show(context, 285f) }
            }
            Panel("Exemplos") {
                Steps(
                    "Às 22:00: no “Se”, escolha Horário. No “Então”, ClipForge › Notificação ao vivo › Desligar.",
                    "1.000 views em um dia: no “Se”, ClipForge › Views em um dia › 1.000. No “Então”, ClipForge › Luz na borda.",
                    "Um post falhou: no “Se”, ClipForge › Um post falhou. No “Então”, qualquer coisa do celular: som, lanterna, papel de parede.",
                )
            }
        }
    }
}

@Composable
private fun Line(icon: ImageVector, title: String, detail: String) = Row(Modifier.fillMaxWidth().padding(vertical = 5.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
    androidx.compose.material3.Icon(icon, null, Modifier.size(22.dp), LocalAccent.current.light)
    Column(Modifier.weight(1f)) { Text(title, style = Type.Body, color = Ink.Primary); Text(detail, style = Type.Footnote, color = Ink.Secondary) }
}
