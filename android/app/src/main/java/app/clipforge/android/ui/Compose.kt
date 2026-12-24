/** Postar: pick a finished clip, write each network's text, and send it now or at a time. The site's /post. */
package app.clipforge.android.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.clipforge.android.Overview
import app.clipforge.android.data.*
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.YearMonth
import java.time.ZoneId

val YouTubeCategories = listOf("20" to "Games", "24" to "Entretenimento", "23" to "Comédia", "22" to "Pessoas e blogs", "17" to "Esportes")
val YouTubePrivacy = listOf("public" to "Público", "unlisted" to "Não listado", "private" to "Privado")

/** One network's side of a post. */
data class NetworkDraft(
    val on: Boolean = false, val accountId: String = "", val privacy: String? = null, val own: Boolean = false, val title: String = "", val caption: String = "", val categoryId: String = "20",
)

/** What stops the post from going out, or null. */
fun postMissing(chosen: List<String>, drafts: Map<String, NetworkDraft>, title: String, at: Instant?, now: Instant): String? = when {
    chosen.isEmpty() -> "Escolha uma rede"
    "tiktok" in chosen && drafts["tiktok"]?.privacy == null -> "Diga quem pode ver no TikTok"
    "youtube" in chosen && title.isBlank() && drafts["youtube"]?.let { it.own && it.title.isNotBlank() } != true -> "O YouTube precisa de título"
    at != null && at.isBefore(now) -> "Esse horário já passou"
    else -> null
}

/** What the server gets for each chosen network. */
fun postTargets(chosen: List<String>, drafts: Map<String, NetworkDraft>, title: String, caption: String, tags: List<String>) = chosen.map { p ->
    val d = drafts.getValue(p)
    PostTarget(
        d.accountId, if (d.own && d.title.isNotBlank()) d.title.trim() else title.trim(), if (d.own && d.caption.isNotBlank()) d.caption.trim() else caption.trim(), tags,
        if (p == "instagram" || p == "facebook") null else d.privacy, if (p == "youtube") mapOf("categoryId" to d.categoryId) else null,
    )
}

@Composable
fun PostScreen(clipId: String?, on: String?, o: Overview) = Lit(Accent(30f)) {
    val app = LocalApp.current
    val api = LocalApi.current
    var clips by remember { mutableStateOf<List<Clip>?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    var picked by rememberSaveable { mutableStateOf(clipId) }
    suspend fun load() {
        app.attempt({ problem = it }) {
            val list = api.finishedClips().filter { it.render?.file != null }
            val wanted = picked
            clips = if (wanted != null && list.none { it.id == wanted }) listOf(api.clip(wanted)) + list else list
            problem = null
        }
    }
    LaunchedEffect(Unit) { load() }
    val clip = clips?.find { it.id == picked }
    if (clip == null) PostPicker(clips, o, problem, { app.act { load() } }) { picked = it }
    else key(clip.id) { PostComposer(clip, runCatching { LocalDateTime.parse(on) }.getOrNull(), o) { picked = null } }
}

@Composable
internal fun PostPicker(clips: List<Clip>?, o: Overview, problem: String?, retry: () -> Unit, onPick: (String) -> Unit) {
    val nav = LocalNav.current
    val sheets = LocalSheets.current
    var words by rememberSaveable { mutableStateOf("") }
    LazyVerticalGrid(
        GridCells.Adaptive(if (isWide()) 124.dp else 104.dp), Modifier.fillMaxSize().fadeTop(statusBarHeight()), contentPadding = screenPadding(32.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        fun wide(key: String, content: @Composable () -> Unit) = item(key, { GridItemSpan(maxLineSpan) }) { content() }
        wide("head") { PageTitle("Postar", { RoundButton(Icons.Mine, "Canais e seus @") { sheets.show("Canais e seus @") { HandlesSheet() } }; RoundButton(Icons.FastForward, "Modos de postagem") { nav.navigate("modes") } }) { nav.back() } }
        if (clips == null) { wide("load") { Loading(problem, retry = retry) }; return@LazyVerticalGrid }
        if (o.accounts.isEmpty()) wide("accounts") {
            Panel("Nenhuma conta conectada") {
                Say("Conecte YouTube, TikTok, Instagram ou Facebook para postar daqui.")
                GlassButton("Conectar contas", Modifier.fillMaxWidth(), Look.Solid) { nav.navigate("settings/social") }
            }
        }
        if (clips.isEmpty()) { wide("none") { Empty(Icons.Film, "Nenhum clipe renderizado", "Renderize um clipe e ele aparece aqui, pronto para postar.") { GlassButton("Abrir projetos") { nav.navigate("projects") } } } }
        else {
            wide("find") { Field(words, "Buscar clipe") { words = it } }
            val shown = clips.filter { "${it.title} ${it.projectName}".contains(words.trim(), true) }
            if (shown.isEmpty()) wide("nothing") { Text("Nenhum clipe com esse nome.", Modifier.padding(20.dp), color = Ink.Tertiary) }
            items(shown, { it.id }) { c ->
                val out = o.posts.orEmpty().filter { it.clipId == c.id && it.isLive }.map { it.platform }.distinct()
                Column(Modifier.pressable(label = "Postar ${c.title}") { onPick(c.id) }, Arrangement.spacedBy(6.dp)) {
                    Box {
                        Poster(c.thumbnailKey, Modifier.fillMaxWidth().aspectRatio(9f / 14f))
                        Text(clock(c.durationSec), Modifier.align(Alignment.BottomEnd).padding(7.dp).clip(Shapes.Pill).background(androidx.compose.ui.graphics.Color.Black.copy(alpha = 0.6f)).padding(horizontal = 9.dp, vertical = 3.dp), style = Type.Caption)
                    }
                    Text(c.title.ifBlank { "Clipe sem título" }, style = Type.Footnote, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Text(
                        when (out.size) { 0 -> c.projectName; 1, 2 -> "Já em ${out.joinToString(" e ", transform = ::platformName)}"; else -> "Já em ${out.size} redes" },
                        style = Type.Caption, color = if (out.isEmpty()) Ink.Tertiary else LocalAccent.current.light, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
        wide("history") { PostShelves(o.posts.orEmpty()) }
    }
}

@Composable
internal fun PostComposer(clip: Clip, on: LocalDateTime?, o: Overview, onSwap: () -> Unit) {
    val app = LocalApp.current
    val api = LocalApi.current
    val nav = LocalNav.current
    val sheets = LocalSheets.current
    val taken = o.posts.orEmpty().filter { it.clipId == clip.id && it.isLive }.associateBy { it.platform }
    var title by rememberSaveable { mutableStateOf(clip.title.take(100)) }
    var caption by rememberSaveable { mutableStateOf(clip.description.ifBlank { clip.hook }) }
    var tags by rememberSaveable { mutableStateOf(ArrayList(clip.hashtags.map { it.trimStart('#') })) }
    var drafts by remember { mutableStateOf(PLATFORMS.associateWith { NetworkDraft(privacy = if (it == "youtube") "public" else null) }) }
    LaunchedEffect(o.accounts) { drafts = drafts.mapValues { (p, d) -> if (d.accountId.isEmpty()) d.copy(accountId = o.accounts.find { it.platform == p }?.id.orEmpty()) else d } }
    var later by rememberSaveable { mutableStateOf(on != null) }
    val start = remember { on ?: Instant.now().local().toLocalDateTime().plusHours(1).withMinute(0) }
    var day by remember { mutableStateOf(start.toLocalDate()) }
    var time by remember { mutableStateOf(LocalTime.of(start.hour, start.minute / 5 * 5)) }
    var busy by remember { mutableStateOf(false) }
    val file = clip.render?.watch
    val player = rememberClipPlayer(remember(file) { file?.let { Footage(api.fileUrl(it)) } })

    val at = if (later) day.atTime(time).atZone(ZoneId.systemDefault()).toInstant() else null
    val chosen = PLATFORMS.filter { drafts.getValue(it).let { d -> d.on && d.accountId.isNotEmpty() } && it !in taken }
    /** What goes out on [p], as the server puts it together. */
    fun words(p: String) = drafts.getValue(p).let { d -> Draft(d.title.takeIf { d.own && it.isNotBlank() } ?: title, d.caption.takeIf { d.own && it.isNotBlank() } ?: caption, tags) }
    val missing = postMissing(chosen, drafts, title, at, Instant.now()) ?: "Confira o texto".takeIf { chosen.any { p -> faults(p, words(p)).any { it.stops } } }
    // The suggestions come from one network: the first the post goes to.
    val from = chosen.firstOrNull() ?: "youtube"
    fun send() {
        busy = true
        player?.exo?.pause()
        app.act(if (at != null) "Agendado para ${at.dayAndTime()}" else "Postando") {
            try {
                api.createPosts(PostsBody(clip.id, postTargets(chosen, drafts, title, caption, tags), at?.toString()))
                drafts = drafts.mapValues { it.value.copy(on = false) }
            } finally { busy = false }
        }
    }

    Column(Modifier.fillMaxSize().imePadding().fadeTop(statusBarHeight()).verticalScroll(rememberScrollState()).padding(screenPadding(32.dp)), Arrangement.spacedBy(12.dp)) {
        PageTitle("Postar") { nav.back() }
        Board {
            Group {
                PlayerPane(player, clip.thumbnailKey, Modifier.align(Alignment.CenterHorizontally).height(if (isWide()) 250.dp else 340.dp).aspectRatio(9f / 16f))
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(clip.title.ifBlank { "Clipe sem título" }, style = Type.Headline, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        Text("${clip.projectName} · ${clock(clip.durationSec)}", style = Type.Footnote, color = Ink.Tertiary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    GlassButton("Trocar", onClick = onSwap)
                }
            }
            Panel("Texto") {
                Field(title, "Título no YouTube", keyboard = Sentences) { title = it.take(100) }
                CaptionField(from, caption, "Legenda", hint = "Digite # ou @ para ver sugestões") { caption = it.take(captionLimit(from)) }
                TagsField(from, tags) { tags = ArrayList(it.take(30)) }
            }
            Panel("Redes") {
                PLATFORMS.forEach { p -> NetworkPart(p, drafts.getValue(p), o.accounts.filter { it.platform == p }, taken[p], title, caption, words(p)) { drafts = drafts + (p to it) } }
            }
            Panel("Quando") {
                Segments(listOf(false to "Agora", true to "Agendar"), later) { later = it }
                AnimatedVisibility(later) {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        var month by remember { mutableStateOf(YearMonth.from(day)) }
                        MonthHeader(month, earliest = YearMonth.now()) { month = it }
                        MonthGrid(month, day, remember(o.posts) { o.posts.orEmpty().byDay(ZoneId.systemDefault()).mapValues { (_, l) -> l.map { it.color } } }, earliest = LocalDate.now()) { day = it }
                        TimeWheels(time) { time = it }
                    }
                }
                val where = if (chosen.size == 1) platformName(chosen[0]) else count(chosen.size, "rede")
                GlassButton(missing ?: if (at != null) "Agendar para ${at.dayAndTime()}" else "Postar em $where", Modifier.fillMaxWidth(), Look.Solid, if (later) Icons.Clock else Icons.Send, missing == null, busy) {
                    if (at != null) send()
                    else sheets.confirm("Postar em ${chosen.joinToString(", ", transform = ::platformName)}?", "O clipe vai ao ar agora. Cada vídeo sai uma vez por rede.", "Postar") { send() }
                }
            }
        }
        PostShelves(o.posts.orEmpty())
    }
}

@Composable
private fun NetworkPart(p: String, d: NetworkDraft, accounts: List<Account>, already: Post?, title: String, caption: String, words: Draft, onChange: (NetworkDraft) -> Unit) = Lit(channelAccent(p)) {
    val nav = LocalNav.current
    val links = LocalUriHandler.current
    val account = accounts.find { it.id == d.accountId } ?: accounts.firstOrNull()
    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
        when {
            already != null -> Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Column(Modifier.weight(1f), Arrangement.spacedBy(3.dp)) {
                    Text(platformName(p), style = Type.Subhead)
                    Status(already.label + if (already.kind == PostKind.Scheduled) already.instant?.let { ", ${it.dayAndTime()}" }.orEmpty() else "", already.color)
                }
                already.url?.takeIf { it.startsWith("https://") }?.let { url -> GlassButton("Abrir") { runCatching { links.openUri(url) } } }
            }
            account == null -> Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) { Text(platformName(p), style = Type.Subhead); Say("Sem conta conectada", Ink.Tertiary) }
                GlassButton("Conectar") { nav.navigate("settings/social") }
            }
            else -> Toggle(platformName(p), d.on, account.label) { onChange(d.copy(on = it)) }
        }
        if (already == null && account != null) AnimatedVisibility(d.on) {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (accounts.size > 1) Pick("Conta", account.id, accounts.map { it.id to it.label }) { onChange(d.copy(accountId = it, privacy = if (p == "tiktok") null else d.privacy)) }
                if (p == "youtube") {
                    Segments(YouTubePrivacy, d.privacy ?: "public") { onChange(d.copy(privacy = it)) }
                    Pick("Categoria", d.categoryId, YouTubeCategories) { onChange(d.copy(categoryId = it)) }
                }
                if (p == "tiktok") TikTokPrivacy(account, d.privacy) { onChange(d.copy(privacy = it)) }
                Toggle("Texto só desta rede", d.own) { onChange(d.copy(own = it)) }
                if (d.own) {
                    if (p == "youtube") Field(d.title, "Título só do YouTube", hint = title, keyboard = Sentences) { onChange(d.copy(title = it.take(100))) }
                    CaptionField(p, d.caption, "Legenda só do ${platformName(p)}", lines = 3, hint = caption.take(80)) { onChange(d.copy(caption = it.take(captionLimit(p)))) }
                }
                // An empty YouTube title already has its own message on the button.
                Faults(faults(p, words).filterNot { p == "youtube" && words.title.isBlank() && it.stops })
            }
        }
    }
}

/** Every post, by what became of it. */
@Composable
internal fun PostShelves(posts: List<Post>) {
    if (posts.isEmpty()) return
    var shelf by rememberSaveable { mutableStateOf("queue") }
    var all by rememberSaveable { mutableStateOf(false) }
    val on = mapOf(
        "queue" to posts.filter { it.kind == PostKind.Scheduled || it.kind == PostKind.Working }.sortedBy { it.instant },
        "out" to posts.filter { it.kind == PostKind.Live || it.kind == PostKind.Draft }, "failed" to posts.filter { it.kind == PostKind.Failed || it.kind == PostKind.Cancelled },
    )
    Panel("Seus posts") {
        Segments(listOf("queue" to "Na fila ${on["queue"]!!.size}", "out" to "No ar ${on["out"]!!.size}", "failed" to "Não saíram ${on["failed"]!!.size}"), shelf) { shelf = it; all = false }
        val list = on.getValue(shelf)
        if (list.isEmpty()) Say("Nada aqui.")
        Column { list.take(if (all) list.size else 12).forEach { PostRow(it) } }
        if (!all && list.size > 12) GlassButton("Mostrar os ${list.size}", Modifier.fillMaxWidth()) { all = true }
    }
}
