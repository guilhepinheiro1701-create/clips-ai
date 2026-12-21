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
import app.clipforge.android.BuildConfig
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
            Text("ClipForge", Modifier.weight(1f).semantics { heading() }, style = Type.Title)
            RoundButton(Icons.Settings, "Settings") { sheets.show("Settings") { Settings() } }
        }
        if (o.dashboard == null) {
            Loading(o.problem) { app.act { app.refresh() } }
            return@Column
        }
        o.problem?.let { Status("Showing what was here last. $it", Ink.Warn, Modifier.fillMaxWidth().padding(horizontal = 6.dp), lines = 4) }

        val posts = o.posts.orEmpty()
        Hero(o.review.orEmpty(), posts)
        Spacer(Modifier.height(14.dp))
        Bento(o, posts)

        o.dashboard.activeJobs.firstOrNull()?.let {
            val others = o.dashboard.activeJobs.size - 1
            SectionTitle(if (others > 0) "Processing, and $others more in line" else "Processing", Modifier.fillMaxWidth())
            JobTile(it)
        }
        SectionTitle("Next 7 days", Modifier.fillMaxWidth())
        Week(posts)

        if (!o.recent.isNullOrEmpty()) {
            SectionTitle("Fresh renders", Modifier.fillMaxWidth())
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

/** The one thing to do now: watch what Claude finished. */
@Composable
private fun Hero(items: List<ReviewItem>, posts: List<Post>) {
    val app = LocalApp.current
    val nav = LocalNav.current
    val sheets = LocalSheets.current
    val accent = LocalAccent.current
    val waiting = items.filter { it.needsOwner }
    val next = posts.filter { it.kind == PostKind.Scheduled }.minByOrNull { it.instant ?: Instant.MAX }
    Box(Modifier.padding(top = 10.dp).size(240.dp, 196.dp).drawBehind { glow(accent.deep, 0.40f, center, size.width * 0.78f) }, Alignment.Center) {
        if (waiting.isEmpty()) Pip(150.dp) else Fan(waiting.take(3).map { it.clip.thumbnailKey })
    }
    Text(
        if (waiting.isEmpty()) "All caught up" else "${count(waiting.size, "clip")} to review",
        Modifier.padding(top = 6.dp).semantics { heading() }, style = Type.Large, textAlign = TextAlign.Center,
    )
    Text(
        if (waiting.isEmpty()) "New edits from Claude land here" else waiting.first().clip.title.ifBlank { "Untitled clip" },
        Modifier.padding(horizontal = 24.dp), color = Ink.Secondary, maxLines = 1, overflow = TextOverflow.Ellipsis,
    )
    next?.instant?.let { Tag("Next post ${until(it)}", accent.color, Modifier.padding(top = 2.dp)) { sheets.showPost(next) } }
    Row(Modifier.fillMaxWidth().padding(top = 12.dp), Arrangement.spacedBy(Gap)) {
        if (waiting.isEmpty()) GlassButton("Browse projects", Modifier.weight(1f), Look.Solid, Icons.Projects) { nav.openTab(Tab.Projects) }
        else GlassButton("Start reviewing", Modifier.weight(1f), Look.Solid, Icons.Play) { app.reviewFilter = "pending"; nav.navigate("review/${waiting.first().id}") }
        RoundButton(Icons.Calendar, "Open calendar", tint = accent.light, size = 56.dp) { nav.openTab(Tab.Calendar) }
    }
}

/** The next few posters, held like cards: the first in front, the others behind it on either side. */
@Composable
private fun Fan(posters: List<String?>) {
    Box(Modifier.fillMaxSize(), Alignment.Center) {
        posters.forEachIndexed { i, key ->
            val turn = when (i) { 0 -> 0f; 1 -> -1f; else -> 1f }
            val back = abs(turn)
            Poster(
                key,
                Modifier.zIndex(-back).requiredSize(104.dp, 184.dp).graphicsLayer {
                    translationX = turn * 58.dp.toPx(); translationY = back * 8.dp.toPx(); rotationZ = turn * 9f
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
        left.isNegative || left.toMinutes() < 1 -> "any moment"
        left.toHours() < 1 -> "in ${left.toMinutes()} min"
        left.toHours() < 24 -> "in ${left.toHours()} h ${left.toMinutesPart()} min"
        else -> "in ${count(left.toDays().toInt(), "day")}"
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
        Cell(Icons.Wand, "Fixing", if (fixing == 0) "None" else "$fixing with Claude") { queue("fix_requested") }
        Cell(Icons.Check, "Approved", if (approved == 0) "None waiting" else "$approved waiting") { queue("approved") }
        Cell(Icons.Send, "Scheduled", if (scheduled == 0) "None" else count(scheduled, "post")) { nav.openTab(Tab.Calendar) }
    }
    Row(Modifier.height(IntrinsicSize.Max), Arrangement.spacedBy(Gap)) {
        Cell(Icons.Inbox, "Drafts", if (drafts.isEmpty()) "None" else "${drafts.size} in TikTok", Accent(72f).takeIf { drafts.isNotEmpty() }) {
            if (drafts.isEmpty()) nav.openTab(Tab.Calendar) else sheets.show("Drafts in TikTok") {
                Text("Not public yet. Publish them from your TikTok inbox.", Modifier.padding(horizontal = 4.dp), color = Ink.Secondary)
                drafts.forEach { PostRow(it) }
            }
        }
        Cell(Icons.Alert, "Failed", if (failed.isEmpty()) "None" else "${failed.size} this week", Accent(22f).takeIf { failed.isNotEmpty() }) {
            if (failed.isEmpty()) nav.openTab(Tab.Calendar) else sheets.show("Failed posts") { failed.forEach { PostRow(it) } }
        }
        Cell(Icons.Film, "Projects", if (jobs > 0) "$jobs processing" else "${o.dashboard?.stats?.projects ?: 0} in all") { nav.openTab(Tab.Projects) }
    }
}

@Composable
private fun RowScope.Cell(icon: ImageVector, name: String, detail: String, accent: Accent? = null, onClick: () -> Unit) {
    Column(
        Modifier.weight(1f).fillMaxHeight().pressable(sink = 0.95f, onClick = onClick).glass().padding(horizontal = 6.dp, vertical = 18.dp),
        Arrangement.spacedBy(1.dp), Alignment.CenterHorizontally,
    ) {
        Gem(icon, accent = accent ?: LocalAccent.current)
        Spacer(Modifier.height(10.dp))
        Text(name, style = Type.Subhead, maxLines = 1)
        Text(detail, style = Type.Footnote, color = Ink.Tertiary, textAlign = TextAlign.Center, maxLines = 1, overflow = TextOverflow.Ellipsis)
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
        Modifier.fillMaxWidth().pressable(sink = 0.98f, label = "Open calendar") { nav.openTab(Tab.Calendar) }.glass().padding(20.dp),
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
                        Modifier.size(28.dp, if (n == 0) 4.dp else 14.dp + 54.dp * (n / most.toFloat())).clip(RoundedCornerShape(if (n == 0) 2.dp else 8.dp))
                            .background(if (n == 0) Color.White.copy(alpha = 0.12f) else accent.color),
                    )
                    Text(day.format(english("EEEEE")), style = Type.Caption, color = if (i == 0) Ink.Primary else Ink.Tertiary)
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
                Text(job.project.name, style = Type.Headline, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(stageName(job.stage), style = Type.Subhead, color = Ink.Secondary, maxLines = 1)
            }
            Icon(Icons.Forward, null, Modifier.size(20.dp), Ink.Tertiary)
        }
    }
}

/** ClipForge reports progress and scores out of 100. */
fun Double.asFraction() = (this / 100).toFloat().coerceIn(0f, 1f)

fun stageName(stage: String) = stage.lowercase().replace('_', ' ').replaceFirstChar { it.uppercase() }.ifBlank { "Waiting" }

@Composable
private fun ColumnScope.Settings() {
    val app = LocalApp.current
    val api = LocalApi.current
    val sheets = LocalSheets.current
    val accounts = app.overview.collectAsState().value.accounts
    Column(Modifier.fillMaxWidth().well().padding(18.dp), Arrangement.spacedBy(4.dp)) {
        Text("Server", style = Type.Footnote, color = Ink.Secondary)
        Text("${api.base.host}:${api.base.port}", style = Type.Headline)
        if (!api.base.isHttps) Text("Unencrypted, as umbrelOS serves apps at home. Use it on networks you trust.", style = Type.Footnote, color = Ink.Tertiary)
    }
    Column(Modifier.fillMaxWidth().well().padding(18.dp), Arrangement.spacedBy(12.dp)) {
        Text("Posting accounts", style = Type.Footnote, color = Ink.Secondary)
        PLATFORMS.forEach { p ->
            val account = accounts.find { it.platform == p }
            Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
                Text(platformName(p), style = Type.Subhead)
                Status(
                    when { account == null -> "Not connected"; account.lastError != null -> "Connect again"; else -> account.label },
                    when { account == null -> Ink.Tertiary; account.lastError != null -> Ink.Bad; else -> Ink.Good },
                    Modifier.widthIn(max = 200.dp),
                )
            }
        }
        Text("Accounts are connected in ClipForge on a computer, under Settings.", style = Type.Footnote, color = Ink.Tertiary)
    }
    GlassButton("Change server", Modifier.fillMaxWidth(), icon = Icons.Server) { sheets.hide(); app.changeServer() }
    GlassButton("Sign out", Modifier.fillMaxWidth(), Look.Danger, Icons.SignOut) { sheets.hide(); app.signOut() }
    Text("ClipForge for Android ${BuildConfig.VERSION_NAME}", Modifier.align(Alignment.CenterHorizontally), style = Type.Caption, color = Ink.Tertiary)
}
