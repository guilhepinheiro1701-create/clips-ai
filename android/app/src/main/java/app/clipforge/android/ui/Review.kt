/** The review queue, and one clip under review: watch it, note what is wrong, approve it or send it back. */
package app.clipforge.android.ui

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.clipforge.android.Overview
import app.clipforge.android.data.*
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource

/** The owner's turn. "fix_requested" is Claude's, and "approved" waits for a time to post. */
val ReviewItem.needsOwner get() = status == "pending"

@Composable
fun ReviewScreen(o: Overview) {
    val app = LocalApp.current
    val api = LocalApi.current
    val nav = LocalNav.current
    val sheets = LocalSheets.current
    val filter = app.reviewFilter
    var archived by remember { mutableStateOf<List<ReviewItem>?>(null) }
    var find by remember { mutableStateOf(ReviewFind()) }
    val open = o.review.orEmpty()
    // What was archived stays off the overview: read when it is asked for.
    LaunchedEffect(filter, open) { if (filter == "archived") app.attempt { archived = api.archived() } }
    val items = open + archived.orEmpty().filter { a -> open.none { it.id == a.id } }
    LazyVerticalGrid(
        GridCells.Adaptive(if (isWide()) 124.dp else 156.dp), Modifier.fillMaxSize().fadeTop(statusBarHeight()), contentPadding = screenPadding(),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        item("head", { GridItemSpan(maxLineSpan) }) {
            val wide = isWide()
            Column {
                if (!wide) LargeTitle("Revisão")
                fun label(name: String, status: String) = items.count { it.status == status }.let { if (it > 0) "$name  $it" else name }
                val ready = items.count { it.needsOwner && it.render?.file != null }
                val start = { app.quickPrivacy = null; nav.navigate("quick-review") }
                val parts: @Composable (Modifier) -> Unit = { Segments(
                    listOf("pending" to label("Para revisar", "pending"), "fix_requested" to label("Ajustando", "fix_requested"), "approved" to label("Aprovados", "approved"), "archived" to "Arquivo"),
                    filter, it,
                ) { app.reviewFilter = it } }
                val sift: @Composable () -> Unit = { RoundButton(Icons.Search, "Buscar e filtrar", tint = if (find == ReviewFind()) Ink.Primary else LocalAccent.current.light) { sheets.show("Buscar e filtrar") { FindSheet(find, items) { find = it } } } }
                if (wide) Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                    Text("Revisão", Modifier.semantics { heading() }, style = Type.Title)
                    parts(Modifier.weight(1f))
                    sift()
                    if (ready > 0) GlassButton("Revisar · $ready", look = Look.Solid, icon = Icons.Play, onClick = start)
                } else {
                    parts(Modifier)
                    if (items.isNotEmpty()) Row(Modifier.fillMaxWidth().padding(top = 12.dp), Arrangement.spacedBy(10.dp, Alignment.End), Alignment.CenterVertically) {
                        if (filter == "pending" && ready > 0) GlassButton("Revisão rápida · $ready", Modifier.weight(1f), Look.Solid, Icons.Play, onClick = start)
                        sift()
                    }
                }
            }
        }
        val shown = find.sift(items.filter { it.status == filter })
        if (o.review == null) item("load", { GridItemSpan(maxLineSpan) }) { Loading(o.problem) { app.act { app.refresh() } } }
        else if (filter == "archived" && archived == null) item("load-archived", { GridItemSpan(maxLineSpan) }) { Loading(null) {} }
        else if (shown.isEmpty() && find != ReviewFind()) item("none-found", { GridItemSpan(maxLineSpan) }) {
            Empty(Icons.Search, "Nenhum clipe assim", "Mude a busca ou os filtros para ver outros.") { GlassButton("Limpar filtros") { find = ReviewFind() } }
        }
        else if (shown.isEmpty()) item("none-$filter", { GridItemSpan(maxLineSpan) }) {
            when (filter) {
                "pending" -> Empty(Icons.Check, "Tudo em dia", "Quando o Claude termina uma edição, ela chega aqui para você assistir.")
                "archived" -> Empty(Icons.Inbox, "Arquivo vazio", "Os clipes que você arquiva saem da fila e ficam aqui.")
                "fix_requested" -> Empty(Icons.Wand, "Nada em ajuste", "Os clipes que você devolve com notas esperam aqui até o Claude ajustar.")
                else -> Empty(Icons.Send, "Nada aprovado ainda", "Os clipes que você aprova esperam aqui até serem postados.")
            }
        }
        items(shown, { it.id }) { item -> ReviewCard(item) { nav.navigate("review/${item.id}") } }
    }
}

/** Which clips of the queue to show, and in what order. */
internal data class ReviewFind(val words: String = "", val project: String? = null, val network: String? = null, val posted: Boolean = false, val days: Int = 0, val sort: String = "queue") {
    fun sift(items: List<ReviewItem>): List<ReviewItem> {
        val since = if (days > 0) java.time.Instant.now().minusSeconds(days * 86_400L) else null
        val kept = items.filter { i ->
            (project == null || i.clip.projectId == project) && (network == null || (i.posts[network]?.isLive == true) == posted) &&
                (since == null || (i.updatedAt.toInstant() ?: since) >= since) && "${i.clip.title} ${i.clip.projectName} ${i.message.orEmpty()}".contains(words.trim(), true)
        }
        return when (sort) {
            "recent" -> kept.sortedByDescending { it.updatedAt }
            "oldest" -> kept.sortedBy { it.updatedAt }
            "score" -> kept.sortedByDescending { it.clip.score ?: -1.0 }
            "notes" -> kept.sortedByDescending { it.openNotes.size }
            else -> kept
        }
    }
}

@Composable
private fun ColumnScope.FindSheet(first: ReviewFind, items: List<ReviewItem>, onChange: (ReviewFind) -> Unit) {
    val sheets = LocalSheets.current
    var find by remember { mutableStateOf(first) }
    fun set(next: ReviewFind) { find = next; onChange(next) }
    Field(find.words, "Buscar clipe", hint = "Título, projeto ou recado do Claude") { set(find.copy(words = it)) }
    val projects = items.map { it.clip.projectId to it.clip.projectName }.distinctBy { it.first }.sortedBy { it.second.lowercase() }
    if (projects.size > 1) Pick("Projeto", find.project ?: "all", listOf("all" to "Todos") + projects) { set(find.copy(project = it.takeIf { id -> id != "all" })) }
    Pick("Rede", find.network?.let { "$it:${find.posted}" } ?: "any", listOf("any" to "Qualquer") + PLATFORMS.flatMap { listOf("$it:false" to "Falta no ${platformName(it)}", "$it:true" to "Já no ${platformName(it)}") }) {
        set(find.copy(network = it.substringBefore(':').takeIf { p -> p != "any" }, posted = it.endsWith("true")))
    }
    FieldLabel("Mexido em")
    Segments(listOf(0 to "Sempre", 1 to "Hoje", 7 to "7 dias", 30 to "30 dias"), find.days) { set(find.copy(days = it)) }
    Pick("Ordem", find.sort, listOf("queue" to "Da fila", "recent" to "Mais recentes", "oldest" to "Mais antigos", "score" to "Melhor nota", "notes" to "Mais notas abertas")) { set(find.copy(sort = it)) }
    if (find != ReviewFind()) GlassButton("Limpar filtros", Modifier.fillMaxWidth()) { set(ReviewFind()) }
    GlassButton("Pronto", Modifier.fillMaxWidth(), Look.Solid) { sheets.hide() }
}

@Composable
private fun ReviewCard(item: ReviewItem, onOpen: () -> Unit) {
    Column(Modifier.pressable(label = "Abrir", onClick = onOpen), Arrangement.spacedBy(9.dp)) {
        Box {
            Poster(item.clip.thumbnailKey, Modifier.fillMaxWidth().aspectRatio(9f / 16f).shared("review-${item.id}"))
            Text(
                clock(item.clip.durationSec),
                Modifier.align(Alignment.BottomEnd).padding(10.dp).background(Color.Black.copy(alpha = 0.55f), Shapes.Pill).padding(horizontal = 9.dp, vertical = 4.dp),
                style = Type.Caption,
            )
        }
        Column(Modifier.padding(horizontal = 4.dp), Arrangement.spacedBy(4.dp)) {
            Text(item.clip.title.ifBlank { "Clipe sem título" }, style = Type.Subhead, maxLines = 2, overflow = TextOverflow.Ellipsis)
            val (word, color) = item.standing
            Status(word, color)
        }
    }
}

internal val ReviewItem.standing: Pair<String, Color>
    get() {
        val post = posts.values.filterNotNull().firstOrNull { it.isLive }
        return when {
            render?.status == "FAILED" -> "Falha ao renderizar" to Ink.Bad
            render?.file == null -> (if ((render?.progress ?: 0.0) > 0) "Renderizando ${render!!.progress.toInt()}%" else "Esperando renderizar") to Ink.Cyan
            status == "archived" -> "Arquivado" to Ink.Tertiary
            status == "fix_requested" -> count(openNotes.size, "nota") + " para ajustar" to Ink.Warn
            post != null -> post.label to post.color
            status == "approved" -> "Esperando horário" to Ink.Good
            openNotes.isNotEmpty() -> count(openNotes.size, "nota aberta", "notas abertas") to Ink.Warn
            else -> "Pronto para assistir" to Ink.Violet
        }
    }

internal fun ReviewItem.plan(api: Api, keep: (ReviewItem) -> Unit) = PostPlan(
    texts = PLATFORMS.associateWith(::textFor), taken = posts.filterValues { it?.isLive == true }.keys,
) { platforms, texts, at ->
    val privacy = texts["tiktok"]?.privacy
    if ("tiktok" in platforms && privacy != textFor("tiktok").privacy) keep(api.saveTexts(id, mapOf("tiktok" to textFor("tiktok").copy(privacy = privacy))))
    keep(api.postReview(id, platforms, at))
}

/**
 * One thing's own screen, in its project's colour. Back and [corner] float above; [actions] float at the thumb.
 * [media] leads the page upright; on its side it takes the left, full height, and the rest scrolls beside it.
 */
@Composable
fun DetailFrame(
    accent: Accent, actions: (@Composable RowScope.() -> Unit)?, corner: @Composable () -> Unit = {}, light: Boolean = true,
    media: (@Composable (Modifier) -> Unit)? = null, content: @Composable ColumnScope.() -> Unit,
) = Lit(accent, light) {
    val nav = LocalNav.current
    val under = remember { HazeState() }
    if (isWide()) {
        CompositionLocalProvider(LocalBackdrop provides under) {
            Row(Modifier.fillMaxSize().safeDrawingPadding().padding(horizontal = 12.dp, vertical = 10.dp), Arrangement.spacedBy(16.dp)) {
                media?.invoke(Modifier.fillMaxHeight().widthIn(max = 420.dp).aspectRatio(9f / 16f, matchHeightConstraintsFirst = true))
                Column(Modifier.weight(1f).fillMaxHeight(), Arrangement.spacedBy(8.dp)) {
                    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                        RoundButton(Icons.Back, "Voltar") { nav.back() }
                        if (actions != null) Row(Modifier.weight(1f), Arrangement.spacedBy(10.dp), Alignment.CenterVertically, actions) else Spacer(Modifier.weight(1f))
                        corner()
                    }
                    Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally, content)
                }
            }
        }
        return@Lit
    }
    Box(Modifier.fillMaxSize()) {
        Box(Modifier.fillMaxSize().hazeSource(under)) {
            Column(
                Modifier.fillMaxSize().fadeTop(statusBarHeight()).verticalScroll(rememberScrollState()).padding(screenPadding(112.dp)).padding(top = 52.dp),
                Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally,
            ) {
                media?.invoke(Modifier.fillMaxWidth(0.72f).widthIn(max = 420.dp).aspectRatio(9f / 16f))
                content()
            }
        }
        if (actions != null) Box(
            Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(170.dp).background(Brush.verticalGradient(listOf(Color.Transparent, Ink.Night.copy(alpha = 0.92f)))),
        )
        CompositionLocalProvider(LocalBackdrop provides under) {
            Row(Modifier.statusBarsPadding().fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), Arrangement.SpaceBetween) {
                RoundButton(Icons.Back, "Voltar", floating = true) { nav.back() }
                corner()
            }
            if (actions != null) Row(
                Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(start = 20.dp, end = 20.dp, bottom = 14.dp).widthIn(max = 560.dp),
                Arrangement.spacedBy(10.dp), Alignment.CenterVertically, actions,
            )
        }
    }
}

/** A name, what it belongs to, and how it stands: centred, like a person's card. */
@Composable
fun Heading(title: String, about: String, tag: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp), Arrangement.spacedBy(6.dp), Alignment.CenterHorizontally) {
        Text(title, Modifier.semantics { heading() }, style = Type.Large, textAlign = TextAlign.Center)
        if (about.isNotBlank()) Text(about, color = Ink.Secondary, textAlign = TextAlign.Center)
        Spacer(Modifier.height(4.dp))
        tag()
    }
}

@Composable
fun Panel(title: String, trailing: @Composable () -> Unit = {}, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
            SectionTitle(title, Modifier.weight(1f))
            trailing()
        }
        Column(Modifier.fillMaxWidth().glass().padding(20.dp).animateContentSize(Motion.settle()), Arrangement.spacedBy(14.dp), content = content)
    }
}

/** Six lines, and the rest on a tap. */
@Composable
fun LongText(text: String) {
    var open by remember(text) { mutableStateOf(false) }
    var cut by remember(text) { mutableStateOf(false) }
    Text(
        text, if (cut || open) Modifier.pressable(sink = 1f, label = if (open) "Mostrar menos" else "Mostrar tudo") { open = !open } else Modifier,
        style = Type.Body, maxLines = if (open) Int.MAX_VALUE else 6, overflow = TextOverflow.Ellipsis, onTextLayout = { if (!open) cut = it.hasVisualOverflow },
    )
    if (cut || open) Text(if (open) "Mostrar menos" else "Mostrar tudo", style = Type.Footnote, color = Ink.Secondary)
}

@Composable
internal fun NotesPanel(item: ReviewItem, player: ClipPlayer?, keep: (ReviewItem) -> Unit) {
    if (item.notes.isEmpty()) return
    val app = LocalApp.current
    val api = LocalApi.current
    Panel("Suas notas") {
        item.notes.forEach { note ->
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
                note.atSec?.let { at ->
                    Text(
                        clock(at),
                        Modifier.pressable(label = "Ir para ${clock(at)}") { player?.seekSec(at) }.well(Shapes.Pill).padding(horizontal = 12.dp, vertical = 7.dp),
                        style = Type.Caption,
                    )
                }
                Column(Modifier.weight(1f).padding(top = 3.dp), Arrangement.spacedBy(4.dp)) {
                    Text(note.text, style = Type.Subhead, color = if (note.status == "open") Ink.Primary else Ink.Secondary)
                    if (note.status != "open") Status(note.resolution?.takeIf { it.isNotBlank() } ?: "Ajustado", Ink.Good)
                }
                if (note.status == "open" && item.needsOwner) Box(
                    Modifier.pressable(sink = 0.88f, label = "Apagar nota") { app.act { keep(api.deleteNote(item.id, note.id)) } }.size(44.dp), Alignment.Center,
                ) { Icon(Icons.Close, "Apagar nota", Modifier.size(18.dp), Ink.Tertiary) }
            }
        }
    }
}

@Composable
/** [onSent]: after a quick response sent the clip back to Claude (Revisão rápida moves to the next clip). */
internal fun ColumnScope.NoteSheet(item: ReviewItem, at: Double?, keep: (ReviewItem) -> Unit, onSent: () -> Unit = {}) {
    val app = LocalApp.current
    val api = LocalApi.current
    val sheets = LocalSheets.current
    var text by remember { mutableStateOf("") }
    var pinned by remember { mutableStateOf(at != null) }
    var busy by remember { mutableStateOf(false) }
    val quick = rememberQuickNotes()
    QuickNoteBalloons(quick, enabled = !busy) { n ->
        busy = true
        app.act("Enviado ao Claude: ${n.title}") {
            try {
                api.addNote(item.id, n.text, at.takeIf { pinned })
                keep(api.requestFix(item.id))
                sheets.hide()
                onSent()
            } finally { busy = false }
        }
    }
    Field(
        text, "O que deve mudar?", lines = 3, hint = "Corte o silêncio antes da piada", focus = true,
        keyboard = KeyboardOptions(KeyboardCapitalization.Sentences),
    ) { text = it.take(2000) }
    if (at != null) ChipRow {
        Chip("Em ${clock(at)}", pinned) { pinned = true }
        Chip("Clipe inteiro", !pinned) { pinned = false }
    }
    GlassButton("Adicionar nota", Modifier.fillMaxWidth(), Look.Solid, enabled = text.isNotBlank(), busy = busy) {
        busy = true
        app.act { try { keep(api.addNote(item.id, text.trim(), at.takeIf { pinned })); sheets.hide() } finally { busy = false } }
    }
}

@Composable
internal fun ColumnScope.ApproveSheet(item: ReviewItem, tiktok: Account?, keep: (ReviewItem) -> Unit, onDone: () -> Unit = {}) {
    val app = LocalApp.current
    val api = LocalApi.current
    val sheets = LocalSheets.current
    val before = item.textFor("tiktok").privacy
    var privacy by remember { mutableStateOf(before) }
    var busy by remember { mutableStateOf(false) }
    Text("O Claude escolhe o melhor horário e agenda nas suas contas conectadas.", Modifier.padding(horizontal = 4.dp), color = Ink.Secondary)
    if (tiktok != null && before == null) TikTokPrivacy(tiktok, privacy) { privacy = it }
    Spacer(Modifier.height(4.dp))
    GlassButton("Aprovar", Modifier.fillMaxWidth(), Look.Solid, Icons.Check, enabled = tiktok == null || privacy != null, busy = busy) {
        busy = true
        app.act("Aprovado") {
            try {
                if (privacy != before) api.saveTexts(item.id, mapOf("tiktok" to item.textFor("tiktok").copy(privacy = privacy)))
                keep(api.approve(item.id))
                sheets.hide()
                onDone()
            } finally { busy = false }
        }
    }
    GlassButton("Agora não", Modifier.fillMaxWidth()) { sheets.hide() }
}

@Composable
internal fun TextsPanel(item: ReviewItem, accounts: List<Account>, keep: (ReviewItem) -> Unit) {
    val sheets = LocalSheets.current
    var platform by rememberSaveable { mutableStateOf(PLATFORMS.first()) }
    val text = item.textFor(platform)
    Panel("Texto", {
        Text(
            "Editar",
            Modifier.pressable { sheets.show("Texto dos posts") { WordsSheet(item, platform, accounts, keep) } }.padding(start = 20.dp, end = 20.dp, top = 18.dp),
            style = Type.Subhead, color = LocalAccent.current.color,
        )
    }) {
        Segments(PLATFORMS.map { it to platformName(it) }, platform) { platform = it }
        Column(Modifier.padding(horizontal = 4.dp), Arrangement.spacedBy(8.dp)) {
            if (hasTitle(platform) && text.title.isNotBlank()) Text(text.title, style = Type.Headline)
            if (text.caption.isNotBlank()) LongText(text.caption)
            if (text.hashtags.isNotEmpty()) Text(text.hashtags.joinToString(" ") { "#$it" }, style = Type.Subhead, color = Ink.Secondary)
            Faults(faults(platform, Draft(text.title, text.caption, text.hashtags)).filter { it.stops })
            if (hasTitle(platform)) Text("Visível para: ${text.privacy?.let(::privacyName) ?: "ainda não escolhido"}", style = Type.Footnote, color = if (text.privacy == null) Ink.Warn else Ink.Tertiary)
        }
    }
}

@Composable
fun PostsPanel(posts: List<Post>) {
    if (posts.isEmpty()) return
    Panel("Posts") { posts.forEach { PostRow(it, showTitle = false) } }
}
