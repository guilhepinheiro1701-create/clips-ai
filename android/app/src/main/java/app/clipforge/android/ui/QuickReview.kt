/**
 * Quick review: every clip waiting for the owner, one per screen, swipe up for the next.
 *
 * Built for going through dozens of clips on the phone: the clip plays as soon
 * as it is on screen, Approve is one tap and moves on (with Undo), and the
 * next two clips are fetched while this one plays, so a slow connection waits
 * once at the start rather than at every clip.
 */
package app.clipforge.android.ui

import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.pager.VerticalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.clipforge.android.AppModel
import app.clipforge.android.Overview
import app.clipforge.android.data.*
import kotlinx.coroutines.launch

@Composable
fun QuickReview(o: Overview) {
    val app = LocalApp.current
    val api = LocalApi.current
    val context = LocalContext.current
    // The queue as it was on opening: approving a clip must not shift the pages.
    val ids = remember { o.review.orEmpty().filter { it.needsOwner && it.render?.file != null }.map { it.id } }
    val byId = o.review.orEmpty().associateBy { it.id }
    // What each clip plays, fixed the first time it is seen: a light copy that
    // appears halfway through must not restart the video.
    val urls = remember { mutableMapOf<String, String?>() }
    fun urlOf(id: String): String? = urls.getOrPut(id) { byId[id]?.render?.watch?.let(api::fileUrl) }

    if (ids.isEmpty()) {
        DetailFrame(LocalLight.current.value, null) {
            Empty(Icons.Check, "Tudo em dia", "Quando o Claude termina uma edição, ela chega aqui para você assistir.")
        }
        return
    }

    val pager = rememberPagerState { ids.size }
    val here = pager.settledPage
    val player = rememberClipPlayer(remember(here) { urlOf(ids[here])?.let { Footage(it) } })
    LaunchedEffect(player) { player?.exo?.play() }

    // Once this clip has fully arrived (or will not), fetch the next two.
    val settled = player == null || player.loaded >= 100 || player.problem != null
    LaunchedEffect(here, settled) {
        if (settled) Media.prefetch(context, ids.drop(here + 1).take(2).mapNotNull(::urlOf))
    }
    DisposableEffect(Unit) { onDispose { Media.stop() } }

    val tiktok = o.accounts.find { it.platform == "tiktok" }
    val done = ids.count { byId[it]?.status != "pending" }

    Lit(LocalLight.current.value) {
        Box(Modifier.fillMaxSize().background(Ink.Night)) {
            VerticalPager(pager, Modifier.fillMaxSize(), key = { ids[it] }) { page ->
                val item = byId[ids[page]]
                if (item == null) Box(Modifier.fillMaxSize(), Alignment.Center) { Text("Este clipe saiu da fila.", color = Ink.Secondary) }
                else QuickPage(item, if (page == here) player else null, page, ids.size, pager, tiktok, app)
            }
            Row(
                Modifier.statusBarsPadding().fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
                Arrangement.SpaceBetween, Alignment.CenterVertically,
            ) {
                val nav = LocalNav.current
                RoundButton(Icons.Back, "Voltar", floating = true) { nav.back() }
                Text(
                    "${here + 1} de ${ids.size}" + if (done > 0) " · $done feitos" else "",
                    Modifier.floatingGlass(LocalBackdrop.current, Shapes.Pill).padding(horizontal = 16.dp, vertical = 10.dp),
                    style = Type.Footnote,
                )
            }
        }
    }

    // The whole queue went through.
    LaunchedEffect(done) { if (done == ids.size) app.tell("Todos os ${ids.size} revisados") }
}

@Composable
private fun QuickPage(item: ReviewItem, player: ClipPlayer?, page: Int, count: Int, pager: PagerState, tiktok: Account?, app: AppModel) {
    val api = LocalApi.current
    val sheets = LocalSheets.current
    val scope = rememberCoroutineScope()
    val keep: (ReviewItem) -> Unit = { app.replace(it) }
    fun next() { if (page + 1 < count) scope.launch { pager.animateScrollToPage(page + 1) } }

    fun approve(privacy: String?) {
        player?.exo?.pause()
        val id = item.id
        app.act {
            if (privacy != null) api.saveTexts(id, mapOf("tiktok" to item.textFor("tiktok").copy(privacy = privacy)))
            keep(api.approve(id))
            app.tell("Aprovado", action = "Desfazer") { app.act("De volta à revisão") { keep(api.setReviewStatus(id, "pending")) } }
        }
        next()
    }

    Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().padding(top = 64.dp, bottom = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.weight(1f).fillMaxWidth().padding(horizontal = 16.dp), Alignment.Center) {
            PlayerPane(player, item.clip.thumbnailKey, Modifier.fillMaxHeight().aspectRatio(9f / 16f, matchHeightConstraintsFirst = true))
            androidx.compose.animation.AnimatedVisibility(item.status != "pending", Modifier.align(Alignment.TopCenter).padding(top = 14.dp), enter = fadeIn(), exit = fadeOut()) {
                val (word, color) = when (item.status) {
                    "approved" -> "Aprovado" to Ink.Good
                    "fix_requested" -> "Enviado ao Claude" to Ink.Warn
                    else -> item.status to Ink.Secondary
                }
                Tag(word, color)
            }
        }
        Column(Modifier.fillMaxWidth().padding(horizontal = 22.dp, vertical = 12.dp), Arrangement.spacedBy(3.dp)) {
            Text(item.clip.title.ifBlank { "Clipe sem título" }, style = Type.Headline, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(
                listOfNotNull(item.clip.projectName.takeIf { it.isNotBlank() }, clock(item.clip.durationSec), item.openNotes.size.takeIf { it > 0 }?.let { count(it, "nota") })
                    .joinToString(" · "),
                style = Type.Footnote, color = Ink.Secondary, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
            item.message?.takeIf { it.isNotBlank() }?.let { Text(it, style = Type.Footnote, color = Ink.Secondary, maxLines = 2, overflow = TextOverflow.Ellipsis) }
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp).widthIn(max = 560.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            RoundButton(Icons.Note, "Adicionar nota", size = 56.dp) {
                player?.exo?.pause()
                sheets.show("Adicionar nota") { NoteSheet(item, player?.seconds?.takeIf { player.drawn }, keep, onSent = { next() }) }
            }
            when {
                item.status == "approved" -> GlassButton("Desfazer", Modifier.weight(1f), icon = Icons.Retry) {
                    app.act("De volta à revisão") { keep(api.setReviewStatus(item.id, "pending")) }
                }
                item.status != "pending" -> GlassButton("Próximo", Modifier.weight(1f), icon = Icons.Forward, enabled = page + 1 < count) { next() }
                item.openNotes.isNotEmpty() -> GlassButton("Pedir ajustes", Modifier.weight(1f), Look.Solid, Icons.Wand) {
                    player?.exo?.pause()
                    app.act("Enviado ao Claude") { keep(api.requestFix(item.id)) }
                    next()
                }
                else -> {
                    GlassButton("Pular", Modifier.weight(0.8f), enabled = page + 1 < count) { next() }
                    GlassButton("Aprovar", Modifier.weight(1.2f), Look.Solid, Icons.Check) {
                        val needs = tiktok != null && item.textFor("tiktok").privacy == null
                        val chosen = app.quickPrivacy
                        when {
                            !needs -> approve(null)
                            chosen != null -> approve(chosen)
                            else -> {
                                player?.exo?.pause()
                                sheets.show("Quem vê estes no TikTok?") { PrivacyOnce(tiktok!!) { app.quickPrivacy = it; sheets.hide(); approve(it) } }
                            }
                        }
                    }
                }
            }
        }
    }
}

/** TikTok asks who may see each post; asked once per quick review and used for the rest. */
@Composable
private fun androidx.compose.foundation.layout.ColumnScope.PrivacyOnce(tiktok: Account, onChosen: (String) -> Unit) {
    var privacy by remember { mutableStateOf<String?>(null) }
    Text("Vale para todo clipe que você aprovar nesta revisão rápida.", Modifier.padding(horizontal = 4.dp), color = Ink.Secondary)
    TikTokPrivacy(tiktok, privacy) { privacy = it }
    Spacer(Modifier.height(4.dp))
    GlassButton("Aprovar", Modifier.fillMaxWidth(), Look.Solid, Icons.Check, enabled = privacy != null) { onChosen(privacy!!) }
}
