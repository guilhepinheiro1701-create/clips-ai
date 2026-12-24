/** The media library, the lists of clips, and the notices the server kept. */
package app.clipforge.android.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.clipforge.android.data.*

private fun LazyGridScope.wide(key: String, content: @Composable () -> Unit) = item(key, { GridItemSpan(maxLineSpan) }) { content() }

@Composable
private fun PageGrid(cell: androidx.compose.ui.unit.Dp, content: LazyGridScope.() -> Unit) = LazyVerticalGrid(
    GridCells.Adaptive(cell), Modifier.fillMaxSize().fadeTop(statusBarHeight()), contentPadding = screenPadding(32.dp),
    horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp), content = content,
)

private val MediaItem.icon get() = when (kind.lowercase()) { "video" -> Icons.Film; "audio" -> Icons.Sound; else -> Icons.Image }
private val MediaItem.kindName get() = when (kind.lowercase()) { "video" -> "Vídeo"; "audio" -> "Áudio"; "image" -> "Imagem"; else -> kind }

@Composable
fun LibraryScreen() = Lit(Accent(130f)) {
    val app = LocalApp.current
    val api = LocalApi.current
    val nav = LocalNav.current
    val sheets = LocalSheets.current
    val context = LocalContext.current
    var list by remember { mutableStateOf<List<MediaItem>?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    var kind by rememberSaveable { mutableStateOf("all") }
    var search by rememberSaveable { mutableStateOf("") }
    suspend fun load() { app.attempt({ problem = it }) { list = api.media(); problem = null } }
    val working = list.orEmpty().any { it.status.lowercase() !in setOf("ready", "failed") }
    WhileVisible(Unit, if (working) 3_000 else 20_000) { load() }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { files ->
        files.forEach { startMediaUpload(context, api, Picked.of(context, it)) { app.act { load() } } }
    }

    PageGrid(300.dp) {
        wide("title") { PageTitle("Biblioteca") { nav.back() } }
        wide("add") {
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
                GlassButton("Enviar arquivo", Modifier.weight(1f), Look.Solid, Icons.Plus) { pick.launch("*/*") }
                RoundButton(Icons.External, "Adicionar por link", size = 56.dp) { sheets.show("Adicionar por link") { LinkSheet { app.act { load() } } } }
                RoundButton(Icons.Search, "Buscar no YouTube", size = 56.dp) { sheets.show("Buscar no YouTube") { FindSheet { app.act { load() } } } }
            }
        }
        wide("transfers") { TransfersPanel() }
        val all = list
        if (all == null) { wide("load") { Loading(problem) { app.act { load() } } }; return@PageGrid }
        wide("filter") {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Segments(listOf("all" to "Tudo", "video" to "Vídeos", "image" to "Imagens", "audio" to "Áudios"), kind) { kind = it }
                if (all.size > 8) Field(search, "Buscar na biblioteca") { search = it }
            }
        }
        val shown = all.filter { (kind == "all" || it.kind.equals(kind, true)) && "${it.name} ${it.note.orEmpty()} ${it.tags.joinToString(" ")}".contains(search.trim(), true) }
        if (shown.isEmpty()) wide("none") { Empty(Icons.Inbox, "Nada aqui ainda", "Vídeos, fotos e áudios que você guarda aqui podem entrar em qualquer clipe, por você ou pelo Claude.") }
        items(shown, { it.id }) { m ->
            Row(
                Modifier.fillMaxWidth().animateItem().pressable(label = m.name, sink = 0.98f) { sheets.show(m.kindName) { MediaSheet(m, { nav.navigate(it) }) { app.act { load() } } } }.glass().padding(14.dp),
                Arrangement.spacedBy(14.dp), Alignment.CenterVertically,
            ) {
                val picture = m.url?.takeIf { m.kind.equals("image", true) }?.let(api::absolute)
                if (picture != null) coil3.compose.AsyncImage(picture, null, Modifier.size(52.dp).clip(Shapes.Inner), contentScale = androidx.compose.ui.layout.ContentScale.Crop) else Gem(m.icon, 44.dp)
                Column(Modifier.weight(1f), Arrangement.spacedBy(3.dp)) {
                    Text(m.name, style = Type.Subhead, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    when (m.status.lowercase()) {
                        "ready" -> Text(listOfNotNull(m.kindName, m.durationSec?.takeIf { it > 0 }?.let(::clock), m.sizeBytes.takeIf { it > 0 }?.let(::megabytes)).joinToString(" · "), style = Type.Footnote, color = Ink.Tertiary)
                        "failed" -> Status(m.error ?: "Não deu certo", Ink.Bad, lines = 2)
                        else -> Status("Chegando no servidor", Ink.Cyan)
                    }
                }
            }
        }
    }
}

@Composable
private fun ColumnScope.MediaSheet(m: MediaItem, goTo: (String) -> Unit, onChange: () -> Unit) {
    val app = LocalApp.current
    val api = LocalApi.current
    val sheets = LocalSheets.current
    val url = m.url?.let(api::absolute)
    if (url != null) when (m.kind.lowercase()) {
        "image" -> coil3.compose.AsyncImage(url, m.name, Modifier.fillMaxWidth().heightIn(max = 340.dp).clip(Shapes.Inner), contentScale = androidx.compose.ui.layout.ContentScale.Fit)
        "video" -> { val player = rememberClipPlayer(remember(url) { Footage(url) }); PlayerPane(player, null, Modifier.fillMaxWidth().aspectRatio((player?.aspect ?: (16f / 9)).coerceIn(0.7f, 2.2f))) }
        "audio" -> { val player = rememberClipPlayer(remember(url) { Footage(url) }); GlassButton(if (player?.playing == true) "Pausar" else "Ouvir", Modifier.fillMaxWidth(), icon = if (player?.playing == true) Icons.Pause else Icons.Play) { player?.toggle() } }
    }
    Text(listOfNotNull(if (m.width != null && m.height != null) "${m.width} × ${m.height}" else null, m.durationSec?.takeIf { it > 0 }?.let(::clock), m.sizeBytes.takeIf { it > 0 }?.let(::megabytes)).joinToString(" · "), Modifier.padding(horizontal = 4.dp), style = Type.Footnote, color = Ink.Tertiary)
    if (m.status.equals("failed", true)) Status(m.error ?: "O arquivo não chegou.", Ink.Bad, lines = 6)
    var name by remember { mutableStateOf(m.name) }
    var note by remember { mutableStateOf(m.note.orEmpty()) }
    Field(name, "Nome", keyboard = Sentences) { name = it.take(160) }
    Field(note, "Para que serve", hint = "O Claude lê isto para saber quando usar", lines = 2, keyboard = Sentences) { note = it.take(1000) }
    if (name.trim() != m.name || note.trim() != m.note.orEmpty()) GlassButton("Salvar", Modifier.fillMaxWidth(), Look.Solid, enabled = name.isNotBlank()) {
        app.act("Salvo") { api.change("PATCH", "media/${m.id}", jsonOf("name" to name.trim(), "note" to note.trim())); sheets.hide(); onChange() }
    }
    if (m.kind.equals("video", true) && m.status.equals("ready", true)) ActionRow(Icons.Wand, "Criar um projeto com este vídeo", "A IA procura os melhores momentos") {
        sheets.hide(); app.act("Projeto criado") { goTo("project/${api.projectFromMedia(m.id)}") }
    }
    ActionRow(Icons.Trash, "Apagar da biblioteca", color = Ink.Bad) {
        sheets.confirm("Apagar da biblioteca?", "Clipes que usam este arquivo ficam sem ele no próximo render.", "Apagar", Look.Danger) { app.act("Apagado") { api.deleteMedia(m.id); onChange() } }
    }
}

@Composable
private fun ColumnScope.LinkSheet(onDone: () -> Unit) {
    val app = LocalApp.current
    val api = LocalApi.current
    val sheets = LocalSheets.current
    var link by remember { mutableStateOf("") }
    var audio by remember { mutableStateOf(false) }
    val url = firstLink(link)
    Field(link, "Link", hint = "YouTube, TikTok, Instagram ou arquivo", focus = true) { link = it }
    Toggle("Só o áudio", audio, "Para músicas e efeitos sonoros") { audio = it }
    GlassButton("Adicionar", Modifier.fillMaxWidth(), Look.Solid, Icons.Plus, enabled = url != null) { sheets.hide(); app.act("Baixando no servidor") { api.importMedia(url!!, audio); onDone() } }
}

@Composable
private fun ColumnScope.FindSheet(onDone: () -> Unit) {
    val app = LocalApp.current
    val api = LocalApi.current
    val links = androidx.compose.ui.platform.LocalUriHandler.current
    var words by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var found by remember { mutableStateOf<List<FoundVideo>?>(null) }
    var added by remember { mutableStateOf(emptySet<String>()) }
    Field(words, "O que procurar", hint = "Neymar melhores lances", focus = true) { words = it }
    GlassButton("Buscar", Modifier.fillMaxWidth(), Look.Solid, Icons.Search, enabled = words.isNotBlank(), busy = busy) {
        busy = true
        app.act { try { found = api.searchVideos(words.trim()) } finally { busy = false } }
    }
    if (found?.isEmpty() == true) Text("Nada encontrado.", Modifier.padding(horizontal = 4.dp), color = Ink.Tertiary)
    found?.forEach { v ->
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Column(Modifier.weight(1f).pressable(label = "Abrir ${v.title}", sink = 0.98f) { runCatching { links.openUri(v.url) } }) {
                Text(v.title, style = Type.Subhead, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(listOfNotNull(v.channel, v.durationSec?.let(::clock), v.views?.let { "${compact(it)} views" }).joinToString(" · "), style = Type.Footnote, color = Ink.Tertiary, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (v.url in added) Icon(Icons.Check, "Adicionado", Modifier.size(44.dp).padding(11.dp), Ink.Good)
            else RoundButton(Icons.Plus, "Adicionar ${v.title}", size = 44.dp) { 
                added = added + v.url
                app.act { app.attempt({ added = added - v.url; app.tell(it, bad = true) }) { api.importMedia(v.url, false); app.tell("Baixando no servidor"); onDone() } }
            }
        }
    }
}

/** Every clip, or only the starred ones. */
@Composable
fun ClipsScreen(startWithFavorites: Boolean) = Lit(Accent(78f)) {
    val app = LocalApp.current
    val api = LocalApi.current
    val nav = LocalNav.current
    var favorites by rememberSaveable { mutableStateOf(startWithFavorites) }
    var sort by rememberSaveable { mutableStateOf("recent") }
    var pages by rememberSaveable { mutableIntStateOf(1) }
    var clips by remember { mutableStateOf<List<Clip>?>(null) }
    var more by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    suspend fun load() {
        app.attempt({ problem = it }) {
            val all = (1..pages).map { api.clips(favorites, sort, it) }
            clips = all.flatMap { it.items }.distinctBy { it.id }; more = all.last().pagination.hasMore; problem = null
        }
    }
    LaunchedEffect(favorites, sort, pages) { load() }

    PageGrid(if (isWide()) 128.dp else 156.dp) {
        wide("title") { PageTitle(if (favorites) "Favoritos" else "Todos os clipes") { nav.back() } }
        wide("choices") {
            val which: @Composable (Modifier) -> Unit = { Segments(listOf(false to "Todos", true to "Favoritos"), favorites, it) { on -> favorites = on; pages = 1; clips = null } }
            val order: @Composable (Modifier) -> Unit = { Segments(listOf("recent" to "Recentes", "score" to "Melhor nota", "duration" to "Mais longos"), sort, it) { s -> sort = s; pages = 1; clips = null } }
            if (isWide()) Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp)) { which(Modifier.weight(1f)); order(Modifier.weight(1.5f)) }
            else Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { which(Modifier); order(Modifier) }
        }
        val shown = clips
        if (shown == null) { wide("load") { Loading(problem) { app.act { load() } } }; return@PageGrid }
        if (shown.isEmpty()) wide("none") {
            if (favorites) Empty(Icons.Star, "Nenhum favorito", "Toque na estrela de um clipe para guardar ele aqui.") else Empty(Icons.Film, "Nenhum clipe ainda", "Crie um projeto e os clipes aparecem aqui.")
        }
        items(shown, { it.id }) { clip -> ClipCard(clip, Modifier.animateItem()) }
        if (more) wide("more") { GlassButton("Mostrar mais", Modifier.fillMaxWidth()) { pages++ } }
    }
}

private val Alert.color get() = when (level) { "SUCCESS" -> Ink.Good; "WARNING" -> Ink.Warn; "ERROR" -> Ink.Bad; else -> Ink.Violet }

@Composable
fun AlertsScreen() = Lit(Accent(28f)) {
    val app = LocalApp.current
    val api = LocalApi.current
    val nav = LocalNav.current
    val sheets = LocalSheets.current
    var list by remember { mutableStateOf<List<Alert>?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    suspend fun load() { app.attempt({ problem = it }) { list = api.alerts().items; problem = null } }
    WhileVisible(Unit, 20_000) { load() }
    // Seen by being opened; the dot on each new one stays until the screen is left.
    DisposableEffect(Unit) { onDispose { if (list.orEmpty().any { it.readAt == null }) app.act { api.readAlerts() } } }

    PageGrid(320.dp) {
        wide("title") {
            PageTitle("Avisos", {
                RoundButton(Icons.Settings, "Ajustes das notificações") { nav.navigate("notify-settings") }
                if (!list.isNullOrEmpty()) RoundButton(Icons.Trash, "Limpar avisos") {
                    sheets.confirm("Limpar os avisos?", "A lista fica vazia aqui e no site.", "Limpar", Look.Danger) { app.act { api.clearAlerts(); load() } }
                }
            }) { nav.back() }
        }
        val shown = list
        if (shown == null) { wide("load") { Loading(problem) { app.act { load() } } }; return@PageGrid }
        if (shown.isEmpty()) wide("none") { Empty(Icons.Bell, "Nenhum aviso", "Posts, renders, metas e o resumo do dia aparecem aqui.") }
        items(shown, { it.id }) { a ->
            Row(
                Modifier.fillMaxWidth().pressable(a.href != null, a.title, sink = 0.98f) { a.href?.let { nav.navigate(routeFor(it)) } }.glass().padding(18.dp),
                Arrangement.spacedBy(14.dp),
            ) {
                Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) {
                    Text(a.title, style = Type.Headline, color = if (a.readAt == null) Ink.Primary else Ink.Secondary)
                    if (a.body.isNotBlank()) Text(a.body, style = Type.Subhead, color = Ink.Secondary, maxLines = 8, overflow = TextOverflow.Ellipsis)
                    a.createdAt.toInstant()?.let { Status(it.dayAndTime(), a.color) }
                }
                if (a.readAt == null) Tag("Novo", LocalAccent.current.color)
            }
        }
    }
}
