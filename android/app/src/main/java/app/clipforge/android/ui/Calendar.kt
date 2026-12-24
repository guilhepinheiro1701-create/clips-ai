/** The posting calendar, and one post: what happened to it and what can still be done. */
package app.clipforge.android.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.clipforge.android.Overview
import app.clipforge.android.data.*
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId

@Composable
fun CalendarScreen(o: Overview, start: String = "calendar") {
    val app = LocalApp.current
    val nav = LocalNav.current
    var day by remember { mutableStateOf(LocalDate.now()) }
    var month by remember { mutableStateOf(YearMonth.now()) }
    val api = LocalApi.current
    var part by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(start) }
    var plan by remember { mutableStateOf(PlanMemory.last) }
    var planProblem by remember { mutableStateOf<String?>(null) }
    suspend fun loadPlan() { app.attempt({ planProblem = it }) { plan = api.plan().also { PlanMemory.last = it }; planProblem = null } }
    LaunchedEffect(o.posts) { loadPlan() }
    val days = remember(o.posts) { o.posts.orEmpty().byDay(ZoneId.systemDefault()) }
    Column(
        Modifier.fillMaxSize().fadeTop(statusBarHeight()).verticalScroll(rememberScrollState()).padding(screenPadding()), Arrangement.spacedBy(12.dp),
    ) {
        LargeTitle("Agenda") {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            RoundButton(Icons.Plus, "Postar um clipe") { nav.navigate("post") { launchSingleTop = true } }
            RoundButton(Icons.FastForward, "Modos de postagem") { nav.navigate("modes") { launchSingleTop = true } }
            if (part == "calendar" && (day != LocalDate.now() || month != YearMonth.now())) Text(
                "Hoje",
                Modifier.pressable { day = LocalDate.now(); month = YearMonth.now() }.glass(Shapes.Pill).padding(horizontal = 18.dp, vertical = 13.dp), style = Type.Subhead,
            )
            }
        }
        Segments(listOf("calendar" to "Calendário", "campaigns" to "Campanhas", "goals" to "Projeção"), part) { part = it }
        if (part != "calendar") {
            val p = plan
            if (p == null) Loading(planProblem) { app.act { loadPlan() } } else if (part == "campaigns") PlanCampaigns(p) else PlanGoals(p)
            return@Column
        }
        if (o.posts == null) { Loading(o.problem) { app.act { app.refresh() } }; return@Column }
        val theMonth = @Composable { Column(Modifier.glass().padding(if (isWide()) 8.dp else 12.dp)) {
            MonthHeader(month) { month = it; day = if (it == YearMonth.now()) LocalDate.now() else it.atDay(1) }
            val marks = remember(days) { days.mapValues { (_, posts) -> posts.map { it.color } } }
            MonthGrid(month, day, marks) { day = it }
        } }
        val theDay = @Composable { AnimatedContent(day, transitionSpec = { fadeIn() togetherWith fadeOut() }, label = "day") { shown ->
            val posts = days[shown].orEmpty()
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                SectionTitle(when (shown) { LocalDate.now() -> "Hoje"; LocalDate.now().plusDays(1) -> "Amanhã"; else -> shown.format(ptBr("EEEE, d 'de' MMMM")) })
                if (posts.isEmpty()) Text("Nenhum post neste dia.", Modifier.padding(horizontal = 20.dp), color = Ink.Tertiary)
                else Column(Modifier.fillMaxWidth().glass().padding(vertical = 8.dp, horizontal = 18.dp)) { posts.forEach { PostRow(it) } }
                plan?.let { PlanDayPanels(it, shown) }
            }
        } }
        // Side by side when there is width for both: the month stays in view while the days go by.
        if (isWide()) Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(14.dp)) {
            Box(Modifier.weight(1f)) { theMonth() }
            Box(Modifier.weight(1.1f).offset(y = (-14).dp)) { theDay() }
        } else { theMonth(); theDay() }
    }
}

fun SheetHost.showPost(post: Post) = show("Post no ${platformName(post.platform)}") { PostSheet(post) }

@Composable
fun PostRow(post: Post, showTitle: Boolean = true) {
    val sheets = LocalSheets.current
    Row(
        Modifier.fillMaxWidth().pressable(label = "Abrir post") { sheets.showPost(post) }.heightIn(min = 52.dp).padding(vertical = 10.dp),
        Arrangement.spacedBy(16.dp), Alignment.CenterVertically,
    ) {
        if (showTitle) post.instant?.let { Text(it.time(), Modifier.widthIn(min = 44.dp), style = Type.Subhead, color = Ink.Secondary) }
        Column(Modifier.weight(1f), Arrangement.spacedBy(3.dp)) {
            if (showTitle) Text(post.displayTitle, style = Type.Headline, maxLines = 2, overflow = TextOverflow.Ellipsis)
            else Text(platformName(post.platform), style = Type.Headline)
            Status(if (showTitle) "${platformName(post.platform)} · ${post.label}" else post.instant?.let { "${post.label} · ${it.dayAndTime()}" } ?: post.label, post.color)
        }
        Icon(Icons.Forward, null, Modifier.size(18.dp), Ink.Tertiary)
    }
}

@Composable
private fun ColumnScope.PostSheet(snapshot: Post) {
    val app = LocalApp.current
    val api = LocalApi.current
    val sheets = LocalSheets.current
    val links = LocalUriHandler.current
    // Posts move on while the sheet is open.
    val post = app.overview.collectAsState().value.posts?.find { it.id == snapshot.id } ?: snapshot
    Column(Modifier.fillMaxWidth().well().padding(18.dp), Arrangement.spacedBy(8.dp)) {
        Status(post.label, post.color)
        Text(post.displayTitle, style = Type.Headline)
        post.instant?.let { Text(it.dayAndTime(), style = Type.Subhead, color = Ink.Secondary) }
        post.accountName?.let { Text(it, style = Type.Footnote, color = Ink.Tertiary) }
        post.explanation?.let { Text(it, Modifier.padding(top = 4.dp), style = Type.Subhead, color = if (post.kind == PostKind.Failed) Ink.Bad else Ink.Secondary) }
    }
    if (post.caption.isNotBlank()) Column(Modifier.fillMaxWidth().well().padding(18.dp), Arrangement.spacedBy(8.dp)) { LongText(post.caption) }
    post.url?.takeIf { it.startsWith("https://") }?.let { url ->
        GlassButton("Abrir no ${platformName(post.platform)}", Modifier.fillMaxWidth(), Look.Solid, Icons.External) { runCatching { links.openUri(url) } }
    }
    // The site lets a cancelled post go back in the queue the same way.
    val again = post.kind == PostKind.Failed || post.kind == PostKind.Cancelled
    if (again) GlassButton(if (post.kind == PostKind.Failed) "Tentar de novo" else "Postar agora", Modifier.fillMaxWidth(), Look.Solid, Icons.Retry) {
        sheets.confirm("Postar agora?", "Ele sai no ${platformName(post.platform)} na hora, não no horário antigo.", "Postar agora") {
            app.act("Postando de novo") { api.changePost(post.id, "retry") }
        }
    }
    if (again) GlassButton("Agendar em outro horário", Modifier.fillMaxWidth(), icon = Icons.Clock) {
        sheets.pickTime("Quando postar?", "Agendar") { at -> app.act("Agendado de novo") { api.retryPost(post.id, at.toString()) } }
    }
    post.clipId?.let { clip -> GlassButton("Ver o clipe", Modifier.fillMaxWidth(), icon = Icons.Film) { sheets.hide(); sheets.goTo("clip/$clip") } }
    if (post.kind == PostKind.Scheduled) GlassButton("Cancelar este post", Modifier.fillMaxWidth(), Look.Danger, Icons.Trash) {
        sheets.confirm("Cancelar este post?", "Ele não sai no ${platformName(post.platform)}. Você pode agendar o clipe de novo depois.", "Cancelar post", Look.Danger) {
            app.act("Post cancelado") { api.changePost(post.id, "cancel") }
        }
    }
}
