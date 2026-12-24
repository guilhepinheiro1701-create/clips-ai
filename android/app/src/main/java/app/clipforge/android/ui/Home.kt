/** Home: the one thing to do now, then a bento of everything else and what is coming. */
package app.clipforge.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.edit
import app.clipforge.android.Overview
import app.clipforge.android.data.*
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlin.math.abs

private val Gap = 10.dp

@Composable
fun Home(o: Overview) {
    val app = LocalApp.current
    val nav = LocalNav.current
    val sheets = LocalSheets.current
    Column(
        Modifier.fillMaxSize().fadeTop(statusBarHeight()).verticalScroll(rememberScrollState()).padding(screenPadding()),
        Arrangement.spacedBy(Gap), Alignment.CenterHorizontally,
    ) {
        Row(Modifier.fillMaxWidth().padding(start = 2.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
            Pip(38.dp)
            // A narrow phone keeps the mark and gives the room to Lumi.
            if (androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp >= 380) Text("ClipForge", Modifier.weight(1f).semantics { heading() }, style = Type.Headline, maxLines = 1, softWrap = false) else Spacer(Modifier.weight(1f))
            LumiPill()
            Box {
                Box(Modifier.swing(o.unread)) { RoundButton(Icons.Bell, if (o.unread > 0) "Avisos, ${o.unread} novos" else "Avisos") { nav.navigate("alerts") } }
                if (o.unread > 0) Box(Modifier.align(Alignment.TopEnd).padding(11.dp).size(9.dp).clip(Shapes.Pill).background(Accent(28f).color))
            }
            RoundButton(Icons.Settings, "Ajustes") { sheets.show("Ajustes") { Settings() } }
        }
        if (o.dashboard == null) {
            if (o.problem == null) Skeleton() else Loading(o.problem) { app.act { app.refresh() } }
            return@Column
        }
        o.problem?.let { Status("Mostrando o que havia antes. $it", Ink.Warn, Modifier.fillMaxWidth().padding(horizontal = 6.dp), lines = 4) }

        val posts = o.posts.orEmpty()
        Board(gap = Gap) {
        Column(Modifier.padding(bottom = 14.dp), horizontalAlignment = Alignment.CenterHorizontally) { Hero(o.review.orEmpty(), posts) }
        Group(gap = Gap) { Bento(o, posts) }
        NotifyNudge()
        TransfersPanel()

        o.dashboard.activeJobs.firstOrNull()?.let { Group(gap = Gap) {
            val others = o.dashboard.activeJobs.size - 1
            SectionTitle(if (others > 0) "Processando, e mais $others na fila" else "Processando", Modifier.fillMaxWidth())
            JobTile(it)
        } }
        Group(gap = Gap) {
            SectionTitle("Próximos 7 dias", Modifier.fillMaxWidth())
            Week(posts)
        }

        if (!o.recent.isNullOrEmpty()) Group(Modifier.full(), Gap) {
            SectionTitle("Renderizados agora", Modifier.fillMaxWidth())
            LazyRow(Modifier.bleed(), contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(Gap)) {
                items(o.recent, { it.id }) { clip ->
                    Column(Modifier.width(132.dp).pressable(label = clip.title) { nav.navigate("clip/${clip.id}") }, Arrangement.spacedBy(8.dp)) {
                        Poster(clip.thumbnailKey, Modifier.fillMaxWidth().aspectRatio(9f / 16f).shared("clip-${clip.id}"))
                        Text(clip.title, Modifier.padding(horizontal = 4.dp), style = Type.Footnote, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
        }
    }
}

/** Offered once: notifications start off, because Android asks for them. */
@Composable
private fun NotifyNudge() {
    val nav = LocalNav.current
    val context = LocalContext.current
    val hints = remember { context.getSharedPreferences("hints", 0) }
    var gone by remember { mutableStateOf(hints.getBoolean("notify", false) || Notifier.prefs(context).on) }
    if (gone) return
    fun done() { gone = true; hints.edit { putBoolean("notify", true) } }
    Row(
        Modifier.fillMaxWidth().pressable(label = "Ativar notificações", sink = 0.98f) { done(); nav.navigate("notify-settings") }.glass().padding(16.dp),
        Arrangement.spacedBy(14.dp), Alignment.CenterVertically,
    ) {
        Gem(Icons.Bell, 44.dp, Accent(28f))
        Column(Modifier.weight(1f)) {
            Text("Receber notificações aqui", style = Type.Headline)
            Text("Posts, revisões e metas, direto do seu servidor.", style = Type.Footnote, color = Ink.Secondary)
        }
        RoundButton(Icons.Close, "Dispensar", size = 40.dp) { done() }
    }
}

/** The one thing to do now: watch what Claude finished. */
@Composable
private fun Hero(items: List<ReviewItem>, posts: List<Post>) {
    val app = LocalApp.current
    val nav = LocalNav.current
    val sheets = LocalSheets.current
    val accent = LocalAccent.current
    val waiting = items.filter { it.needsOwner }
    val next = posts.filter { it.kind == PostKind.Scheduled }.minByOrNull { it.instant ?: Instant.MAX }
    // On its side the button has to stay above the fold.
    val wide = isWide()
    Box(Modifier.padding(top = if (wide) 0.dp else 10.dp).size(240.dp, if (wide) 120.dp else 196.dp).drawBehind { glow(accent.deep, 0.40f, center, size.width * 0.78f) }, Alignment.Center) {
        if (waiting.isEmpty()) Pip(if (wide) 104.dp else 150.dp) else Fan(waiting.take(3).map { it.clip.thumbnailKey }, if (wide) 0.62f else 1f)
    }
    Text(
        if (waiting.isEmpty()) "Tudo em dia" else "${count(waiting.size, "clipe")} para revisar",
        Modifier.padding(top = 6.dp).semantics { heading() }, style = if (wide) Type.Title else Type.Large, textAlign = TextAlign.Center,
    )
    Text(
        if (waiting.isEmpty()) "As novas edições do Claude chegam aqui" else waiting.first().clip.title.ifBlank { "Clipe sem título" },
        Modifier.padding(horizontal = 24.dp), color = Ink.Secondary, textAlign = TextAlign.Center, maxLines = if (wide) 1 else 2, overflow = TextOverflow.Ellipsis,
    )
    next?.instant?.let { Tag("Próximo post ${until(it)}", accent.color, Modifier.padding(top = 2.dp)) { sheets.showPost(next) } }
    Row(Modifier.fillMaxWidth().padding(top = 12.dp), Arrangement.spacedBy(Gap)) {
        if (waiting.isEmpty()) GlassButton("Ver projetos", Modifier.weight(1f), Look.Solid, Icons.Projects) { nav.navigate("projects") }
        else GlassButton("Começar a revisar", Modifier.weight(1f), Look.Solid, Icons.Play) { app.reviewFilter = "pending"; nav.navigate("review/${waiting.first().id}") }
        RoundButton(Icons.Plus, "Novo projeto", tint = accent.light, size = 56.dp) { nav.navigate("new") }
    }
}

/** The next few posters, held like cards: the first in front, the others behind it on either side. */
@Composable
private fun Fan(posters: List<String?>, size: Float = 1f) {
    // Dealt from one pile when the page opens.
    val open = remember { androidx.compose.animation.core.Animatable(0f) }
    LaunchedEffect(Unit) { open.animateTo(1f, androidx.compose.animation.core.spring(0.62f, 130f)) }
    Box(Modifier.fillMaxSize().graphicsLayer { scaleX = size; scaleY = size }, Alignment.Center) {
        posters.forEachIndexed { i, key ->
            val turn = when (i) { 0 -> 0f; 1 -> -1f; else -> 1f }
            val back = abs(turn)
            Poster(
                key,
                Modifier.zIndex(-back).requiredSize(104.dp, 184.dp).graphicsLayer {
                    translationX = turn * 58.dp.toPx() * open.value; translationY = back * 8.dp.toPx(); rotationZ = turn * 9f * open.value
                    scaleX = 1f - back * 0.14f; scaleY = scaleX
                    shadowElevation = 22.dp.toPx(); shape = Shapes.Inner; clip = true
                },
                Shapes.Inner,
            )
        }
    }
}

private fun until(at: Instant): String {
    val left = Duration.between(Instant.now(), at)
    return when {
        left.isNegative || left.toMinutes() < 1 -> "a qualquer momento"
        left.toHours() < 1 -> "em ${left.toMinutes()} min"
        left.toHours() < 24 -> "em ${left.toHours()} h ${left.toMinutesPart()} min"
        else -> "em ${count(left.toDays().toInt(), "dia")}"
    }
}

/** Six counts, each a way to what it counts. Drafts and failures take their own colour when there are any. */
@Composable
private fun Bento(o: Overview, posts: List<Post>) {
    val app = LocalApp.current
    val nav = LocalNav.current
    val sheets = LocalSheets.current
    val since = Instant.now().minus(Duration.ofDays(7))
    val recent = posts.filter { (it.instant ?: Instant.MIN) > since }
    val failed = recent.filter { it.kind == PostKind.Failed }
    val drafts = recent.filter { it.kind == PostKind.Draft }
    val fixing = o.review.orEmpty().count { it.status == "fix_requested" }
    val approved = o.review.orEmpty().count { it.status == "approved" && it.posts.values.none { post -> post?.isLive == true } }
    val scheduled = posts.count { it.kind == PostKind.Scheduled }
    val jobs = o.dashboard?.activeJobs?.size ?: 0
    fun queue(filter: String) { app.reviewFilter = filter; nav.openTab(Tab.Review) }

    Row(Modifier.height(IntrinsicSize.Max), Arrangement.spacedBy(Gap)) {
        Cell(Icons.Wand, "Ajustando", if (fixing == 0) "Nenhum" else "$fixing com o Claude") { queue("fix_requested") }
        Cell(Icons.Check, "Aprovados", if (approved == 0) "Nenhum" else "$approved esperando") { queue("approved") }
        Cell(Icons.Send, "Agendados", if (scheduled == 0) "Nenhum" else count(scheduled, "post")) { nav.openTab(Tab.Calendar) }
    }
    Row(Modifier.height(IntrinsicSize.Max), Arrangement.spacedBy(Gap)) {
        Cell(Icons.Inbox, "Falta publicar", if (drafts.isEmpty()) "Nenhum" else "${drafts.size} no TikTok", Accent(72f).takeIf { drafts.isNotEmpty() }) {
            if (drafts.isEmpty()) nav.openTab(Tab.Calendar) else sheets.show("Esperando no TikTok") {
                Text("Ainda não estão públicos. Publique pela caixa de entrada do TikTok.", Modifier.padding(horizontal = 4.dp), color = Ink.Secondary)
                drafts.forEach { PostRow(it) }
            }
        }
        Cell(Icons.Alert, "Falhas", if (failed.isEmpty()) "Nenhum" else "${failed.size} na semana", Accent(22f).takeIf { failed.isNotEmpty() }) {
            if (failed.isEmpty()) nav.openTab(Tab.Calendar) else sheets.show("Posts com falha") { failed.forEach { PostRow(it) } }
        }
        Cell(Icons.Film, "Projetos", if (jobs > 0) "$jobs processando" else "${o.dashboard?.stats?.projects ?: 0} no total") { nav.navigate("projects") }
    }
    Row(Modifier.height(IntrinsicSize.Max), Arrangement.spacedBy(Gap)) {
        Cell(Icons.Inbox, "Biblioteca", "Vídeos e sons") { nav.navigate("library") }
        Cell(Icons.Star, "Favoritos", "Com estrela") { nav.navigate("clips?favorites=true") }
        Cell(Icons.Tools, "Ferramentas", "Tudo do site") { nav.navigate("tools") }
    }
}

@Composable
internal fun RowScope.Cell(icon: ImageVector, name: String, detail: String, accent: Accent? = null, onClick: () -> Unit) {
    Column(
        Modifier.weight(1f).fillMaxHeight().pressable(sink = 0.95f, onClick = onClick).glass().padding(horizontal = 6.dp, vertical = 18.dp),
        Arrangement.spacedBy(1.dp), Alignment.CenterHorizontally,
    ) {
        Gem(icon, accent = accent ?: LocalAccent.current)
        Spacer(Modifier.height(10.dp))
        Text(name, style = Type.Subhead, textAlign = TextAlign.Center, maxLines = 2)
        Text(detail, style = Type.Footnote, color = Ink.Tertiary, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}

/** Seven days from today: how many posts are out or on their way. */
@Composable
private fun Week(posts: List<Post>) {
    val nav = LocalNav.current
    val accent = LocalAccent.current
    val byDay = remember(posts) { posts.filter { it.isLive }.byDay(ZoneId.systemDefault()) }
    val days = (0L..6L).map { LocalDate.now().plusDays(it) }
    val counts = days.map { byDay[it].orEmpty().size }
    val most = counts.max().coerceAtLeast(1)
    Column(
        Modifier.fillMaxWidth().pressable(sink = 0.98f, label = "Abrir agenda") { nav.openTab(Tab.Calendar) }.glass().padding(20.dp),
        Arrangement.spacedBy(18.dp),
    ) {
        Row(Modifier.padding(start = 4.dp), Arrangement.spacedBy(7.dp)) {
            Text("${counts.sum()}", Modifier.alignByBaseline(), style = Type.Title)
            Text(if (counts.sum() == 1) "post" else "posts", Modifier.alignByBaseline(), color = Ink.Secondary)
        }
        Row(Modifier.fillMaxWidth().clearAndSetSemantics {}, verticalAlignment = Alignment.Bottom) {
            days.zip(counts).forEachIndexed { i, (day, n) ->
                Column(Modifier.weight(1f), Arrangement.spacedBy(9.dp), Alignment.CenterHorizontally) {
                    Box(
                        Modifier.size(28.dp, if (n == 0) 4.dp else (14.dp + 54.dp * (n / most.toFloat())) * grown(i)).clip(RoundedCornerShape(if (n == 0) 2.dp else 8.dp))
                            .background(if (n == 0) Color.White.copy(alpha = 0.12f) else accent.color),
                    )
                    Text(day.format(ptBr("EEEEE")), style = Type.Caption, color = if (i == 0) Ink.Primary else Ink.Tertiary)
                }
            }
        }
    }
}

@Composable
private fun JobTile(job: ActiveJob) {
    val nav = LocalNav.current
    CompositionLocalProvider(LocalAccent provides Accent.of(job.projectId)) {
        Row(
            Modifier.fillMaxWidth().pressable(sink = 0.98f) { nav.navigate("project/${job.projectId}") }.glass().padding(18.dp),
            Arrangement.spacedBy(16.dp), Alignment.CenterVertically,
        ) {
            Ring(job.progress.asFraction(), 60.dp, 5.dp) { Text("${(job.progress.asFraction() * 100).toInt()}%", style = Type.Footnote) }
            Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
                Text(job.project.name, style = Type.Headline, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(stageName(job.stage), style = Type.Subhead, color = Ink.Secondary, maxLines = 1)
            }
            Icon(Icons.Forward, null, Modifier.size(20.dp), Ink.Tertiary)
        }
    }
}

/** ClipForge reports progress and scores out of 100. */
fun Double.asFraction() = (this / 100).toFloat().coerceIn(0f, 1f)

fun stageName(stage: String) = when (stage.uppercase()) {
    "", "PENDING", "QUEUED" -> "Na fila"; "DOWNLOADING" -> "Baixando"; "TRANSCRIBING" -> "Transcrevendo"; "ANALYZING" -> "Analisando"
    "RENDERING" -> "Renderizando"; "COMPLETED" -> "Concluído"; "FAILED" -> "Falhou"; "CANCELLED" -> "Cancelado"
    else -> stage.lowercase().replace('_', ' ').replaceFirstChar { it.uppercase() }
}

@Composable
private fun ColumnScope.Settings() {
    val app = LocalApp.current
    val api = LocalApi.current
    val sheets = LocalSheets.current
    val accounts = app.overview.collectAsState().value.accounts
    Column(Modifier.fillMaxWidth().well().padding(18.dp), Arrangement.spacedBy(4.dp)) {
        Text("Servidor", style = Type.Footnote, color = Ink.Secondary)
        Text("${api.base.host}:${api.base.port}", style = Type.Headline)
        if (!api.base.isHttps) Text("Sem criptografia, como o umbrelOS serve apps em casa. Use em redes de confiança.", style = Type.Footnote, color = Ink.Tertiary)
    }
    Column(Modifier.fillMaxWidth().well().padding(18.dp), Arrangement.spacedBy(12.dp)) {
        Text("Contas para postar", style = Type.Footnote, color = Ink.Secondary)
        PLATFORMS.forEach { p ->
            val account = accounts.find { it.platform == p }
            Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
                Text(platformName(p), style = Type.Subhead)
                Status(
                    when { account == null -> "Não conectada"; account.lastError != null -> "Conectar de novo"; else -> account.label },
                    when { account == null -> Ink.Tertiary; account.lastError != null -> Ink.Bad; else -> Ink.Good },
                    Modifier.widthIn(max = 200.dp),
                )
            }
        }
        GlassButton("Conectar ou trocar contas", Modifier.fillMaxWidth(), icon = Icons.Send) { sheets.hide(); sheets.goTo("settings/social") }
    }
    Column(Modifier.fillMaxWidth().well().padding(horizontal = 18.dp, vertical = 8.dp)) {
        ActionRow(Icons.Bell, "Notificações", if (Notifier.prefs(LocalContext.current).on) "Ligadas. Como juntar, silêncio, redes" else "Desligadas") { sheets.hide(); sheets.goTo("notify-settings") }
        ActionRow(Icons.Settings, "Ajustes do ClipForge", "Conta, redes, IA, Claude, push, cookies, servidor") { sheets.hide(); sheets.goTo("settings") }
        ActionRow(Icons.Tools, "Todas as ferramentas", "Legendas, Brand Kit, aprendizado, postar") { sheets.hide(); sheets.goTo("tools") }
    }
    QuickNotesCard()
    UpdatesCard()
    GlassButton("Trocar servidor", Modifier.fillMaxWidth(), icon = Icons.Server) { sheets.hide(); app.changeServer() }
    GlassButton("Sair", Modifier.fillMaxWidth(), Look.Danger, Icons.SignOut) { sheets.hide(); app.signOut() }
}
