/**
 * Reviewing one clip after another. Every clip is a card: drag it left to skip to the next, right to bring the last
 * one back. Upright there is the calm page (from the list) and the one-tap one (Revisão rápida); on its side both
 * become a desk, with the video, the words and every decision in view at once.
 */
package app.clipforge.android.ui

import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.edit
import app.clipforge.android.AppModel
import app.clipforge.android.Overview
import app.clipforge.android.data.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** What the owner can decide about the clip in front, the same on every layout. */
@Stable
internal class Decide(
    private val app: AppModel, private val api: Api, private val sheets: SheetHost, private val deck: Deck, private val scope: CoroutineScope,
    val item: ReviewItem, val player: ClipPlayer?, val tiktok: Account?,
) {
    val keep: (ReviewItem) -> Unit = { app.replace(it) }

    fun next(stamp: Stamp? = null) { scope.launch { deck.go(1, stamp = stamp) } }
    fun previous() { scope.launch { deck.go(-1) } }

    private fun approve(privacy: String?) {
        player?.exo?.pause()
        val id = item.id
        app.act {
            if (privacy != null) api.saveTexts(id, mapOf("tiktok" to item.textFor("tiktok").copy(privacy = privacy)))
            keep(api.approve(id))
            app.tell("Aprovado", action = "Desfazer") { undo() }
        }
        next(Stamp("Aprovado", Ink.Good))
    }

    /** One tap. TikTok's "who can see it" is asked once and used for the rest. */
    fun approve() {
        val chosen = app.quickPrivacy
        when {
            tiktok == null || item.textFor("tiktok").privacy != null -> approve(null)
            chosen != null -> approve(chosen)
            else -> {
                player?.exo?.pause()
                sheets.show("Quem vê estes no TikTok?") { PrivacyOnce(tiktok) { app.quickPrivacy = it; sheets.hide(); approve(it) } }
            }
        }
    }

    fun undo() = app.act("De volta à revisão") { keep(api.setReviewStatus(item.id, "pending")) }

    /** Off the queue, or back on it. Nothing is deleted. */
    fun archive() {
        player?.exo?.pause()
        val was = item.status
        app.act {
            keep(api.setReviewStatus(item.id, if (was == "archived") "pending" else "archived"))
            app.tell(if (was == "archived") "De volta à revisão" else "Arquivado", action = "Desfazer") { app.act { keep(api.setReviewStatus(item.id, if (was == "archived") "archived" else "pending")) } }
        }
        if (was != "archived") next(Stamp("Arquivado", Ink.Secondary))
    }

    fun requestFix() {
        player?.exo?.pause()
        app.act("Enviado ao Claude") { keep(api.requestFix(item.id)) }
        next(Stamp("Ajustar", Ink.Warn))
    }

    /** A ready-made correction: noted, sent to Claude and on to the next clip. */
    fun quick(note: QuickNote, at: Double?) {
        player?.exo?.pause()
        val before = item.notes.map { it.id }.toSet()
        app.act {
            val added = api.addNote(item.id, note.text, at).notes.firstOrNull { it.id !in before }
            keep(api.requestFix(item.id))
            app.tell("Enviado ao Claude: ${note.title}", action = "Desfazer") {
                app.act("De volta à revisão") {
                    val back = api.setReviewStatus(item.id, "pending")
                    keep(if (added != null) api.deleteNote(item.id, added.id) else back)
                }
            }
        }
        next(Stamp(note.title, Ink.Warn))
    }

    fun note() {
        player?.exo?.pause()
        sheets.show("Adicionar nota") { NoteSheet(item, player?.seconds?.takeIf { player.drawn }, keep, onSent = { next(Stamp("Ajustar", Ink.Warn)) }) }
    }

    fun schedule() {
        player?.exo?.pause()
        sheets.show("Postar este clipe") { Schedule(item.plan(api, keep)) }
    }
}

/** [start]: open at this clip, with the others of its kind behind it. Null: Revisão rápida, from the first one waiting. */
@Composable
fun ReviewFlow(start: String?, o: Overview) {
    val app = LocalApp.current
    val api = LocalApi.current
    val context = LocalContext.current
    val byId = o.review.orEmpty().associateBy { it.id }
    var own by remember { mutableStateOf<ReviewItem?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }

    val opened = start?.let { byId[it] ?: own }
    if (o.review == null || (start != null && opened == null)) {
        suspend fun load() { problem = null; app.attempt({ problem = it }) { if (start != null) own = api.reviewItem(start) else app.refresh() } }
        LaunchedEffect(start) { load() }
        DetailFrame(LocalLight.current.value, null) { Loading(problem ?: o.problem.takeIf { start == null }) { app.act { load() } } }
        return
    }
    // The queue as it was on opening: approving a clip must not shift the cards.
    val ids = rememberSaveable {
        if (opened == null) o.review.filter { it.needsOwner && it.render?.file != null }.joinToString(",") { it.id }
        else o.review.filter { it.status == opened.status }.map { it.id }.let { if (start in it) it else listOf(start!!) }.joinToString(",")
    }.split(",").filter { it.isNotEmpty() }
    if (ids.isEmpty()) {
        DetailFrame(LocalLight.current.value, null) { Empty(Icons.Check, "Tudo em dia", "Quando o Claude termina uma edição, ela chega aqui para você assistir.") }
        return
    }

    val deck = rememberDeck(ids.indexOf(start).coerceAtLeast(0))
    val first = rememberSaveable { deck.index }
    val item = ids.getOrNull(deck.index)?.let { byId[it] ?: own?.takeIf { mine -> mine.id == it } }
    // The light copy when there is one; fixed for this render, so one that appears later does not restart the video.
    val player = rememberClipPlayer(remember(item?.id, item?.render?.file) { item?.render?.watch?.let { Footage(api.fileUrl(it)) } })
    val wide = isWide()
    LaunchedEffect(player) { if (start == null || deck.index != first) player?.exo?.play() }
    LaunchedEffect(player, app.reviewSpeed) { player?.exo?.setPlaybackSpeed(app.reviewSpeed) }
    // Once this clip is here, fetch the next ones, so moving on is instant.
    val settled = player == null || player.loaded >= 100 || player.problem != null
    LaunchedEffect(deck.index, settled) {
        if (settled) Media.prefetch(context, ids.drop(deck.index + 1).take(2).mapNotNull { byId[it]?.render?.watch?.let(api::fileUrl) })
    }
    DisposableEffect(Unit) { onDispose { Media.stop() } }
    LaunchedEffect(Unit) {
        val seen = context.getSharedPreferences("hints", 0)
        if (ids.size > 1 && !seen.getBoolean("deck", false)) {
            delay(900)
            seen.edit { putBoolean("deck", true) }
            if (deck.has(1)) deck.peek()
        }
    }

    val scope = rememberCoroutineScope()
    val sheets = LocalSheets.current
    val tiktok = o.accounts.find { it.platform == "tiktok" }
    val done = ids.count { id -> byId[id]?.let { it.status != "pending" } ?: true }
    DeckView(deck, ids) { i, front ->
        val shown = byId[ids[i]] ?: own?.takeIf { it.id == ids[i] }
        if (shown == null) DetailFrame(LocalLight.current.value, null) { Empty(Icons.Check, "Este clipe saiu da fila", "Arraste para o lado para ver o próximo.") }
        else {
            val decide = remember(shown, player, tiktok, front) { Decide(app, api, sheets, deck, scope, shown, if (front) player else null, tiktok) }
            val place = "${i + 1} de ${ids.size}" + if (start == null && done > 0) " · $done feitos" else ""
            // Only the card in front sets the room's light.
            val lit: @Composable (@Composable () -> Unit) -> Unit = { content ->
                val accent = if (start == null && !wide) LocalLight.current.value else Accent.of(shown.clip.projectId)
                if (front) Lit(accent, content = content) else CompositionLocalProvider(LocalAccent provides accent, content = content)
            }
            lit {
                when {
                    wide -> ReviewDesk(decide, o.accounts, place, i > 0, i + 1 < ids.size)
                    start == null -> QuickCard(decide, place, i + 1 < ids.size)
                    else -> ReviewPage(decide, o.accounts, place.takeIf { ids.size > 1 }, front)
                }
            }
        }
    }

    // The whole queue went through.
    LaunchedEffect(done) { if (start == null && done == ids.size) app.tell("Todos os ${ids.size} revisados") }
}

/** Upright, from the list: everything about the clip, on one page. */
@Composable
private fun ReviewPage(d: Decide, accounts: List<Account>, place: String?, front: Boolean) {
    val item = d.item
    val app = LocalApp.current
    val sheets = LocalSheets.current
    val api = LocalApi.current
    val file = item.render?.file
    DetailFrame(LocalAccent.current, {
        when {
            item.status == "fix_requested" -> WithClaude(Modifier.weight(1f))
            item.status == "archived" -> GlassButton("Voltar para a revisão", Modifier.weight(1f), Look.Solid, Icons.Undo) { d.archive() }
            item.status == "approved" -> GlassButton("Escolher horário para postar", Modifier.weight(1f), Look.Solid, Icons.Clock, enabled = file != null) { d.schedule() }
            else -> {
                if (item.openNotes.isNotEmpty()) GlassButton("Pedir ajustes", Modifier.weight(1f), Look.Solid, Icons.Wand) {
                    sheets.confirm("Devolver ao Claude?", "O Claude recebe suas ${count(item.openNotes.size, "nota")}, ajusta o clipe e devolve aqui.", "Pedir ajustes") { d.requestFix() }
                } else GlassButton("Aprovar", Modifier.weight(1f), Look.Solid, Icons.Check, enabled = file != null) {
                    d.player?.exo?.pause()
                    sheets.show("Aprovar este clipe?") { ApproveSheet(item, d.tiktok, d.keep) { d.next(Stamp("Aprovado", Ink.Good)) } }
                }
                RoundButton(Icons.Note, "Adicionar nota", tint = LocalAccent.current.light, size = 56.dp, floating = true, onClick = d::note)
            }
        }
    }, corner = {
        if (place != null) Text(place, Modifier.floatingGlass(LocalBackdrop.current, Shapes.Pill).padding(horizontal = 16.dp, vertical = 14.dp), style = Type.Footnote)
    }, light = front, media = { PlayerPane(d.player, item.clip.thumbnailKey, if (front) it.shared("review-${item.id}", Shapes.Pane) else it, item.marks) }) {
        val (word, color) = item.standing
        Heading(item.clip.title.ifBlank { "Clipe sem título" }, item.facts) { Tag(word, color) }
        item.message?.takeIf { it.isNotBlank() }?.let { Panel("Do Claude") { LongText(it) } }
        NotesPanel(item, d.player, d.keep)
        TextsPanel(item, accounts, d.keep)
        PostsPanel(item.posts.values.filterNotNull())
        if (item.status == "pending" && item.openNotes.isEmpty() && file != null) GlassButton("Escolher o horário você mesmo", Modifier.fillMaxWidth(), icon = Icons.Clock) { d.schedule() }
        EditorButton(item, api, app)
        if (item.status != "archived") GlassButton("Arquivar", Modifier.fillMaxWidth(), icon = Icons.Inbox) { d.archive() }
    }
}

@Composable
private fun EditorButton(item: ReviewItem, api: Api, app: AppModel) {
    val nav = LocalNav.current
    GlassButton("Abrir o clipe para editar", Modifier.fillMaxWidth(), icon = Icons.Edit) { nav.navigate("clip/${item.clip.id}") }
}

@Composable
private fun WithClaude(modifier: Modifier) = Row(
    modifier.glass(Shapes.Pane).padding(horizontal = 20.dp, vertical = 16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
) {
    Icon(Icons.Wand, null, Modifier.size(20.dp), Ink.Warn)
    Text("O Claude está com suas notas. O clipe volta aqui ajustado.", style = Type.Subhead)
}

/** Upright, Revisão rápida: the video as large as it goes and one tap to decide. */
@Composable
private fun QuickCard(d: Decide, place: String, more: Boolean) {
    val item = d.item
    val nav = LocalNav.current
    Column(Modifier.fillMaxSize().safeDrawingPadding().padding(vertical = 10.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 10.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) {
            RoundButton(Icons.Back, "Voltar") { nav.back() }
            Text(place, Modifier.glass(Shapes.Pill).padding(horizontal = 16.dp, vertical = 10.dp), style = Type.Footnote)
        }
        Box(Modifier.weight(1f).fillMaxWidth().padding(horizontal = 16.dp), Alignment.Center) {
            PlayerPane(d.player, item.clip.thumbnailKey, Modifier.fillMaxHeight().aspectRatio(9f / 16f, matchHeightConstraintsFirst = true), item.marks)
            Decided(item, Modifier.align(Alignment.TopCenter).padding(top = 14.dp))
        }
        Column(Modifier.fillMaxWidth().padding(horizontal = 22.dp, vertical = 12.dp), Arrangement.spacedBy(3.dp)) {
            Text(item.clip.title.ifBlank { "Clipe sem título" }, style = Type.Headline, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(item.facts, style = Type.Footnote, color = Ink.Secondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
            item.message?.takeIf { it.isNotBlank() }?.let { Text(it, style = Type.Footnote, color = Ink.Secondary, maxLines = 2, overflow = TextOverflow.Ellipsis) }
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp).widthIn(max = 560.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            RoundButton(Icons.Note, "Adicionar nota", size = 56.dp, onClick = d::note)
            when {
                item.status == "approved" -> GlassButton("Desfazer", Modifier.weight(1f), icon = Icons.Retry) { d.undo() }
                item.status != "pending" -> GlassButton("Próximo", Modifier.weight(1f), icon = Icons.Forward, enabled = more) { d.next() }
                item.openNotes.isNotEmpty() -> GlassButton("Pedir ajustes", Modifier.weight(1f), Look.Solid, Icons.Wand) { d.requestFix() }
                else -> {
                    GlassButton("Pular", Modifier.weight(0.8f), enabled = more) { d.next() }
                    GlassButton("Aprovar", Modifier.weight(1.2f), Look.Solid, Icons.Check) { d.approve() }
                }
            }
        }
    }
}

private val ReviewItem.facts
    get() = listOfNotNull(clip.momentLabel, clip.projectName.takeIf { it.isNotBlank() }, clock(clip.durationSec), clip.score?.let { "nota ${it.toInt()}" }, openNotes.size.takeIf { it > 0 }?.let { count(it, "nota") }).joinToString(" · ")

@Composable
private fun Decided(item: ReviewItem, modifier: Modifier) =
    androidx.compose.animation.AnimatedVisibility(item.status != "pending", modifier, enter = fadeIn(), exit = fadeOut()) {
        val (word, color) = when (item.status) {
            "approved" -> "Aprovado" to Ink.Good
            "fix_requested" -> "Enviado ao Claude" to Ink.Warn
            "archived" -> "Arquivado" to Ink.Secondary
            else -> item.status to Ink.Secondary
        }
        Tag(word, color)
    }

/**
 * On its side: the video fills the height on the left, what there is to read sits in the middle, and the right hand
 * has every decision under it. A quick correction is one tap: noted, sent, next clip.
 */
@Composable
internal fun ReviewDesk(d: Decide, accounts: List<Account>, place: String, before: Boolean, more: Boolean) {
    val item = d.item
    val app = LocalApp.current
    val api = LocalApi.current
    val nav = LocalNav.current
    val file = item.render?.file
    val quick = rememberQuickNotes()
    var here by rememberSaveable(item.id) { mutableStateOf(false) }
    Row(Modifier.fillMaxSize().safeDrawingPadding().padding(horizontal = 12.dp, vertical = 10.dp), Arrangement.spacedBy(14.dp)) {
        Box(Modifier.fillMaxHeight(), Alignment.Center) {
            PlayerPane(d.player, item.clip.thumbnailKey, Modifier.fillMaxHeight().aspectRatio(9f / 16f, matchHeightConstraintsFirst = true), item.marks)
            Decided(item, Modifier.align(Alignment.TopCenter).padding(top = 10.dp))
        }

        Column(Modifier.weight(1f).fillMaxHeight(), Arrangement.spacedBy(8.dp)) {
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                RoundButton(Icons.Back, "Voltar", size = 44.dp) { nav.back() }
                Column(Modifier.weight(1f)) {
                    Text(item.clip.title.ifBlank { "Clipe sem título" }, style = Type.Headline, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Text("$place · ${item.facts}", style = Type.Caption, color = Ink.Secondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState()), Arrangement.spacedBy(8.dp)) {
                val (word, color) = item.standing
                if (item.status != "pending" || file == null) Status(word, color, Modifier.padding(horizontal = 6.dp))
                item.message?.takeIf { it.isNotBlank() }?.let { Panel("Do Claude") { LongText(it) } }
                NotesPanel(item, d.player, d.keep)
                TextsPanel(item, accounts, d.keep)
                PostsPanel(item.posts.values.filterNotNull())
            }
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                val p = d.player
                RoundButton(Icons.Rewind, "Voltar 3 segundos", size = 44.dp) { p?.seekSec((p.seconds - 3).coerceAtLeast(0.0)) }
                RoundButton(if (p?.playing == true) Icons.Pause else Icons.Play, if (p?.playing == true) "Pausar" else "Reproduzir", size = 44.dp) { p?.toggle() }
                RoundButton(Icons.FastForward, "Avançar 3 segundos", size = 44.dp) { p?.seekSec((p.seconds + 3).coerceAtMost(p.duration / 1000.0)) }
                Segments(listOf(1f to "1×", 1.5f to "1,5×", 2f to "2×"), app.reviewSpeed, Modifier.weight(1f)) { app.reviewSpeed = it }
            }
        }

        Column(Modifier.widthIn(min = 210.dp, max = 290.dp).fillMaxWidth(0.42f).fillMaxHeight(), Arrangement.spacedBy(8.dp)) {
            when {
                item.status == "archived" -> GlassButton("Voltar para a revisão", Modifier.fillMaxWidth(), Look.Solid, Icons.Undo) { d.archive() }
                item.status == "approved" -> {
                    GlassButton("Escolher horário", Modifier.fillMaxWidth(), Look.Solid, Icons.Clock, enabled = file != null) { d.schedule() }
                    GlassButton("Desfazer", Modifier.fillMaxWidth(), icon = Icons.Retry) { d.undo() }
                }
                item.status == "fix_requested" -> WithClaude(Modifier.fillMaxWidth())
                item.openNotes.isNotEmpty() -> GlassButton("Pedir ajustes", Modifier.fillMaxWidth(), Look.Solid, Icons.Wand) { d.requestFix() }
                else -> GlassButton("Aprovar", Modifier.fillMaxWidth(), Look.Solid, Icons.Check, enabled = file != null) { d.approve() }
            }
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                RoundButton(Icons.Back, "Clipe anterior", size = 46.dp, tint = if (before) Ink.Primary else Ink.Tertiary) { d.previous() }
                RoundButton(Icons.Note, "Escrever uma nota", size = 46.dp, tint = LocalAccent.current.light, onClick = d::note)
                RoundButton(Icons.Edit, "Abrir o clipe para editar", size = 46.dp) { nav.navigate("clip/${item.clip.id}") }
                if (item.status != "archived") RoundButton(Icons.Inbox, "Arquivar", size = 46.dp, onClick = d::archive)
                RoundButton(Icons.Forward, "Pular para o próximo", size = 46.dp, tint = if (more) Ink.Primary else Ink.Tertiary) { d.next() }
            }
            if (item.status == "pending") Column(Modifier.weight(1f).fillMaxWidth().glass().verticalScroll(rememberScrollState()).padding(12.dp), Arrangement.spacedBy(10.dp)) {
                Text("Correções rápidas", style = Type.Footnote, color = Ink.Secondary)
                if (quick.isEmpty()) Text("Crie as suas em Ajustes › Respostas rápidas. Cada uma vira um botão aqui.", style = Type.Footnote, color = Ink.Tertiary)
                else {
                    QuickGrid(quick, file != null) { d.quick(it, d.player?.takeIf { p -> here && p.drawn }?.seconds) }
                    Toggle("Só no ponto atual", here, "Marca o segundo em que o vídeo está") { here = it }
                }
            } else Spacer(Modifier.weight(1f))
        }
    }
}

/** TikTok asks who may see each post; asked once per session of review and used for the rest. */
@Composable
private fun ColumnScope.PrivacyOnce(tiktok: Account, onChosen: (String) -> Unit) {
    var privacy by remember { mutableStateOf<String?>(null) }
    Text("Vale para todo clipe que você aprovar nesta revisão rápida.", Modifier.padding(horizontal = 4.dp), color = Ink.Secondary)
    TikTokPrivacy(tiktok, privacy) { privacy = it }
    Spacer(Modifier.height(4.dp))
    GlassButton("Aprovar", Modifier.fillMaxWidth(), Look.Solid, Icons.Check, enabled = privacy != null) { onChosen(privacy!!) }
}
