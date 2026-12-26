/** Settings for what shows outside the app: the gallery of widgets, and the live notification. */
package app.clipforge.android.ui

import android.Manifest
import android.content.Intent
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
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
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.clipforge.android.data.*
import app.clipforge.android.live.*
import kotlinx.coroutines.delay
import java.time.Duration
import java.time.Instant

/** What the server last said, and the covers in it. */
@Composable
private fun rememberPulse(): Pair<Pulse, Map<String, ImageBitmap>> {
    val context = LocalContext.current
    val api = LocalApi.current
    var pulse by remember { mutableStateOf(Pulse()) }
    var art by remember { mutableStateOf(emptyMap<String, ImageBitmap>()) }
    LaunchedEffect(Unit) { pulse = Pulse.last(context) }
    WhileVisible(Unit, 120_000) { pulse = try { Pulse.fetch(context, api) } catch (e: java.io.IOException) { pulse } }
    LaunchedEffect(pulse) { if (!pulse.empty) art = Widgets.pictures(context, Face.entries.flatMap { it.pictures(pulse).filterNotNull() }) }
    return pulse to art
}

@Composable
fun WidgetsScreen() = Lit(Accent(190f)) {
    val app = LocalApp.current
    val nav = LocalNav.current
    val context = LocalContext.current
    val (pulse, art) = rememberPulse()
    var ground by remember { mutableFloatStateOf(Widgets.ground(context)) }
    var placed by remember { mutableStateOf(emptyMap<String, Int>()) }
    WhileVisible(Unit, 3_000) { placed = Widgets.names.associateWith { Widgets.placed(context, it).size } }
    fun place(name: String) { if (!Widgets.place(context, name)) app.tell("Sua tela inicial não aceita pedidos de widget. Segure um espaço vazio nela, toque em Widgets e procure ClipForge.", bad = true) }

    LazyColumn(Modifier.fillMaxSize().fadeTop(statusBarHeight()), contentPadding = screenPadding(32.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        item { PageTitle("Widgets") { nav.back() } }
        item {
            Text("Toque em Adicionar e o celular põe na tela inicial. Depois, segure o widget para mudar o tamanho: o desenho se ajusta. Eles se atualizam sozinhos a cada 15 minutos, quando chega novidade e quando um post sai.", Modifier.padding(horizontal = 20.dp), style = Type.Body, color = Ink.Secondary)
        }
        item {
            Panel("Fundo") {
                ChipRow { listOf("Sólido" to 1f, "Vidro" to 0.62f, "Transparente" to 0f).forEach { (word, v) -> Chip(word, ground == v) { ground = v; Widgets.setGround(context, v) } } }
            }
        }
        item {
            // The turning one: here it turns too.
            var at by remember { mutableIntStateOf(0) }
            LaunchedEffect(Unit) { while (true) { delay(3_500); at++ } }
            Offer("Rodízio", "Views, próximo post, redes, campeão e Lumi passando sozinhos", placed[Widgets.TURNING] ?: 0, { place(Widgets.TURNING) }) {
                AnimatedContent(at, Modifier.fillMaxWidth().aspectRatio(2.05f), { (slideInVertically(tween(620, easing = Motion.Out)) { it / 4 } + fadeIn(tween(620))) togetherWith (slideOutVertically(tween(460)) { -it / 6 } + fadeOut(tween(460))) }, label = "turning") { n ->
                    Moving(Widgets.turning[n % Widgets.turning.size], pulse, art, ground, Modifier.fillMaxSize())
                }
            }
        }
        items(Face.entries, { it.name }) { f ->
            Offer(f.title, f.detail, placed[f.name] ?: 0, { place(f.name) }) {
                val shape = when (f.cells) { 2 to 2 -> Modifier.width(176.dp).aspectRatio(1f); 4 to 1 -> Modifier.fillMaxWidth().aspectRatio(4f); 4 to 3 -> Modifier.fillMaxWidth().aspectRatio(1.4f); else -> Modifier.fillMaxWidth().aspectRatio(2.05f) }
                Moving(f, pulse, art, ground, shape)
            }
        }
    }
}

/** The widget as it will look, coming in once. */
@Composable
private fun Moving(face: Face, pulse: Pulse, art: Map<String, ImageBitmap>, ground: Float, modifier: Modifier) {
    val t = remember { Animatable(0f) }
    LaunchedEffect(pulse.empty) { if (!pulse.empty) t.animateTo(1f, tween(1500, easing = LinearEasing)) }
    val time = seconds()
    Box(modifier.clip(RoundedCornerShape(24.dp)).background(Color.White.copy(alpha = 0.05f))) {
        if (pulse.empty) Box(Modifier.fillMaxSize(), Alignment.Center) { Spinner() } else FaceView(face, pulse, Modifier.fillMaxSize(), art, { t.value }, { time.value }, ground = ground)
    }
}

@Composable
private fun Offer(title: String, detail: String, placed: Int, onPlace: () -> Unit, preview: @Composable () -> Unit) =
    Column(Modifier.fillMaxWidth().glass().padding(14.dp), Arrangement.spacedBy(12.dp)) {
        Box(Modifier.fillMaxWidth(), Alignment.Center) { preview() }
        Row(Modifier.padding(start = 6.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(title, style = Type.Headline)
                Text(if (placed > 0) "Na tela inicial${if (placed > 1) ", $placed vezes" else ""}" else detail, style = Type.Footnote, color = if (placed > 0) Ink.Good else Ink.Secondary)
            }
            GlassButton("Adicionar", icon = Icons.Plus, onClick = onPlace)
        }
    }

@Composable
fun LiveSettingsScreen() = Lit(Accent(225f)) {
    val app = LocalApp.current
    val nav = LocalNav.current
    val context = LocalContext.current
    val (pulse, art) = rememberPulse()
    var p by remember { mutableStateOf(LiveNote.prefs(context)) }
    var promoted by remember { mutableStateOf(LiveNote.promoted(context)) }
    WhileVisible(Unit, 2_000) { promoted = LiveNote.promoted(context); LiveNote.prefs(context).let { if (it.on != p.on) p = it } }
    fun set(new: LivePrefs) { p = new; LiveNote.setPrefs(context, new) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok -> if (ok) set(p.copy(on = true)) else app.tell("O Android bloqueou as notificações do ClipForge. Libere em Configurações › Apps.", bad = true) }

    Column(Modifier.fillMaxSize().fadeTop(statusBarHeight()).verticalScroll(rememberScrollState()).padding(screenPadding(32.dp)), Arrangement.spacedBy(6.dp)) {
        PageTitle("Ao vivo e Now Bar") { nav.back() }
        Text("Uma notificação que fica viva enquanto você quiser: na Now Bar, na tela bloqueada e num balãozinho ao lado do relógio.", Modifier.padding(horizontal = 20.dp, vertical = 6.dp), style = Type.Body, color = Ink.Secondary)
        NowBar(pulse, art, p)
        Board(gap = 6.dp) {
            Panel("Geral") {
                Toggle("Mostrar ao vivo", p.on, "Fica fixa até você desligar aqui ou no botão dela") { on -> if (on && !Notifier.allowed(context)) ask.launch(Manifest.permission.POST_NOTIFICATIONS) else set(p.copy(on = on)) }
                if (p.on && Build.VERSION.SDK_INT >= 36 && (!promoted || LiveNote.samsung)) {
                    if (LiveNote.samsung) {
                        Text("Na Samsung, a Now Bar com o nome do ClipForge depende de uma opção do desenvolvedor. Sem ela, isto fica só como notificação fixa.", style = Type.Footnote, color = Ink.Secondary)
                        Steps(
                            "Em Configurações › Sobre o telefone › Informações do software, toque 7 vezes em Número de compilação.",
                            "Toque no botão abaixo e procure por “notificações ao vivo para todos os apps”. O nome pode mudar um pouco.",
                            "Ligue essa opção. Depois desligue e ligue “Mostrar ao vivo” aqui em cima.",
                        )
                        GlassButton("Opções do desenvolvedor", Modifier.fillMaxWidth(), Look.Solid, Icons.Settings) {
                            runCatching { context.startActivity(Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS)) }.onFailure { app.tell("Ligue primeiro as opções do desenvolvedor, no passo 1.", bad = true) }
                        }
                    }
                    else Text("O celular ainda não deixa o ClipForge aparecer ao vivo.", style = Type.Footnote, color = Ink.Warn)
                    GlassButton(if (LiveNote.samsung) "Notificações ao vivo do app" else "Liberar ao vivo", Modifier.fillMaxWidth(), icon = Icons.Check) {
                        val page = Intent("android.settings.APP_NOTIFICATION_PROMOTION_SETTINGS").putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                        runCatching { context.startActivity(page) }.recoverCatching { context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)) }
                    }
                }
                if (Build.VERSION.SDK_INT < 36) Text("A Now Bar com apps precisa do Android 16. Neste celular ela aparece como notificação fixa.", style = Type.Footnote, color = Ink.Tertiary)
            }
            Panel("O que mostrar") {
                LiveKind.entries.forEach { k -> Toggle(k.label, k in p.show, k.hint) { on -> set(p.copy(show = if (on) LiveKind.entries.filter { it in p.show || it == k } else p.show - k)) } }
                if (p.show.isEmpty()) Text("Escolha pelo menos uma.", style = Type.Footnote, color = Ink.Warn)
            }
            if (p.show.size > 1) Panel("Com mais de uma") {
                Choice("Alternar sozinha", "Troca a cada atualização", p.turning) { set(p.copy(turning = true)) }
                Choice("Trocar no botão", "Fica na mesma até você tocar em Próximo", !p.turning) { set(p.copy(turning = false)) }
                Text("Nos últimos 10 minutos antes de um post, a contagem dele vem na frente.", style = Type.Footnote, color = Ink.Tertiary)
            }
            Panel("Ritmo") {
                Text("Atualizar a cada", style = Type.Subhead)
                ChipRow { listOf(2, 5, 10, 15, 30).forEach { n -> Chip("$n min", p.every == n) { set(p.copy(every = n)) } } }
                Text("Só com a tela ligada, para não gastar bateria. O relógio da contagem anda sozinho, segundo a segundo.", style = Type.Footnote, color = Ink.Tertiary)
                Text("Quando aparecer", style = Type.Subhead)
                ChipRow { listOf(0 to "Sempre", 1 to "1h antes de um post", 3 to "3h antes", 6 to "6h antes").forEach { (n, word) -> Chip(word, p.near == n) { set(p.copy(near = n)) } } }
            }
            Panel("Aparência") {
                Toggle("Imagem", p.picture, "A capa do vídeo ou a Lumi ao lado do texto") { set(p.copy(picture = it)) }
                Toggle("Animação", p.motion, "O número sobe e a barra enche quando a notificação muda, por um segundo e meio. Só com a tela ligada") { set(p.copy(motion = it)) }
                Toggle("Esconder na tela bloqueada", p.private, "Mostra só que há uma notificação") { set(p.copy(private = it)) }
            }
        }
    }
}

/** The bar as the phone draws it, going through what was chosen. */
@Composable
private fun NowBar(pulse: Pulse, art: Map<String, ImageBitmap>, prefs: LivePrefs) {
    val time = seconds()
    val tick by remember { derivedStateOf { time.value.toInt() } }
    val cards = remember(pulse, prefs.show, tick / 30) { prefs.show.mapNotNull { LiveNote.card(it, pulse) } }
    if (cards.isEmpty()) return
    AnimatedContent((tick / 4) % cards.size, Modifier.fillMaxWidth(), { (slideInVertically(tween(520, easing = Motion.Out)) { it / 2 } + fadeIn(tween(520))) togetherWith (slideOutVertically(tween(360)) { -it / 2 } + fadeOut(tween(360))) }, label = "bar") { i ->
        val card = cards.getOrNull(i) ?: return@AnimatedContent
        val left = card.until?.let { tick; Duration.between(Instant.now(), it) }
        val grown = remember { Animatable(if (prefs.motion) 0f else 1f) }
        LaunchedEffect(Unit) { grown.animateTo(1f, tween(1300, easing = Motion.Out)) }
        Row(Modifier.fillMaxWidth().clip(Shapes.Pill).background(Color(0xFF17171C)).background(androidx.compose.ui.graphics.Brush.horizontalGradient(listOf(Color(card.color).copy(alpha = 0.30f), Color.Transparent))).padding(start = 12.dp, end = 20.dp, top = 10.dp, bottom = 10.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            val cover = card.cover?.let(art::get)
            Box(Modifier.size(50.dp).drawBehind {
                val line = androidx.compose.ui.graphics.drawscope.Stroke(3.dp.toPx(), cap = StrokeCap.Round)
                drawCircle(Color(card.color).copy(alpha = 0.26f), size.width / 2 - 2.dp.toPx(), style = line)
                val at = Offset(2.dp.toPx(), 2.dp.toPx())
                drawArc(Color(card.color), -90f, 360f * (card.progress ?: 1000) / 1000f * grown.value, false, at, androidx.compose.ui.geometry.Size(size.width - at.x * 2, size.height - at.y * 2), style = line)
            }.padding(5.5.dp).clip(Shapes.Pill).background(Color(card.color).copy(alpha = 0.30f)), Alignment.Center) {
                if (cover != null) androidx.compose.foundation.Image(cover, null, Modifier.fillMaxSize(), contentScale = androidx.compose.ui.layout.ContentScale.Crop) else Lumi(34.dp, mood = card.mood)
            }
            Column(Modifier.weight(1f), Arrangement.spacedBy(3.dp)) {
                Text(if (grown.value < 1f) card.counting?.invoke(grown.value) ?: card.title else card.title, style = Type.Subhead, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(card.text, style = Type.Caption, color = Ink.Secondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (card.progress != null) Spacer(Modifier.fillMaxWidth().padding(top = 3.dp).height(5.dp).drawBehind {
                    val parts = card.parts.ifEmpty { listOf(Mark(1000, card.color)) }
                    val whole = parts.sumOf { it.at }.toFloat()
                    var x = 0f
                    parts.forEachIndexed { n, m ->
                        val long = size.width * m.at / whole
                        val end = x + long - if (n < parts.lastIndex) 5.dp.toPx() else 0f
                        drawLine(Color(m.color).copy(alpha = 0.28f), Offset(x + 2, center.y), Offset(end.coerceAtLeast(x + 2), center.y), size.height, StrokeCap.Round)
                        val done = (size.width * card.progress / 1000f * grown.value).coerceAtMost(end)
                        if (done > x) drawLine(Color(m.color), Offset(x + 2, center.y), Offset(done.coerceAtLeast(x + 2), center.y), size.height, StrokeCap.Round)
                        x += long
                    }
                    card.marks.forEach { drawCircle(Color.White, 3.4.dp.toPx(), Offset(size.width * it.at / 1000f, center.y)); drawCircle(Color(it.color), 2.4.dp.toPx(), Offset(size.width * it.at / 1000f, center.y)) }
                })
            }
            Text(if (left != null && left.toHours() < 24) ticking(left) else card.chip, style = Type.Headline.copy(fontFeatureSettings = "tnum"), color = Color(card.color))
        }
    }
}
