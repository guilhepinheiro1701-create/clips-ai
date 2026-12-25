/**
 * Concorrentes: the channels the owner follows, which of their videos took off, and what those share.
 * The site's /rivals (src/features/rivals); every number is measured against each channel's own usual.
 */
package app.clipforge.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.clipforge.android.data.*
import coil3.compose.AsyncImage
import java.time.Duration
import java.time.Instant
import java.util.Locale

internal val RivalAccent = Accent(48f)
private val Windows = listOf(7 to "7 dias", 30 to "30 dias", 90 to "90 dias")
private val Pt = Locale.forLanguageTag("pt-BR")
private fun tenth(n: Double) = String.format(Pt, "%.1f", n).removeSuffix(",0")
private fun times(n: Double) = (if (n >= 10) String.format(Pt, "%.0f", n) else tenth(n)) + "x"
private fun maybe(n: Double?) = n?.let(::compact) ?: "–"

private fun ago(iso: String?): String {
    val at = iso?.let { runCatching { Instant.parse(it) }.getOrNull() } ?: return "sem data"
    val hours = Duration.between(at, Instant.now()).toHours()
    return if (hours < 1) "agora há pouco" else if (hours < 24) "há $hours h" else "há ${count((hours / 24).toInt(), "dia")}"
}

/** The last answer, drawn at once when the screen opens again. */
object RivalsMemory { var last: RvReport? = null }

@Composable
fun RivalsScreen(first: String? = null) = Lit(RivalAccent) {
    val app = LocalApp.current
    val api = LocalApi.current
    val nav = LocalNav.current
    val sheets = LocalSheets.current
    val context = LocalContext.current
    var side by rememberSaveable { mutableStateOf("videos") }
    var days by rememberSaveable { mutableIntStateOf(30) }
    var report by remember { mutableStateOf(RivalsMemory.last) }
    var problem by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(api) { if (report == null) Store.read(context, api.base.toString(), "rivals", RvReport.serializer())?.let { if (report == null) report = it } }
    suspend fun load() {
        app.attempt({ problem = it }) { api.rivals(days) }?.let { report = it; problem = null; RivalsMemory.last = it; Store.write(context, api.base.toString(), "rivals", RvReport.serializer(), it) }
    }
    WhileVisible(days, 300_000) { load() }
    val refresh: () -> Unit = { app.act { load() } }
    val open: (String) -> Unit = { id -> sheets.show("Concorrente") { RivalSheet(id, days, refresh) } }
    val add: () -> Unit = { sheets.show("Seguir um concorrente") { AddRival(refresh) } }
    var opened by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(first) { if (first != null && !opened) { opened = true; open(first) } }

    Column(Modifier.fillMaxSize().fadeTop(statusBarHeight()).verticalScroll(rememberScrollState()).padding(screenPadding(32.dp)), Arrangement.spacedBy(12.dp)) {
        PageTitle("Concorrentes", {
            RoundButton(Icons.Retry, "Ler todos agora") { app.act("Canais lidos") { api.readRivals(); load() } }
            RoundButton(Icons.Plus, "Seguir canal", onClick = add)
        }) { nav.back() }
        Segments(listOf("videos" to "Em alta", "channels" to "Canais", "patterns" to "Padrões", "search" to "Buscar"), side) { side = it }
        if (side == "search") { RivalSearch(refresh); return@Column }
        Segments(Windows, days) { days = it }
        val r = report ?: run { Loading(problem) { refresh() }; return@Column }
        problem?.let { Status("Mostrando o que havia antes. $it", Ink.Warn, Modifier.padding(horizontal = 6.dp), lines = 4) }
        if (r.rivals.isEmpty()) {
            Empty(Icons.People, "Ninguém para seguir ainda", "Siga os canais que disputam o seu público. O ClipForge mostra o que emplacou neles e o que esses vídeos têm em comum.") { GlassButton("Seguir canal", look = Look.Solid, icon = Icons.Plus, onClick = add) }
            return@Column
        }
        when (side) {
            "channels" -> RivalChannels(r, open)
            "patterns" -> RivalPatterns(r)
            else -> RivalVideos(r.videos)
        }
        Text("Lido ${ago(r.lastReadAt)}. O ClipForge lê sozinho a cada 6 horas.", Modifier.padding(horizontal = 20.dp), style = Type.Footnote, color = Ink.Tertiary)
    }
}

@Composable
internal fun RivalVideos(videos: List<RvVideo>) {
    var sort by rememberSaveable { mutableStateOf(RvSort.Outlier) }
    var platform by rememberSaveable { mutableStateOf<String?>(null) }
    val platforms = videos.map { it.platform }.distinct()
    ChipRow {
        RvSort.entries.forEach { s -> Chip(s.label, sort == s) { sort = s } }
        if (platforms.size > 1) platforms.forEach { p -> Chip(platformName(p), platform == p) { platform = if (platform == p) null else p } }
    }
    val shown = sort.pick(videos, platform).take(40)
    Column(Modifier.fillMaxWidth().glass().padding(horizontal = 14.dp, vertical = 8.dp)) {
        shown.forEach { RivalVideo(it) }
        if (shown.isEmpty()) Text(if (sort == RvSort.Rising) "O ritmo aparece depois da segunda leitura." else "Nada para mostrar neste período.", Modifier.padding(vertical = 18.dp), style = Type.Subhead, color = Ink.Secondary)
    }
}

@Composable
private fun Cover(url: String?) {
    val api = LocalApi.current
    Box(Modifier.size(50.dp, 68.dp).clip(RoundedCornerShape(12.dp)).background(Color.White.copy(alpha = 0.07f)), Alignment.Center) {
        Icon(Icons.Film, null, Modifier.size(20.dp), Ink.Tertiary)
        if (url != null) AsyncImage(api.absolute(url), null, Modifier.matchParentSize(), contentScale = ContentScale.Crop)
    }
}

@Composable
internal fun RivalVideo(v: RvVideo, named: Boolean = true) {
    val links = LocalUriHandler.current
    Row(
        Modifier.fillMaxWidth().pressable(label = v.title, sink = 0.98f) { runCatching { links.openUri(v.url) } }.padding(vertical = 8.dp),
        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
    ) {
        Cover(v.thumbnailUrl)
        Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
            Text(v.title.ifBlank { "Sem título" }, style = Type.Subhead, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(listOfNotNull(v.rival.takeIf { named }, platformName(v.platform), ago(v.publishedAt)).joinToString(" · "), style = Type.Caption, color = Ink.Secondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(listOfNotNull(v.views?.let { "${compact(it)} views" }, v.viewsPerHour?.let { "${compact(it)} por hora" }).joinToString(" · "), style = Type.Caption, color = Ink.Tertiary, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Column(horizontalAlignment = Alignment.End) {
            Text(v.outlier?.let(::times) ?: "–", style = Type.Headline, color = if ((v.outlier ?: 0.0) >= 3) LocalAccent.current.light else Ink.Secondary, softWrap = false)
            Text("do normal", style = Type.Caption, color = Ink.Tertiary, softWrap = false)
        }
    }
}

@Composable
internal fun RivalChannels(r: RvReport, onOpen: (String) -> Unit) = Board {
    Column(Modifier.fillMaxWidth().glass().padding(horizontal = 14.dp, vertical = 8.dp)) {
        r.rivals.forEach { c ->
            val mine = r.mine.find { it.platform == c.platform }?.usualViews
            Row(Modifier.fillMaxWidth().pressable(label = c.name, sink = 0.98f) { onOpen(c.id) }.padding(vertical = 9.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Avatar(c.avatarUrl?.let(LocalApi.current::absolute), c.name, size = 44.dp)
                Column(Modifier.weight(1f)) {
                    Text(c.name, style = Type.Subhead, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (c.error != null) Text(c.error, style = Type.Caption, color = Ink.Warn, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    else Text(listOfNotNull(platformName(c.platform), c.followers?.let { "${compact(it)} seguidores" }, c.postsPerWeek?.let { "${tenth(it)} posts por semana" }).joinToString(" · "), style = Type.Caption, color = Ink.Secondary, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
                Column(horizontalAlignment = Alignment.End) {
                    Text(maybe(c.usualViews), style = Type.Headline, softWrap = false)
                    Text(if (mine != null && mine > 0 && c.usualViews != null) "${times(c.usualViews / mine)} o seu" else "por vídeo", style = Type.Caption, color = Ink.Tertiary, softWrap = false)
                }
            }
        }
    }
    Panel("Você no período") {
        r.mine.forEach { m ->
            Column { Text(platformName(m.platform), style = Type.Subhead); Text("${maybe(m.usualViews)} views normais · ${tenth(m.postsPerWeek)} posts por semana", style = Type.Caption, color = Ink.Secondary) }
        }
        if (r.mine.isEmpty()) Say("Nenhum post seu neste período.")
    }
    Panel("O que cada rede mostra") {
        r.networks.forEach { n -> Status(platformName(n.platform) + (n.why?.let { ": ${it.replaceFirstChar(Char::lowercase)}" } ?: ""), if (n.ready) Ink.Good else Ink.Warn, lines = 4) }
        Status("Facebook: a Meta só libera páginas de outros depois de uma análise do app.", Ink.Tertiary, lines = 4)
    }
}

/** One trait: each value's videos against the usual, best first. */
@Composable
internal fun Traits(title: String, list: List<RvInsight>, note: String? = null) {
    if (list.isEmpty()) return
    val top = list.maxOf { it.againstUsual }.coerceAtLeast(1.0)
    Panel(title) {
        note?.let { Say(it) }
        list.forEach { i ->
            Column(Modifier.fillMaxWidth().alpha(if (i.weak) 0.6f else 1f), Arrangement.spacedBy(6.dp)) {
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                    Text(i.label, Modifier.weight(1f), style = Type.Subhead, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(times(i.againstUsual), style = Type.Subhead)
                    Text(count(i.videos, "vídeo"), style = Type.Caption, color = Ink.Tertiary)
                }
                Box(Modifier.fillMaxWidth().height(6.dp).clip(Shapes.Pill).background(Color.White.copy(alpha = 0.07f))) {
                    Box(Modifier.fillMaxWidth((i.againstUsual / top).toFloat().coerceIn(0.01f, 1f)).fillMaxHeight().clip(Shapes.Pill).background(LocalAccent.current.color))
                }
            }
        }
    }
}

@Composable
internal fun RivalPatterns(r: RvReport) {
    val i = r.insights
    Text("Cada vídeo é comparado com o normal do próprio canal: 2x é o dobro. O que aparece apagado tem menos de 5 vídeos e é só um indício.", Modifier.padding(horizontal = 6.dp), style = Type.Footnote, color = Ink.Secondary)
    Board {
        Traits("Assuntos que você não usou", r.gaps, "Palavras que rendem para eles e não estão nos seus títulos.")
        Traits("Palavras que puxam", i.words)
        Traits("Horários", i.hours)
        Traits("Dias da semana", i.weekdays)
        Traits("Duração", i.durations)
        Traits("Tamanho do título", i.titleLengths)
        Traits("Hashtags", i.hashtags)
    }
    if (i.videos < 10) Status("São poucos vídeos ainda. Siga mais canais ou aumente o período.", Ink.Tertiary, Modifier.padding(horizontal = 6.dp))
}

@Composable
private fun ColumnScope.RivalSheet(id: String, days: Int, onChanged: () -> Unit) {
    val app = LocalApp.current
    val api = LocalApi.current
    val sheets = LocalSheets.current
    val links = LocalUriHandler.current
    var found by remember { mutableStateOf<RvDetail?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(id) { app.attempt({ problem = it }) { api.rival(id, days) }?.let { found = it } }
    val f = found ?: return Loading(problem) { app.act { found = api.rival(id, days) } }
    RivalBody(f)
    val r = f.rival
    Toggle("Avisar quando um vídeo emplacar", r.alerts) { on -> app.act { found = f.copy(rival = r.copy(alerts = api.setRivalAlerts(id, on).alerts)); onChanged() } }
    GlassButton("Abrir o canal", Modifier.fillMaxWidth(), Look.Solid, Icons.External) { runCatching { links.openUri(r.url) } }
    GlassButton("Parar de seguir", Modifier.fillMaxWidth(), Look.Danger, Icons.Trash) {
        sheets.confirm("Parar de seguir ${r.name}?", "O histórico guardado aqui é apagado.", "Parar de seguir", Look.Danger) { app.act("Você não segue mais ${r.name}") { api.removeRival(id); onChanged() } }
    }
}

@Composable
internal fun ColumnScope.RivalBody(f: RvDetail) {
    val r = f.rival
    val gained: (Double?) -> String? = { g -> g?.takeIf { it != 0.0 }?.let { "${if (it > 0) "+" else ""}${compact(it)} em ${count(f.days, "dia")}" } }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        Avatar(r.avatarUrl?.let(LocalApi.current::absolute), r.name, size = 60.dp)
        Column { Text(r.name, style = Type.Headline, maxLines = 2, overflow = TextOverflow.Ellipsis); Text("${platformName(r.platform)} · @${r.handle}", style = Type.Caption, color = Ink.Secondary, maxLines = 1, overflow = TextOverflow.Ellipsis) }
    }
    r.error?.let { Status("$it Última leitura: ${ago(r.readAt)}.", Ink.Warn, lines = 5) }
    Column(Modifier.fillMaxWidth().well().padding(14.dp), Arrangement.spacedBy(14.dp)) {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) { Stat("Views por vídeo", maybe(r.usualViews), Modifier.weight(1f)); Stat("Posts por semana", r.postsPerWeek?.let(::tenth) ?: "–", Modifier.weight(1f)) }
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) { Stat("Seguidores", maybe(r.followers), Modifier.weight(1f), gained(r.followersGained)); Stat("Views do canal", maybe(r.totalViews), Modifier.weight(1f), gained(r.viewsGained)) }
    }
    val daily = f.daily()
    if (daily.size > 1) Column(Modifier.fillMaxWidth().well().padding(14.dp), Arrangement.spacedBy(10.dp)) {
        Text("Views ganhas por dia", style = Type.Footnote, color = Ink.Secondary)
        Chart(daily.map { ChartPoint(it.first, it.second, null, null, null) }, ::compact, Modifier.fillMaxWidth(), "Views por dia de ${r.name}")
    }
    Column(Modifier.fillMaxWidth()) {
        f.videos.take(15).forEach { RivalVideo(it, named = false) }
        if (f.videos.isEmpty()) Say("Nenhum vídeo neste período.")
    }
}

@Composable
private fun ColumnScope.AddRival(onAdded: () -> Unit) {
    val app = LocalApp.current
    val api = LocalApi.current
    val sheets = LocalSheets.current
    var profile by rememberSaveable { mutableStateOf("") }
    var platform by rememberSaveable { mutableStateOf("youtube") }
    var busy by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    val link = '/' in profile || ".com" in profile
    Say("O ClipForge lê o canal a cada 6 horas e avisa quando um vídeo emplaca.")
    Field(profile, "Link do perfil ou @", hint = "youtube.com/@canal", focus = true, keyboard = KeyboardOptions(keyboardType = KeyboardType.Uri)) { profile = it }
    if (!link) ChipRow { listOf("youtube", "tiktok", "instagram").forEach { p -> Chip(platformName(p), platform == p) { platform = p } } }
    problem?.let { Status(it, Ink.Bad, lines = 5) }
    GlassButton(if (busy) "Lendo o canal" else "Seguir", Modifier.fillMaxWidth(), Look.Solid, enabled = profile.trim().length > 1, busy = busy) {
        busy = true
        problem = null
        app.act {
            val done = app.attempt({ problem = it }) { api.addRival(profile.trim(), platform.takeIf { !link }) }
            busy = false
            if (done != null) { onAdded(); sheets.hide() }
        }
    }
}

/** How wanted a subject is on YouTube, and how good a title is. */
@Composable
internal fun RivalSearch(onFollowed: () -> Unit) {
    val app = LocalApp.current
    val api = LocalApi.current
    val links = LocalUriHandler.current
    var words by rememberSaveable { mutableStateOf("") }
    var shorts by rememberSaveable { mutableStateOf(true) }
    var busy by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    var r by remember { mutableStateOf<RvResearch?>(null) }
    val run: (String) -> Unit = { q ->
        if (q.trim().length > 1 && !busy) {
            words = q
            busy = true
            problem = null
            app.act { app.attempt({ problem = it }) { api.researchSubject(q.trim(), shorts) }?.let { r = it }; busy = false }
        }
    }
    Board {
        Panel("Pesquisar um assunto") {
            Field(words, "Assunto", hint = "padre exorcista", keyboard = KeyboardOptions(imeAction = ImeAction.Search), actions = KeyboardActions(onSearch = { run(words) })) { words = it }
            ChipRow { Chip("Vídeos curtos", shorts) { shorts = true }; Chip("Todos", !shorts) { shorts = false } }
            GlassButton("Pesquisar", Modifier.fillMaxWidth(), Look.Solid, Icons.Search, words.trim().length > 1, busy) { run(words) }
            problem?.let { Status(it, Ink.Warn, lines = 5) }
            Say("YouTube no Brasil, últimos 90 dias. As notas são estimativas do ClipForge: o Google não publica o volume de buscas.", Ink.Tertiary)
        }
        TitleGrades()
        r?.let { f ->
            Panel("“${f.query}”") {
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) { Stat("Oportunidade", "${f.opportunity}", Modifier.weight(1f)); Stat("Procura", "${f.demand}", Modifier.weight(1f)); Stat("Concorrência", "${f.competition}", Modifier.weight(1f)) }
                Say("De 0 a 100. ${count(f.smallChannels, "vídeo")} de canais pequenos entre ${f.videos.size}.")
                if (f.suggestions.isNotEmpty()) ChipRow { f.suggestions.forEach { s -> Chip(s, false) { run(s) } } }
            }
            if (f.videos.isNotEmpty()) Panel("Vídeos que mais rendem") {
                f.videos.take(12).forEach { v ->
                    Row(Modifier.fillMaxWidth().pressable(label = v.title, sink = 0.98f) { runCatching { links.openUri(v.url) } }, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                        Cover(v.thumbnailUrl)
                        Column(Modifier.weight(1f)) { Text(v.title, style = Type.Subhead, maxLines = 2, overflow = TextOverflow.Ellipsis); Text("${v.channel} · ${ago(v.publishedAt)}", style = Type.Caption, color = Ink.Secondary, maxLines = 1, overflow = TextOverflow.Ellipsis); Text("${compact(v.viewsPerDay)} views por dia", style = Type.Caption, color = Ink.Tertiary) }
                    }
                }
            }
            if (f.channels.isNotEmpty()) Panel("Canais no assunto") {
                f.channels.forEach { c ->
                    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                        Avatar(null, c.name, size = 40.dp)
                        Column(Modifier.weight(1f)) { Text(c.name, style = Type.Subhead, maxLines = 1, overflow = TextOverflow.Ellipsis); Text("${maybe(c.subscribers)} inscritos", style = Type.Caption, color = Ink.Secondary) }
                        if (c.followed) Status("Seguindo", Ink.Good)
                        else RoundButton(Icons.Follow, "Seguir ${c.name}", size = 44.dp) {
                            app.act("Seguindo ${c.name}") {
                                api.addRival("https://www.youtube.com/channel/${c.channelId}", null)
                                r = r?.let { now -> now.copy(channels = now.channels.map { if (it.channelId == c.channelId) it.copy(followed = true) else it }) }
                                onFollowed()
                            }
                        }
                    }
                }
            }
            Traits("Palavras que puxam", f.words.take(10))
        }
    }
}

@Composable
private fun TitleGrades() {
    val app = LocalApp.current
    val api = LocalApi.current
    var text by rememberSaveable { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var list by remember { mutableStateOf<List<RvTitle>>(emptyList()) }
    Panel("Dar nota aos títulos") {
        Field(text, "Um título por linha", lines = 3) { text = it }
        GlassButton("Comparar", Modifier.fillMaxWidth(), icon = Icons.Medal, enabled = text.isNotBlank(), busy = busy) {
            busy = true
            app.act { try { list = api.gradeTitles(text.lines().map(String::trim).filter(String::isNotEmpty).take(20)) } finally { busy = false } }
        }
        list.forEach { GradedTitle(it) }
    }
}

@Composable
internal fun GradedTitle(t: RvTitle) = Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(14.dp)) {
    Ring(t.score / 100f, 48.dp, 4.dp) { Text("${t.score}", style = Type.Footnote) }
    Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) {
        Text(t.title, style = Type.Subhead)
        t.checks.forEach { c ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { Icon(if (c.ok) Icons.Check else Icons.Close, null, Modifier.padding(top = 2.dp).size(13.dp), if (c.ok) Ink.Good else Ink.Warn); Text(c.text, style = Type.Caption, color = Ink.Secondary) }
        }
    }
}
