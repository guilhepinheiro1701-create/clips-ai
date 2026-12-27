/** Modos de postagem: nothing changes until the owner has seen what would go out and confirmed it. */
package app.clipforge.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.clipforge.android.data.*
import kotlinx.coroutines.delay
import java.time.Instant
import java.time.LocalTime

private val PostingMode.icon get() = when (this) { PostingMode.Manual -> Icons.Edit; PostingMode.Approved -> Icons.Check; PostingMode.Free -> Icons.FastForward }
private val Privacy = listOf("PUBLIC_TO_EVERYONE" to "Todos", "MUTUAL_FOLLOW_FRIENDS" to "Amigos", "FOLLOWER_OF_CREATOR" to "Seguidores", "SELF_ONLY" to "Só eu")

/** What the last visit saw, so opening the page again does not start blank. */
internal object ModeMemory { var state: ModeState? = null }

@Composable
fun ModesScreen() = Lit(Accent(20f)) {
    val app = LocalApp.current
    val api = LocalApi.current
    val nav = LocalNav.current
    val sheets = LocalSheets.current
    var state by remember { mutableStateOf(ModeMemory.state) }
    var draft by remember { mutableStateOf(state?.settings) }
    var trial by remember { mutableStateOf<ModeState?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    fun keep(s: ModeState) { state = s; ModeMemory.state = s; draft = s.settings; trial = null }
    suspend fun load() { problem = null; app.attempt({ problem = it }) { val s = api.modes(); if (draft == state?.settings) keep(s) } }
    LaunchedEffect(Unit) { load() }
    val changed = draft != null && draft != state?.settings
    LaunchedEffect(draft) {
        trial = null
        val d = draft
        if (d != null && changed && d.mode != "manual") { delay(350); app.attempt({}) { trial = api.tryModes(d) } }
    }

    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().fadeTop(statusBarHeight()).verticalScroll(rememberScrollState()).padding(screenPadding(if (changed) 130.dp else 32.dp)), Arrangement.spacedBy(12.dp)) {
            PageTitle("Modos de postagem") { nav.back() }
            val now = state
            val d = draft
            if (now == null || d == null) { Loading(problem) { app.act { load() } }; return@Column }
            val mode = PostingMode.of(d.mode)
            val on = mode != PostingMode.Manual
            PostingMode.entries.forEach { m -> ModeCard(m, m == mode, m.id == now.settings.mode) { draft = d.copy(mode = m.id) } }
            if (on) Board(gap = 12.dp) {
                Panel("Horários") {
                    Chips {
                        d.times.forEach { t -> Chip(if (d.times.size > 1) "$t  ×" else t, true) { if (d.times.size > 1) draft = d.copy(times = d.times - t) } }
                        if (d.times.size < 8) Chip("+ Horário", false) {
                            sheets.show("Novo horário") {
                                var t by remember { mutableStateOf(LocalTime.of(18, 0)) }
                                TimeWheels(t) { t = it }
                                GlassButton("Adicionar", Modifier.fillMaxWidth(), Look.Solid) { draft?.let { x -> draft = x.copy(times = (x.times + "%02d:%02d".format(t.hour, t.minute)).distinct().sorted()) }; sheets.hide() }
                            }
                        }
                    }
                    Text("${count(d.times.size, "post")} por dia em cada rede, no horário de Brasília. YouTube aceita até 6 e TikTok até 5; o resto fica para o dia seguinte.", style = Type.Footnote, color = Ink.Tertiary)
                    d.platforms.forEach { p ->
                        val pace = now.pace[p]
                        if (pace != null && pace.held && pace.most < d.times.size) Text("${platformName(p)}: ${count(pace.most, "post")} por dia por enquanto. A maioria dos últimos vídeos quase não foi mostrada, sinal de post demais. Quando um passar de mil views, o ritmo sobe sozinho.", style = Type.Footnote, color = Ink.Warn)
                    }
                }
                Panel("Redes") {
                    PLATFORMS.forEach { p ->
                        val there = p in now.connected
                        Toggle(platformName(p), there && p in d.platforms, if (there) "" else "Sem conta conectada", enabled = there) { yes -> draft = d.copy(platforms = PLATFORMS.filter { if (it == p) yes else it in d.platforms }) }
                    }
                    if ("tiktok" in d.platforms && "tiktok" in now.connected) {
                        Text("Quem vê no TikTok", Modifier.padding(top = 6.dp), style = Type.Subhead)
                        Chips { Privacy.forEach { (id, name) -> Chip(name, (d.tiktokPrivacy ?: TIKTOK_PUBLIC) == id) { draft = d.copy(tiktokPrivacy = id) } } }
                    }
                }
                if (mode == PostingMode.Free) Panel("Limites do Sem leis") {
                    Toggle("Renderizar sozinho", d.autoRender, "Clipes de projetos novos, do mais bem avaliado para o menos, quando a fila esvazia") { draft = d.copy(autoRender = it) }
                    Toggle("Incluir clipes antigos", d.includeOld, "Também posta o que já estava pronto antes") { draft = d.copy(includeOld = it) }
                    Text("Nota mínima", Modifier.padding(top = 6.dp), style = Type.Subhead)
                    Chips { listOf(0, 50, 60, 70, 80, 90).forEach { n -> Chip(if (n == 0) "Sem mínimo" else "$n", d.minScore == n) { draft = d.copy(minScore = n) } } }
                }
                val list = if (changed) trial?.next else now.next
                Panel(if (changed) "O que vai sair" else "Na fila do modo") {
                    if (list == null) Box(Modifier.fillMaxWidth().padding(20.dp), Alignment.Center) { Spinner() }
                    else if (list.isEmpty()) Text(if (mode == PostingMode.Approved) "Nenhum clipe aprovado esperando. Aprove na Revisão e ele aparece aqui." else "Nenhum clipe esperando. O próximo que ficar pronto entra aqui.", style = Type.Subhead, color = Ink.Secondary)
                    else {
                        list.take(30).forEach { x ->
                            Row(Modifier.fillMaxWidth().heightIn(min = 44.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                                Column(Modifier.weight(1f)) {
                                    Text(x.title, style = Type.Subhead, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    Text(platformName(x.platform), style = Type.Footnote, color = Ink.Tertiary)
                                }
                                Text(runCatching { Instant.parse(x.at).dayAndTime() }.getOrDefault(""), style = Type.Footnote, color = Ink.Secondary)
                            }
                        }
                        if (list.size > 30) Text("E mais ${list.size - 30}.", style = Type.Footnote, color = Ink.Tertiary)
                    }
                    if (!changed) now.skipped.forEach { Text("${platformName(it.platform)}: ${it.why}", style = Type.Footnote, color = Ink.Warn) }
                }
            }
        }
        if (changed) draft?.let { d ->
            val mode = PostingMode.of(d.mode)
            fun save() = app.act { keep(api.setModes(d)); app.tell(if (mode == PostingMode.Manual) "Modo Manual ligado" else "Modo ${mode.label} ligado"); app.refresh() }
            Row(
                Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(16.dp).widthIn(max = 560.dp).floatingGlass(LocalBackdrop.current, Shapes.Pane).padding(10.dp),
                Arrangement.spacedBy(10.dp),
            ) {
                GlassButton("Descartar", Modifier.weight(1f)) { draft = state?.settings }
                GlassButton(if (mode == PostingMode.Manual) "Voltar ao Manual" else "Revisar e ligar", Modifier.weight(1.4f), Look.Solid, enabled = mode == PostingMode.Manual || d.platforms.isNotEmpty()) {
                    if (mode == PostingMode.Manual) save()
                    else sheets.show("Ligar o ${mode.label}?") {
                        val n = trial?.next?.size ?: 0
                        Text(
                            (if (n > 0) "${count(n, "post")} ${if (n == 1) "entra" else "entram"} na Agenda agora. " else "Nada entra na Agenda agora. ") + "Depois disso, " +
                                (if (mode == PostingMode.Free) "todo clipe pronto é postado nas suas contas sem você ver antes" else "cada clipe que você aprovar é postado nas suas contas sem outro toque") +
                                ". O primeiro sai no mínimo 30 minutos depois de agendado.",
                            style = Type.Subhead, color = Ink.Secondary,
                        )
                        GlassButton("Ligar", Modifier.fillMaxWidth(), Look.Solid) { save(); sheets.hide() }
                    }
                }
            }
        }
    }
}

@Composable
private fun ModeCard(m: PostingMode, picked: Boolean, live: Boolean, onPick: () -> Unit) {
    val hue = Accent(m.hue)
    Row(
        Modifier.fillMaxWidth().pressable(label = m.label, role = Role.RadioButton, sink = 0.98f, onClick = onPick).glass().then(if (picked) Modifier.background(hue.soft) else Modifier).padding(16.dp),
        Arrangement.spacedBy(14.dp), Alignment.CenterVertically,
    ) {
        Box(Modifier.size(46.dp).well().background(hue.soft), Alignment.Center) { Icon(m.icon, null, Modifier.size(22.dp), hue.light) }
        Column(Modifier.weight(1f), Arrangement.spacedBy(3.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(m.label, style = Type.Headline)
                if (live) Status("Ligado", Ink.Good)
            }
            Text(m.detail, style = Type.Footnote, color = Ink.Secondary)
        }
        Box(Modifier.size(20.dp)) { if (picked) Icon(Icons.Check, "Escolhido", Modifier.size(20.dp), hue.light) }
    }
}

/** Every choice in view: these are picked, not browsed, so they wrap instead of running off the side. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Chips(content: @Composable FlowRowScope.() -> Unit) =
    FlowRow(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp), content = content)
