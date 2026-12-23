/** Projects, one project with its processing and clips, and one clip. */
package app.clipforge.android.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.LazyGridItemScope
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.background
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import java.time.Instant
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.clipforge.android.Overview
import app.clipforge.android.data.*

/** A job ClipForge is still working on, or has in line. */
private fun isRunning(status: String?) = status in setOf("PENDING", "RUNNING")

private val Project.standing
    get() = when {
        isRunning(job?.status) || status == "PROCESSING" -> "${stageName(job?.stage.orEmpty())} ${(job?.progress ?: 0.0).toInt()}%" to Ink.Cyan
        status == "FAILED" -> "Falhou" to Ink.Bad
        clipCount > 0 -> count(clipCount, "clipe") to Ink.Good
        else -> stageName(status) to Ink.Tertiary
    }

@Composable
fun ProjectsScreen(o: Overview) {
    val app = LocalApp.current
    var search by rememberSaveable { mutableStateOf("") }
    val shown = o.projects.orEmpty().filter { it.name.contains(search.trim(), ignoreCase = true) }
    LazyVerticalGrid(
        GridCells.Fixed(if (isWide()) 2 else 1), Modifier.fillMaxSize().fadeTop(statusBarHeight()), contentPadding = screenPadding(32.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp), horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        fun item(key: String, content: @Composable LazyGridItemScope.() -> Unit) = item(key, { GridItemSpan(maxLineSpan) }, content = content)
        item("title") {
            val nav = LocalNav.current
            PageTitle("Projetos", { RoundButton(Icons.Plus, "Novo projeto") { nav.navigate("new") } }) { nav.back() }
        }
        if (o.projects == null) { item("load") { Loading(o.problem) { app.act { app.refresh() } } }; return@LazyVerticalGrid }
        if (Transfers.list.isNotEmpty()) item("transfers") { TransfersPanel(Modifier.padding(bottom = 8.dp)) }
        if (o.projects.size > 6) item("search") { Field(search, "Buscar", hint = "Nome do projeto", keyboard = KeyboardOptions(imeAction = ImeAction.Search)) { search = it } }
        if (shown.isEmpty()) item("none") {
            if (o.projects.isEmpty()) Empty(Icons.Projects, "Nenhum projeto ainda", "Toque em + e mande um link ou um vídeo do celular.")
            else Empty(Icons.Search, "Nada encontrado", "Nenhum projeto se chama “${search.trim()}”.")
        }
        shown.groupBy { age(it.createdAt.toInstant()) }.forEach { (age, projects) ->
            item("age-$age") { SectionTitle(age, Modifier.animateItem().padding(bottom = 4.dp)) }
            items(projects, { it.id }) { ProjectRow(it, Modifier.animateItem()) }
        }
    }
}

private fun age(at: Instant?): String {
    val days = at?.let { ChronoUnit.DAYS.between(it.local().toLocalDate(), LocalDate.now()) } ?: return "Antes"
    return when { days <= 0 -> "Hoje"; days == 1L -> "Ontem"; days <= 7 -> "Últimos 7 dias"; days <= 30 -> "Últimos 30 dias"; else -> "Antes" }
}

/** A row like a conversation's: what, how it stands, how long. One being processed is lit. */
@Composable
private fun ProjectRow(project: Project, modifier: Modifier) {
    val nav = LocalNav.current
    val busy = isRunning(project.job?.status)
    Row(
        modifier.fillMaxWidth().pressable(sink = 0.98f, label = "Abrir projeto") { nav.navigate("project/${project.id}") }
            .clip(Shapes.Pane).background(if (busy) LocalAccent.current.soft else Color.Transparent).padding(10.dp),
        Arrangement.spacedBy(14.dp), Alignment.CenterVertically,
    ) {
        Poster(project.video?.posterKey, Modifier.size(60.dp), Shapes.Small)
        Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) {
            Text(project.name, style = Type.Headline, maxLines = 2, overflow = TextOverflow.Ellipsis)
            val (word, color) = project.standing
            Status(word, color)
        }
        project.video?.durationSec?.takeIf { it > 0 }?.let { Text(clock(it), Modifier.padding(end = 6.dp), style = Type.Footnote, color = Ink.Tertiary) }
    }
}

@Composable
fun ProjectScreen(id: String) = Lit(Accent.of(id)) {
    val app = LocalApp.current
    val api = LocalApi.current
    val nav = LocalNav.current
    val sheets = LocalSheets.current
    var detail by remember { mutableStateOf<ProjectDetail?>(null) }
    var job by remember { mutableStateOf<Job?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    suspend fun load() {
        app.attempt({ problem = it }) {
            val loaded = api.project(id)
            job = if (loaded.project.job != null) api.projectJob(id) else null
            detail = loaded
            problem = null
        }
    }
    WhileVisible(id, if (isRunning(job?.status)) 3_000 else 15_000) { load() }

    val now = detail
    LazyVerticalGrid(
        GridCells.Adaptive(if (isWide()) 124.dp else 156.dp), Modifier.fillMaxSize().fadeTop(statusBarHeight()), contentPadding = screenPadding(24.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        fun wide(key: String, content: @Composable () -> Unit) = item(key, { GridItemSpan(maxLineSpan) }) { content() }
        wide("back") {
            Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
                RoundButton(Icons.Back, "Voltar") { nav.back() }
                if (now != null) RoundButton(Icons.More, "Mais ações") {
                    sheets.projectMenu(app, api, now.project, job, { nav.navigate(it) }, { nav.back() }) { app.act { load() } }
                }
            }
        }
        if (now == null) { wide("load") { Loading(problem) { app.act { load() } } }; return@LazyVerticalGrid }
        wide("head") {
            Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                if (!isWide()) Poster(now.project.video?.posterKey, Modifier.width(212.dp).aspectRatio(16f / 10f), Shapes.Pane)
                Spacer(Modifier.height(10.dp))
                val (word, color) = now.project.copy(clipCount = now.clips.size).standing
                Heading(now.project.name, now.project.video?.durationSec?.takeIf { it > 0 }?.let { clock(it) + " de vídeo" }.orEmpty()) { Tag(word, color) }
            }
        }
        val failure = job?.errorMessage ?: now.project.errorMessage
        if (now.project.status == "FAILED" && failure != null) wide("failed") { Panel("O que deu errado") { Text(failure, style = Type.Subhead) } }
        job?.takeIf { isRunning(it.status) }?.let { wide("job") { JobPanel(it) } }
        if (now.clips.isNotEmpty()) wide("clips") { SectionTitle("Clipes") }
        else if (!isRunning(job?.status)) wide("none") { Empty(Icons.Film, "Nenhum clipe aqui", "Os clipes que o ClipForge achar neste vídeo aparecem aqui.") }
        items(now.clips, { it.id }) { ClipCard(it, Modifier.animateItem()) }
    }
}

@Composable
internal fun ClipCard(clip: Clip, modifier: Modifier = Modifier) {
    val nav = LocalNav.current
    Column(modifier.pressable(label = "Abrir clipe") { nav.navigate("clip/${clip.id}") }, Arrangement.spacedBy(8.dp)) {
        Poster(clip.thumbnailKey, Modifier.fillMaxWidth().aspectRatio(9f / 16f).shared("clip-${clip.id}"))
        Column(Modifier.padding(horizontal = 4.dp), Arrangement.spacedBy(4.dp)) {
            Text(clip.title, style = Type.Subhead, maxLines = 2, overflow = TextOverflow.Ellipsis)
            val (word, color) = clip.standing
            Status(word, color)
        }
    }
}

@Composable
private fun JobPanel(job: Job) {
    Panel("Processando") {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(20.dp), Alignment.CenterVertically) {
            Ring(job.progress.asFraction(), 92.dp, 8.dp) { Text("${job.progress.toInt()}%", style = Type.Headline) }
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(job.steps.find { it.status == "RUNNING" }?.label ?: "Na fila", style = Type.Headline)
                if (job.elapsedSec > 0) Text("Rodando há ${clock(job.elapsedSec.toDouble())}", style = Type.Subhead, color = Ink.Secondary)
            }
        }
        job.steps.filter { it.status != "SKIPPED" }.forEach { step ->
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Box(Modifier.size(20.dp), Alignment.Center) {
                    when (step.status) {
                        "COMPLETED" -> Icon(Icons.Check, "Pronto", Modifier.size(17.dp), Ink.Good)
                        "RUNNING" -> Spinner(17.dp)
                        "FAILED" -> Icon(Icons.Alert, "Falhou", Modifier.size(17.dp), Ink.Bad)
                        else -> Box(Modifier.size(7.dp).glass(Shapes.Pill))
                    }
                }
                Text(step.label.ifBlank { stageName(step.key) }, Modifier.weight(1f), style = Type.Subhead, color = if (step.status == "PENDING") Ink.Tertiary else Ink.Primary)
                if (step.status == "RUNNING" && step.progress > 0) Text("${step.progress.toInt()}%", style = Type.Caption, color = Ink.Secondary)
            }
        }
    }
}

private val Clip.standing
    get() = when {
        isRunning(render?.status) -> "Renderizando ${render!!.progress.toInt()}%" to Ink.Cyan
        stale -> "Mudou depois do render" to Ink.Warn
        render?.file != null -> "Renderizado" to Ink.Good
        render?.status == "FAILED" || status == "FAILED" -> "Falha ao renderizar" to Ink.Bad
        else -> "Não renderizado" to Ink.Tertiary
    }

@Composable
fun ClipScreen(id: String, o: Overview) {
    val app = LocalApp.current
    val api = LocalApi.current
    val sheets = LocalSheets.current
    var loaded by remember { mutableStateOf<Clip?>(null) }
    var posts by remember { mutableStateOf<List<Post>>(emptyList()) }
    var problem by remember { mutableStateOf<String?>(null) }
    suspend fun load() { app.attempt({ problem = it }) { posts = api.postsOf(id); loaded = api.clip(id); problem = null } }
    WhileVisible(id, if (isRunning(loaded?.render?.status)) 3_000 else 10_000) { load() }

    val clip = loaded ?: o.recent?.find { it.id == id }
    if (clip == null) { DetailFrame(LocalLight.current.value, null) { Loading(problem) { app.act { load() } } }; return }
    val file = clip.render?.file
    val player = rememberClipPlayer(
        remember(file, clip.start, clip.end) { if (file != null) Footage(api.fileUrl(file)) else Footage(api.sourceUrl(clip.projectId), clip.start, clip.end) },
    )
    DetailFrame(Accent.of(clip.projectId), if (file == null || loaded == null) null else ({
        GlassButton("Postar este clipe", Modifier.weight(1f), Look.Solid, Icons.Clock) {
            player?.exo?.pause()
            sheets.show("Postar este clipe") {
                val text = PlatformText(clip.title, clip.description, clip.hashtags)
                Schedule(PostPlan(
                    PLATFORMS.associateWith { if (it == "youtube") text.copy(privacy = "public") else text }, posts.filter { it.isLive }.map { it.platform }.toSet(), editable = true,
                ) { platforms, texts, at ->
                    api.createPosts(PostsBody(clip.id, platforms.map { p ->
                        val t = texts.getValue(p)
                        PostTarget(o.accounts.first { it.platform == p }.id, t.title, t.caption, t.hashtags, t.privacy)
                    }, at))
                    posts = api.postsOf(clip.id)
                })
            }
        }
    }), corner = {
        RoundButton(Icons.Star, if (clip.favorite) "Tirar dos favoritos" else "Favoritar", tint = if (clip.favorite) Ink.Warn else Ink.Primary, floating = true) {
            app.act(if (clip.favorite) "Tirado dos favoritos" else "Adicionado aos favoritos") { loaded = clip.copy(favorite = api.setFavorite(clip.id, !clip.favorite).favorite) }
        }
    }, media = { PlayerPane(player, clip.thumbnailKey, it.shared("clip-${clip.id}", Shapes.Pane)) }) {
        if (file == null) Text("Tocando o vídeo original. Este clipe ainda não foi renderizado.", style = Type.Footnote, color = Ink.Secondary)
        val (word, color) = clip.standing
        Heading(clip.title.ifBlank { "Clipe sem título" }, listOf(clip.projectName, clock(clip.durationSec)).filter { it.isNotBlank() }.joinToString(" · ")) { Tag(word, color) }
        if (loaded != null) ClipToolsPanel(clip, { loaded = it }) { player?.exo?.pause() }
        PostsPanel(posts)
        if (clip.score != null || clip.reason.isNotBlank()) Panel("Por que este momento") {
            clip.score?.let { score ->
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(18.dp), Alignment.CenterVertically) {
                    Ring(score.total.asFraction(), 64.dp) { Text("${score.total.toInt()}", style = Type.Headline) }
                    Text(clip.hook.ifBlank { "Nota do ClipForge, de 0 a 100" }, Modifier.weight(1f), style = Type.Subhead)
                }
            }
            if (clip.reason.isNotBlank()) LongText(clip.reason)
        }
        if (clip.description.isNotBlank() || clip.hashtags.isNotEmpty()) Panel("Texto") {
            if (clip.description.isNotBlank()) LongText(clip.description)
            if (clip.hashtags.isNotEmpty()) Text(clip.hashtags.joinToString(" ") { "#${it.trimStart('#')}" }, style = Type.Subhead, color = Ink.Secondary)
        }
    }
}
