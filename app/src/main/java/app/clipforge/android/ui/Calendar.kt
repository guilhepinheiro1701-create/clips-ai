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
fun CalendarScreen(o: Overview) {
    val app = LocalApp.current
    var day by remember { mutableStateOf(LocalDate.now()) }
    var month by remember { mutableStateOf(YearMonth.now()) }
    val days = remember(o.posts) { o.posts.orEmpty().byDay(ZoneId.systemDefault()) }
    Column(
        Modifier.fillMaxSize().fadeTop(statusBarHeight()).verticalScroll(rememberScrollState()).padding(screenPadding()), Arrangement.spacedBy(12.dp),
    ) {
        LargeTitle("Calendar") {
            if (day != LocalDate.now() || month != YearMonth.now()) Text(
                "Today",
                Modifier.pressable { day = LocalDate.now(); month = YearMonth.now() }.glass(Shapes.Pill).padding(horizontal = 18.dp, vertical = 13.dp), style = Type.Subhead,
            )
        }
        if (o.posts == null) { Loading(o.problem) { app.act { app.refresh() } }; return@Column }
        Column(Modifier.glass().padding(12.dp)) {
            MonthHeader(month) { month = it; day = if (it == YearMonth.now()) LocalDate.now() else it.atDay(1) }
            val marks = remember(days) { days.mapValues { (_, posts) -> posts.map { it.color } } }
            MonthGrid(month, day, marks) { day = it }
        }
        AnimatedContent(day, transitionSpec = { fadeIn() togetherWith fadeOut() }, label = "day") { shown ->
            val posts = days[shown].orEmpty()
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                SectionTitle(when (shown) { LocalDate.now() -> "Today"; LocalDate.now().plusDays(1) -> "Tomorrow"; else -> shown.format(english("EEEE, d MMMM")) })
                if (posts.isEmpty()) Text("No posts on this day.", Modifier.padding(horizontal = 20.dp), color = Ink.Tertiary)
                else Column(Modifier.fillMaxWidth().glass().padding(vertical = 8.dp, horizontal = 18.dp)) { posts.forEach { PostRow(it) } }
            }
        }
    }
}

fun SheetHost.showPost(post: Post) = show("${platformName(post.platform)} post") { PostSheet(post) }

@Composable
fun PostRow(post: Post, showTitle: Boolean = true) {
    val sheets = LocalSheets.current
    Row(
        Modifier.fillMaxWidth().pressable(label = "Open post") { sheets.showPost(post) }.heightIn(min = 52.dp).padding(vertical = 10.dp),
        Arrangement.spacedBy(16.dp), Alignment.CenterVertically,
    ) {
        if (showTitle) post.instant?.let { Text(it.time(), Modifier.widthIn(min = 44.dp), style = Type.Subhead, color = Ink.Secondary) }
        Column(Modifier.weight(1f), Arrangement.spacedBy(3.dp)) {
            if (showTitle) Text(post.displayTitle, style = Type.Headline, maxLines = 1, overflow = TextOverflow.Ellipsis)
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
        GlassButton("Open on ${platformName(post.platform)}", Modifier.fillMaxWidth(), Look.Solid, Icons.External) { runCatching { links.openUri(url) } }
    }
    if (post.kind == PostKind.Failed) GlassButton("Try again", Modifier.fillMaxWidth(), Look.Solid, Icons.Retry) {
        sheets.confirm("Post it now?", "Trying again posts to ${platformName(post.platform)} right away, not at the old time.", "Post now") {
            app.act("Posting again") { api.changePost(post.id, "retry") }
        }
    }
    post.clipId?.let { clip -> GlassButton("See the clip", Modifier.fillMaxWidth(), icon = Icons.Film) { sheets.hide(); sheets.goTo("clip/$clip") } }
    if (post.kind == PostKind.Scheduled) GlassButton("Cancel this post", Modifier.fillMaxWidth(), Look.Danger, Icons.Trash) {
        sheets.confirm("Cancel this post?", "It won't go out on ${platformName(post.platform)}. You can schedule the clip again later.", "Cancel post", Look.Danger) {
            app.act("Post cancelled") { api.changePost(post.id, "cancel") }
        }
    }
}
