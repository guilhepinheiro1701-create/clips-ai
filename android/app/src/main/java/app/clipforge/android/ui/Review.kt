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
    val nav = LocalNav.current
    val filter = app.reviewFilter
    val items = o.review.orEmpty()
    LazyVerticalGrid(
        GridCells.Adaptive(156.dp), Modifier.fillMaxSize().fadeTop(statusBarHeight()), contentPadding = screenPadding(),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        item("head", { GridItemSpan(maxLineSpan) }) {
            Column {
                LargeTitle("Revisão")
                fun label(name: String, status: String) = items.count { it.status == status }.let { if (it > 0) "$name  $it" else name }
                Segments(
                    listOf("pending" to label("Para revisar", "pending"), "fix_requested" to label("Ajustando", "fix_requested"), "approved" to label("Aprovados", "approved")),
                    filter,
                ) { app.reviewFilter = it }
                val ready = items.count { it.needsOwner && it.render?.file != null }
                if (filter == "pending" && ready > 0) GlassButton(
                    "Revisão rápida · $ready", Modifier.fillMaxWidth().padding(top = 12.dp), Look.Solid, Icons.Play,
                ) { app.quickPrivacy = null; nav.navigate("quick-review") }
            }
        }
        val shown = items.filter { it.status == filter }
        if (o.review == null) item("load", { GridItemSpan(maxLineSpan) }) { Loading(o.problem) { app.act { app.refresh() } } }
        else if (shown.isEmpty()) item("none-$filter", { GridItemSpan(maxLineSpan) }) {
            when (filter) {
                "pending" -> Empty(Icons.Check, "Tudo em dia", "Quando o Claude termina uma edição, ela chega aqui para você assistir.")
                "fix_requested" -> Empty(Icons.Wand, "Nada em ajuste", "Os clipes que você devolve com notas esperam aqui até o Claude ajustar.")
                else -> Empty(Icons.Send, "Nada aprovado ainda", "Os clipes que você aprova esperam aqui até serem postados.")
            }
        }
        items(shown, { it.id }) { item -> ReviewCard(item) { nav.navigate("review/${item.id}") } }
    }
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

private val ReviewItem.standing: Pair<String, Color>
    get() {
        val post = posts.values.filterNotNull().firstOrNull { it.isLive }
        return when {
            render?.status == "FAILED" -> "Falha ao renderizar" to Ink.Bad
            render?.file == null -> (if ((render?.progress ?: 0.0) > 0) "Renderizando ${render!!.progress.toInt()}%" else "Esperando renderizar") to Ink.Cyan
            status == "fix_requested" -> count(openNotes.size, "nota") + " para ajustar" to Ink.Warn
            post != null -> post.label to post.color
            status == "approved" -> "Esperando horário" to Ink.Good
            openNotes.isNotEmpty() -> count(openNotes.size, "nota aberta", "notas abertas") to Ink.Warn
            else -> "Pronto para assistir" to Ink.Violet
        }
    }

@Composable
fun ReviewDetail(id: String, o: Overview) {
    val app = LocalApp.current
    val api = LocalApi.current
    var own by remember { mutableStateOf<ReviewItem?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    val item = o.review?.find { it.id == id } ?: own
    val keep: (ReviewItem) -> Unit = { own = it; app.replace(it) }
    if (item == null) {
        suspend fun load() { problem = null; app.attempt({ problem = it }) { own = api.reviewItem(id) } }
        LaunchedEffect(id) { load() }
        DetailFrame(LocalLight.current.value, null) { Loading(problem) { app.act { load() } } }
        return
    }

    val sheets = LocalSheets.current
    val file = item.render?.file
    // The light copy when there is one; fixed for this render, so one that appears later does not restart the video.
    val player = rememberClipPlayer(remember(file) { item.render?.watch?.let { Footage(api.fileUrl(it)) } })
    // Once this clip is here, fetch the next ones waiting, so opening them is instant.
    val context = androidx.compose.ui.platform.LocalContext.current
    val settled = player == null || player.loaded >= 100 || player.problem != null
    LaunchedEffect(id, settled) {
        if (!settled) return@LaunchedEffect
        val queue = o.review.orEmpty().filter { it.needsOwner && it.render?.watch != null }
        val after = queue.dropWhile { it.id != id }.drop(1).ifEmpty { queue.filter { it.id != id } }
        Media.prefetch(context, after.take(2).mapNotNull { it.render?.watch?.let(api::fileUrl) })
    }
    DisposableEffect(Unit) { onDispose { Media.stop() } }
    val tiktok = o.accounts.find { it.platform == "tiktok" }
    val noteHere = {
        player?.exo?.pause()
        sheets.show("Adicionar nota") { NoteSheet(item, player?.seconds?.takeIf { player.drawn }, keep) }
    }

    DetailFrame(Accent.of(item.clip.projectId), {
        when {
            item.status == "fix_requested" -> Row(Modifier.weight(1f).floatingGlass(LocalBackdrop.current, Shapes.Pane).padding(horizontal = 20.dp, vertical = 16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Icon(Icons.Wand, null, Modifier.size(20.dp), Ink.Warn)
                Text("O Claude está com suas notas. O clipe volta aqui ajustado.", style = Type.Subhead)
            }
            item.status == "approved" -> GlassButton("Escolher horário para postar", Modifier.weight(1f), Look.Solid, Icons.Clock, enabled = file != null) {
                sheets.show("Postar este clipe") { Schedule(item.plan(api, keep)) }
            }
            else -> {
                if (item.openNotes.isNotEmpty()) GlassButton("Pedir ajustes", Modifier.weight(1f), Look.Solid, Icons.Wand) {
                    sheets.confirm("Devolver ao Claude?", "O Claude recebe suas ${count(item.openNotes.size, "nota")}, ajusta o clipe e devolve aqui.", "Pedir ajustes") {
                        app.act("Enviado ao Claude") { keep(api.requestFix(item.id)) }
                    }
                } else GlassButton("Aprovar", Modifier.weight(1f), Look.Solid, Icons.Check, enabled = file != null) {
                    player?.exo?.pause()
                    sheets.show("Aprovar este clipe?") { ApproveSheet(item, tiktok, keep) }
                }
                RoundButton(Icons.Note, "Adicionar nota", tint = LocalAccent.current.light, size = 56.dp, floating = true, onClick = noteHere)
            }
        }
    }) {
        PlayerPane(player, item.clip.thumbnailKey, Modifier.fillMaxWidth(0.72f).widthIn(max = 420.dp).aspectRatio(9f / 16f).shared("review-${item.id}", Shapes.Pane))
        val (word, color) = item.standing
        Heading(item.clip.title.ifBlank { "Clipe sem título" }, item.clip.projectName) { Tag(word, color) }
        item.message?.takeIf { it.isNotBlank() }?.let { Panel("Do Claude") { LongText(it) } }
        NotesPanel(item, player, keep)
        TextsPanel(item, o.accounts, keep)
        PostsPanel(item.posts.values.filterNotNull())
        if (item.status == "pending" && item.openNotes.isEmpty() && file != null) GlassButton("Escolher o horário você mesmo", Modifier.fillMaxWidth(), icon = Icons.Clock) {
            player?.exo?.pause()
            sheets.show("Postar este clipe") { Schedule(item.plan(api, keep)) }
        }
    }
}

private fun ReviewItem.plan(api: Api, keep: (ReviewItem) -> Unit) = PostPlan(
    texts = PLATFORMS.associateWith(::textFor), taken = posts.filterValues { it?.isLive == true }.keys,
) { platforms, texts, at ->
    val privacy = texts["tiktok"]?.privacy
    if ("tiktok" in platforms && privacy != textFor("tiktok").privacy) keep(api.saveTexts(id, mapOf("tiktok" to textFor("tiktok").copy(privacy = privacy))))
    keep(api.postReview(id, platforms, at))
}

/** One thing's own screen, in its project's colour. Back and [corner] float above; [actions] float at the thumb. */
@Composable
fun DetailFrame(
    accent: Accent, actions: (@Composable RowScope.() -> Unit)?, corner: @Composable () -> Unit = {}, content: @Composable ColumnScope.() -> Unit,
) = Lit(accent) {
    val nav = LocalNav.current
    val under = remember { HazeState() }
    Box(Modifier.fillMaxSize()) {
        Box(Modifier.fillMaxSize().hazeSource(under)) {
            Column(
                Modifier.fillMaxSize().fadeTop(statusBarHeight()).verticalScroll(rememberScrollState()).padding(screenPadding(112.dp)).padding(top = 52.dp),
                Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally, content,
            )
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
private fun NotesPanel(item: ReviewItem, player: ClipPlayer?, keep: (ReviewItem) -> Unit) {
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
private fun ColumnScope.ApproveSheet(item: ReviewItem, tiktok: Account?, keep: (ReviewItem) -> Unit) {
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
        app.act("Aprovados") {
            try {
                if (privacy != before) api.saveTexts(item.id, mapOf("tiktok" to item.textFor("tiktok").copy(privacy = privacy)))
                keep(api.approve(item.id))
                sheets.hide()
            } finally { busy = false }
        }
    }
    GlassButton("Agora não", Modifier.fillMaxWidth()) { sheets.hide() }
}

@Composable
private fun TextsPanel(item: ReviewItem, accounts: List<Account>, keep: (ReviewItem) -> Unit) {
    val sheets = LocalSheets.current
    var platform by rememberSaveable { mutableStateOf(PLATFORMS.first()) }
    val text = item.textFor(platform)
    Panel("Texto", {
        Text(
            "Editar",
            Modifier.pressable { sheets.show("Texto do ${platformName(platform)}") { TextSheet(item, platform, accounts, keep) } }.padding(start = 20.dp, end = 20.dp, top = 18.dp),
            style = Type.Subhead, color = LocalAccent.current.color,
        )
    }) {
        Segments(PLATFORMS.map { it to platformName(it) }, platform) { platform = it }
        Column(Modifier.padding(horizontal = 4.dp), Arrangement.spacedBy(8.dp)) {
            if (platform != "instagram" && text.title.isNotBlank()) Text(text.title, style = Type.Headline)
            if (text.caption.isNotBlank()) LongText(text.caption)
            if (text.hashtags.isNotEmpty()) Text(text.hashtags.joinToString(" ") { "#$it" }, style = Type.Subhead, color = Ink.Secondary)
            if (platform != "instagram") Text("Visível para: ${text.privacy?.let(::privacyName) ?: "ainda não escolhido"}", style = Type.Footnote, color = if (text.privacy == null) Ink.Warn else Ink.Tertiary)
        }
    }
}

@Composable
private fun ColumnScope.TextSheet(item: ReviewItem, platform: String, accounts: List<Account>, keep: (ReviewItem) -> Unit) {
    val app = LocalApp.current
    val api = LocalApi.current
    val sheets = LocalSheets.current
    val before = item.textFor(platform)
    var title by remember { mutableStateOf(before.title) }
    var caption by remember { mutableStateOf(before.caption) }
    var tags by remember { mutableStateOf(before.hashtags.joinToString(" ") { "#$it" }) }
    var privacy by remember { mutableStateOf(before.privacy) }
    var busy by remember { mutableStateOf(false) }
    val sentences = KeyboardOptions(KeyboardCapitalization.Sentences)
    if (platform != "instagram") Field(title, "Título", keyboard = sentences) { title = it.take(100) }
    Field(caption, if (platform == "youtube") "Descrição" else "Legenda", lines = 4, keyboard = sentences) { caption = it.take(2200) }
    Field(tags, "Hashtags", hint = "#gaming #shorts") { tags = it }
    if (platform == "youtube") {
        FieldLabel("Quem pode ver")
        ChipRow { listOf("public", "unlisted", "private").forEach { Chip(privacyName(it), privacy == it) { privacy = it } } }
    }
    accounts.find { it.platform == "tiktok" && platform == "tiktok" }?.let { TikTokPrivacy(it, privacy) { p -> privacy = p } }
    GlassButton("Salvar", Modifier.fillMaxWidth(), Look.Solid, busy = busy) {
        busy = true
        app.act("Salvo") {
            try {
                keep(api.saveTexts(item.id, mapOf(platform to before.copy(title = title.trim(), caption = caption.trim(), hashtags = parseTags(tags), privacy = privacy))))
                sheets.hide()
            } finally { busy = false }
        }
    }
}

@Composable
fun PostsPanel(posts: List<Post>) {
    if (posts.isEmpty()) return
    Panel("Posts") { posts.forEach { PostRow(it, showTitle = false) } }
}
