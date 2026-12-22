/** The Viewx tab's parts beyond the overview: campaigns with advice, rankings by gain, the simulator and goals. */
package app.clipforge.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import app.clipforge.android.data.*
import kotlinx.coroutines.delay
import java.util.Locale

private fun verdictWord(v: String) = when (v) { "join" -> "Join"; "stay" -> "Stay"; "leave" -> "Leave"; else -> "Skip" }

@Composable
private fun verdictColor(v: String): Color = when (v) { "join" -> Ink.Good; "stay" -> LocalAccent.current.light; "leave" -> Ink.Bad; else -> Ink.Tertiary }

private fun VxCampaign.matches(q: String): Boolean {
    if (q.isBlank()) return true
    val t = q.trim().removePrefix("#").lowercase()
    return name.lowercase().contains(t) || slug.contains(t) || hashtags.any { it.lowercase().contains(t) }
}

private fun dec(value: Double) = String.format(Locale.forLanguageTag("pt-BR"), "%.1f", value)

// --- Pictures ----------------------------------------------------------------------------

/** The campaign's picture, a rounded square at the left of its name; its first letter when it has none. */
@Composable
fun CampaignThumb(url: String?, name: String, size: Dp = 44.dp) {
    Box(Modifier.size(size).clip(RoundedCornerShape(size / 4)).background(Color.White.copy(alpha = 0.08f)), Alignment.Center) {
        Text(name.trim().take(1).uppercase(), style = Type.Headline, color = Ink.Tertiary)
        if (!url.isNullOrBlank()) AsyncImage(url, null, Modifier.matchParentSize(), contentScale = ContentScale.Crop)
    }
}

/** A clipper's profile picture, round; their initial when they have none. */
@Composable
fun Avatar(url: String?, name: String, mine: Boolean = false, size: Dp = 34.dp) {
    val accent = LocalAccent.current
    Box(Modifier.size(size).clip(CircleShape).background(if (mine) accent.soft else Color.White.copy(alpha = 0.08f)), Alignment.Center) {
        Text(name.trim().removePrefix("@").take(1).uppercase(), style = Type.Footnote, color = if (mine) accent.light else Ink.Tertiary)
        if (!url.isNullOrBlank()) AsyncImage(url, null, Modifier.matchParentSize(), contentScale = ContentScale.Crop)
    }
}

/** Picture, name and what goes on the right: the head of every campaign card. */
@Composable
fun CampaignHead(image: String?, name: String, subtitle: String? = null, trailing: @Composable RowScope.() -> Unit = {}) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        CampaignThumb(image, name)
        Column(Modifier.weight(1f)) {
            Text(name, style = Type.Headline, maxLines = 1, overflow = TextOverflow.Ellipsis)
            subtitle?.let { Text(it, style = Type.Caption, color = Ink.Secondary, maxLines = 1, overflow = TextOverflow.Ellipsis) }
        }
        trailing()
    }
}

// --- Overview pieces -------------------------------------------------------------------

/** The two or three moves worth making now: campaigns to join or leave, best first. */
@Composable
fun NextSteps(i: VxInsights, data: VxData, onAll: () -> Unit) {
    val moves = i.advice.filter { it.verdict == "join" || it.verdict == "leave" }.take(3)
    if (moves.isEmpty()) return
    SectionTitle("What to do next")
    Column(Modifier.fillMaxWidth().glass().padding(horizontal = 18.dp, vertical = 10.dp)) {
        moves.forEach { a ->
            Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                CampaignThumb(data.campaigns.find { it.id == a.campaignId }?.image, a.shortName, 40.dp)
                Column(Modifier.weight(1f)) {
                    Text(a.shortName, style = Type.Subhead, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(a.reasons.firstOrNull() ?: "", style = Type.Caption, color = Ink.Tertiary, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
                Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Tag(verdictWord(a.verdict), verdictColor(a.verdict))
                    if (a.expected > 0) Text(brl(a.expected), style = Type.Footnote, color = Ink.Good)
                }
            }
        }
        Text("All campaigns", Modifier.pressable(label = "All campaigns", onClick = onAll).padding(vertical = 8.dp), style = Type.Subhead, color = LocalAccent.current.light)
    }
}

@Composable
fun GoalCard(g: VxGoalProgress) {
    val accent = LocalAccent.current
    val money = g.kind == "monthlyEarnings"
    val fmt: (Double) -> String = { if (money) brl(it) else if (g.kind == "position") "#${it.toInt()}" else compact(it) }
    Column(Modifier.fillMaxWidth().glass().padding(18.dp), Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(g.label, Modifier.weight(1f), style = Type.Headline, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Tag(if (g.onTrack) "On track" else "Behind", if (g.onTrack) Ink.Good else Ink.Warn)
        }
        Box(Modifier.fillMaxWidth().height(8.dp).clip(Shapes.Pill).background(Color.White.copy(alpha = 0.08f))) {
            Box(Modifier.fillMaxWidth(g.progress.toFloat().coerceIn(0f, 1f)).fillMaxHeight().clip(Shapes.Pill).background(if (g.onTrack) Ink.Good else accent.color))
        }
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
            Text("${if (g.kind == "position") "Now" else "Done"} ${if (g.kind == "position" && g.current <= 0) "—" else fmt(g.current)}", style = Type.Footnote, color = Ink.Secondary)
            Text("Goal ${fmt(g.target)}", style = Type.Footnote, color = Ink.Secondary)
        }
        g.needPerDay?.takeIf { it > 0 }?.let {
            Text(if (money) "Needs ${brl(it)} a day from here" else "Needs ${compact(it)} views a day", style = Type.Footnote, color = Ink.Primary)
        }
        if (g.note.isNotBlank()) Text(g.note, style = Type.Caption, color = Ink.Tertiary)
    }
}

/** Views per platform over 30 days, as bars. */
@Composable
fun PlatformBars(by: Map<String, Double>) {
    val total = by.values.sum().takeIf { it > 0 } ?: return
    Column(Modifier.fillMaxWidth().padding(top = 4.dp), Arrangement.spacedBy(6.dp)) {
        by.entries.sortedByDescending { it.value }.forEach { (p, v) ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(platformName(p).let { if (it == p) p.replaceFirstChar(Char::uppercase) else it }, Modifier.width(78.dp), style = Type.Caption, color = Ink.Secondary)
                Box(Modifier.weight(1f).height(6.dp).clip(Shapes.Pill).background(Color.White.copy(alpha = 0.06f))) {
                    Box(Modifier.fillMaxWidth((v / total).toFloat()).fillMaxHeight().clip(Shapes.Pill).background(LocalAccent.current.color))
                }
                Text(compact(v), Modifier.width(52.dp), style = Type.Caption, color = Ink.Tertiary)
            }
        }
    }
}

// --- Campaigns ---------------------------------------------------------------------------

private val Categories = listOf(
    "all" to "All", "mine" to "Mine", "join" to "Worth joining", "leave" to "Worth leaving", "ending" to "Ending soon",
    "leaderboard" to "Leaderboard", "cpm" to "Per view",
)

@Composable
fun ColumnScope.CampaignsPart(data: VxData, f: VxForecast?, i: VxInsights?, search: String, goTo: (String) -> Unit) {
    val sheets = LocalSheets.current
    var category by rememberSaveable { mutableStateOf("all") }
    val advice = i?.advice.orEmpty().associateBy { it.campaignId }
    val live = data.campaigns.filter { advice.containsKey(it.id) || it.status == "active" }
    fun inCategory(c: VxCampaign, key: String = category): Boolean {
        val a = advice[c.id]
        return when (key) {
            "mine" -> c.joined
            "join" -> a?.verdict == "join"
            "leave" -> a?.verdict == "leave"
            "ending" -> (a?.daysLeft ?: Int.MAX_VALUE) <= 3
            "leaderboard" -> c.model == "LEADERBOARD"
            "cpm" -> c.model == "CPM"
            else -> true
        }
    }
    ChipRow {
        Categories.forEach { (key, label) ->
            val n = live.count { c -> c.matches(search) && inCategory(c, key) }
            Chip(if (n > 0) "$label $n" else label, category == key) { category = key }
        }
    }
    val shown = live.filter { it.matches(search) && inCategory(it) }
        .sortedWith(compareBy<VxCampaign> { listOf("join", "leave", "stay", "skip").indexOf(advice[it.id]?.verdict ?: "skip") }.thenByDescending { advice[it.id]?.score ?: 0.0 })
    if (shown.isEmpty()) Empty(Icons.Search, "No campaign here", if (search.isBlank()) "Try another category." else "Nothing matches \"$search\".")
    shown.forEach { c ->
        val a = advice[c.id]
        AdviceCard(c, a) {
            sheets.show(c.shortName) { CampaignSheet(c, a, f?.campaigns?.find { it.campaignId == c.id }, data.boards[c.id], goTo) }
        }
    }
}

@Composable
private fun AdviceCard(c: VxCampaign, a: VxAdvice?, onOpen: () -> Unit) {
    Column(Modifier.fillMaxWidth().pressable(label = c.shortName, onClick = onOpen).glass().padding(18.dp), Arrangement.spacedBy(8.dp)) {
        val prize = if (c.model == "CPM") c.cpm?.let { "${brl(it.payRate)} / 1000 views" } else c.prizes.firstOrNull()?.let { "1st ${brl(it.amount)} · ${c.prizes.size} paid" }
        CampaignHead(c.image, c.shortName, listOfNotNull(prize, a?.let { "${count(it.daysLeft, "day")} left" }).joinToString(" · ")) {
            if (c.joined) Tag("In", Ink.Secondary)
            a?.let { Tag(verdictWord(it.verdict), verdictColor(it.verdict)) }
        }
        c.participantCount?.let { Text("${whole(it)} clippers" + (c.hashtags.takeIf { h -> h.isNotEmpty() }?.let { h -> " · " + h.take(3).joinToString(" ") { t -> "#$t" } } ?: ""), style = Type.Footnote, color = Ink.Tertiary, maxLines = 1, overflow = TextOverflow.Ellipsis) }
        if (a != null) {
            Row(Modifier.fillMaxWidth().well().padding(14.dp), Arrangement.SpaceBetween) {
                Figure("Expected", brl(a.expected), a.position?.let { "ends #$it" }, if (a.expected > 0) Ink.Good else Ink.Primary)
                Figure("Per 1000 views", brl(a.perThousand), null)
                Figure("Your pace", "${compact(a.pace)}/d", if (a.joined) "measured" else "if you join")
            }
            a.reasons.firstOrNull()?.let { Text(it, style = Type.Caption, color = Ink.Tertiary, maxLines = 2, overflow = TextOverflow.Ellipsis) }
        }
    }
}

@Composable
private fun ColumnScope.CampaignSheet(c: VxCampaign, a: VxAdvice?, o: VxOutlook?, board: VxBoard?, goTo: (String) -> Unit) {
    val links = LocalUriHandler.current
    val sheets = LocalSheets.current
    CampaignHead(c.image, c.shortName, if (c.model == "CPM") "Paid per view" else "Leaderboard · ${c.prizes.size} paid places")
    if (a != null) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Tag(verdictWord(a.verdict), verdictColor(a.verdict))
            Text(if (a.expected > 0) "About ${brl(a.expected)} at ${compact(a.pace)} views a day" else "No prize at ${compact(a.pace)} views a day", style = Type.Subhead)
        }
        a.reasons.forEach { Text("• $it", Modifier.padding(horizontal = 4.dp), style = Type.Footnote, color = Ink.Secondary) }
    }
    if (c.hashtags.isNotEmpty()) Text(c.hashtags.joinToString(" ") { "#$it" }, Modifier.padding(horizontal = 4.dp), style = Type.Footnote, color = Ink.Tertiary)
    c.budget?.let { Text("Budget: ${brl(it.remaining)} left of ${brl(it.value)}", Modifier.padding(horizontal = 4.dp), style = Type.Footnote, color = Ink.Tertiary) }
    if (o != null) Leaderboard(o, c, board)
    else {
        Column(Modifier.fillMaxWidth().well().padding(horizontal = 16.dp, vertical = 8.dp)) {
            board?.rows.orEmpty().take(20).forEach { BoardRow(it, false, c) }
            if (board?.rows.isNullOrEmpty()) Text("No leaderboard read yet.", Modifier.padding(vertical = 12.dp), color = Ink.Tertiary)
        }
        GlassButton("Open on Viewx", Modifier.fillMaxWidth(), Look.Solid, Icons.External) { runCatching { links.openUri("https://viewx.com.br/campanhas/${c.slug}") } }
    }
    GlassButton("Simulate this campaign", Modifier.fillMaxWidth(), icon = Icons.Trend) { ViewxPicks.simulate = setOf(c.id); sheets.hide(); goTo("simulate") }
    GlassButton("Set a position goal", Modifier.fillMaxWidth(), icon = Icons.Star) { ViewxPicks.goalFor = c.id; sheets.hide(); goTo("goals") }
}

/** What a campaign sheet hands to the simulator or the goals: kept across the switch of part. */
object ViewxPicks {
    var simulate by mutableStateOf<Set<String>?>(null)
    var goalFor by mutableStateOf<String?>(null)
}

// --- Rankings ----------------------------------------------------------------------------

private val GainWindows = listOf(1 to "24 h", 3 to "3 d", 7 to "7 d", 15 to "15 d", 30 to "30 d")

@Composable
fun ColumnScope.RankingsPart(data: VxData, i: VxInsights?, gainDays: Int, search: String, onDays: (Int) -> Unit) {
    val boards = data.campaigns.filter { data.boards[it.id]?.rows?.isNotEmpty() == true }.sortedByDescending { it.joined }
    if (boards.isEmpty()) { Empty(Icons.Trophy, "No leaderboard yet", "They appear after the next reading of Viewx."); return }
    val q = search.trim().removePrefix("@").lowercase()
    var picked by rememberSaveable { mutableStateOf(boards.first().id) }
    var byGain by rememberSaveable { mutableStateOf(true) }
    // A search that names a campaign picks it.
    val matching = boards.filter { it.matches(search) }
    val campaignId = if (q.isNotBlank() && matching.isNotEmpty() && boards.none { it.id == picked && it.matches(search) }) matching.first().id else picked
    val c = boards.find { it.id == campaignId } ?: boards.first()

    ChipRow { boards.forEach { b -> Chip(b.shortName, b.id == c.id) { picked = b.id } } }
    Segments(GainWindows, gainDays) { onDays(it) }
    Segments(listOf(true to "By views gained", false to "By total"), byGain) { byGain = it }

    val g = i?.gains?.campaigns?.find { it.campaignId == c.id }
    i?.gains?.account?.let { acc ->
        Row(Modifier.fillMaxWidth().glass().padding(18.dp), Arrangement.SpaceBetween) {
            Figure("You, ${i.gains.days} d", compact(acc.views), "${compact(acc.perDay)}/day")
            Figure("On ${c.shortName}", g?.me?.let { "+${compact(it.gained)}" } ?: "—", g?.me?.let { "${compact(it.perDay)}/day" })
            val rank = g?.rows?.indexOfFirst { it.mine }?.takeIf { it >= 0 }?.plus(1)
            Figure("Gain rank", rank?.let { "#$it" } ?: "—", g?.rows?.size?.let { "of $it" })
        }
    }
    g?.let {
        Text(
            if (it.since != null) "Gains since ${it.since.take(10).split('-').reversed().take(2).joinToString("/")} (${dec(it.days)} days of readings)."
            else "No reading that old yet: gains use Viewx's daily gain × ${it.days.toInt()} days.",
            Modifier.padding(horizontal = 6.dp), style = Type.Caption, color = Ink.Tertiary,
        )
    }
    val accent = LocalAccent.current
    val rows: List<VxGainRow> = (g?.rows ?: data.boards[c.id]?.rows.orEmpty().map { VxGainRow(it.position, it.userId, it.username, it.totalViews, it.viewsGained ?: 0.0, it.viewsGained ?: 0.0, it.userId != null && it.userId == data.boards[c.id]?.me?.userId, it.avatar) })
        .let { list -> if (byGain) list.sortedByDescending { it.gained } else list.sortedBy { it.position } }
        .filter { q.isBlank() || c.matches(search) || it.username.lowercase().contains(q) }
    Column(Modifier.fillMaxWidth().glass().padding(horizontal = 14.dp, vertical = 8.dp)) {
        rows.take(60).forEachIndexed { n, row ->
            val prize = c.prizes.find { it.position == row.position }?.amount
            Row(
                Modifier.fillMaxWidth().clip(Shapes.Small).background(if (row.mine) accent.soft else Color.Transparent).padding(vertical = 9.dp, horizontal = 6.dp),
                Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
            ) {
                Text("${if (byGain) n + 1 else row.position}", Modifier.widthIn(min = 26.dp), style = Type.Subhead, color = if (row.mine) accent.light else Ink.Secondary)
                Avatar(row.avatar, row.username, row.mine)
                Column(Modifier.weight(1f)) {
                    Text("@${row.username}", style = Type.Subhead, maxLines = 1, overflow = TextOverflow.Ellipsis, color = if (row.mine) accent.light else Ink.Primary)
                    Text("#${row.position} · ${compact(row.totalViews)} total" + (prize?.let { " · ${brl(it)}" } ?: ""), style = Type.Caption, color = Ink.Tertiary)
                }
                Column(horizontalAlignment = Alignment.End) {
                    Text("+${compact(row.gained)}", style = Type.Subhead, color = if (row.gained > 0) Ink.Good else Ink.Tertiary)
                    Text("${compact(row.perDay)}/day", style = Type.Caption, color = Ink.Tertiary)
                }
            }
        }
        if (rows.isEmpty()) Text("Nobody matches \"$search\".", Modifier.padding(vertical = 12.dp), color = Ink.Tertiary)
    }
}

// --- Simulator ------------------------------------------------------------------------------

private val SimDays = listOf(7 to "7 d", 15 to "15 d", 30 to "30 d", 60 to "60 d", 90 to "90 d")

@Composable
fun ColumnScope.SimulatePart(data: VxData, i: VxInsights?, window: Int) {
    val app = LocalApp.current
    val api = LocalApi.current
    val stats = i?.stats ?: VxStats()
    var clips by rememberSaveable { mutableStateOf(dec(stats.postsPerDay30.coerceAtLeast(1.0))) }
    var perClip by rememberSaveable { mutableStateOf(whole(stats.viewsPerPost30.coerceAtLeast(100.0)).replace(".", "")) }
    var days by rememberSaveable { mutableIntStateOf(if (window in SimDays.map { it.first }) window else 30) }
    val live = data.campaigns.filter { c -> i?.advice?.any { it.campaignId == c.id } == true }
    var chosen by remember { mutableStateOf(ViewxPicks.simulate ?: live.filter { it.joined }.map { it.id }.toSet()) }
    LaunchedEffect(Unit) { ViewxPicks.simulate = null }
    var result by remember { mutableStateOf<VxSimulation?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }

    val clipsN = clips.replace(',', '.').toDoubleOrNull() ?: 0.0
    val perClipN = perClip.filter { it.isDigit() }.toDoubleOrNull() ?: 0.0
    val perDay = clipsN * perClipN
    LaunchedEffect(perDay, days, chosen) {
        delay(350)
        app.attempt({ problem = it }) { api.simulateViewx(VxSimBody(perDay, days, chosen.toList().ifEmpty { null })) }?.let { result = it; problem = null }
    }

    Column(Modifier.fillMaxWidth().glass().padding(18.dp), Arrangement.spacedBy(10.dp)) {
        Text("What if", style = Type.Headline)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Field(clips, "Clips a day", Modifier.weight(1f), keyboard = KeyboardOptions(keyboardType = KeyboardType.Decimal)) { clips = it.filter { c -> c.isDigit() || c == ',' || c == '.' }.take(5) }
            Field(perClip, "Views a clip", Modifier.weight(1f), keyboard = KeyboardOptions(keyboardType = KeyboardType.Number)) { perClip = it.filter { c -> c.isDigit() }.take(9) }
        }
        Text(
            "= ${compact(perDay)} views a day. Now you do ${dec(stats.postsPerDay30)} clips a day at ${compact(stats.viewsPerPost30)} views each (30 d).",
            style = Type.Footnote, color = Ink.Secondary,
        )
        Segments(SimDays, days) { days = it }
        Text("Spread evenly over", style = Type.Footnote, color = Ink.Secondary)
        ChipRow {
            live.forEach { c -> Chip(c.shortName, c.id in chosen) { chosen = if (c.id in chosen) chosen - c.id else chosen + c.id } }
        }
        if (chosen.isEmpty()) Text("None picked: the campaigns you are in.", style = Type.Caption, color = Ink.Tertiary)
    }
    problem?.let { Status(it, Ink.Warn, Modifier.padding(horizontal = 6.dp), lines = 3) }
    val r = result ?: return
    Column(Modifier.fillMaxWidth().glass().padding(18.dp), Arrangement.spacedBy(6.dp)) {
        Text("In ${r.days} days", style = Type.Subhead, color = Ink.Secondary)
        Text(brl(r.earnings), style = Type.Large, color = if (r.earnings > 0) Ink.Good else Ink.Primary)
        Row(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(18.dp)) {
            Figure("Views", compact(r.totalViews), "${compact(r.viewsPerDay)}/day")
            Figure("Paid later", brl(r.later), "campaigns ending after")
            Figure("Per 1000 views", brl(if (r.totalViews > 0) r.earnings / r.totalViews * 1000 else 0.0), null)
        }
    }
    r.campaigns.forEach { run -> RunCard(run, data.campaigns.find { it.id == run.campaignId }?.image) }
}

@Composable
private fun RunCard(run: VxRun, image: String?) {
    var open by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().pressable(label = run.shortName) { open = !open }.glass().padding(18.dp), Arrangement.spacedBy(8.dp)) {
        CampaignHead(image, run.shortName, "${count(run.daysLeft, "day")} left") {
            Text(run.position?.let { "#$it" } ?: "—", style = Type.Title, color = LocalAccent.current.light)
        }
        Text(
            "${compact(run.viewsNow)} → ${compact(run.viewsAtEnd)} views" + if (!run.paidInWindow) " · paid after the window" else "",
            style = Type.Footnote, color = Ink.Secondary,
        )
        Text(if (run.prize > 0) brl(run.prize) else "No prize", style = Type.Subhead, color = if (run.prize > 0) Ink.Good else Ink.Tertiary)
        if (run.ladder.isNotEmpty()) {
            Text(if (open) "What each paid place needs" else "Tap for what each paid place needs", style = Type.Caption, color = Ink.Tertiary)
            if (open) Column(Modifier.fillMaxWidth().well().padding(12.dp), Arrangement.spacedBy(6.dp)) {
                run.ladder.forEach { rung ->
                    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                        Text("#${rung.position}", Modifier.width(36.dp), style = Type.Footnote, color = Ink.Secondary)
                        Text(brl(rung.prize), Modifier.weight(1f), style = Type.Footnote, color = Ink.Good)
                        Text(if (rung.views <= 0) "already there" else "+${compact(rung.views)} · ${compact(rung.perDay)}/day", style = Type.Footnote)
                    }
                }
            }
        }
    }
}

// --- Goals ------------------------------------------------------------------------------------

@Composable
fun ColumnScope.GoalsPart(data: VxData, i: VxInsights?, reload: () -> Unit) {
    val app = LocalApp.current
    val api = LocalApi.current
    val goals = i?.goals ?: VxGoals()
    var monthly by rememberSaveable(goals) { mutableStateOf(goals.monthlyEarnings?.let { whole(it).replace(".", "") } ?: "") }
    var daily by rememberSaveable(goals) { mutableStateOf(goals.dailyViews?.let { whole(it).replace(".", "") } ?: "") }
    var positions by remember(goals) { mutableStateOf(goals.positions) }
    LaunchedEffect(Unit) {
        ViewxPicks.goalFor?.let { id -> if (id !in positions) positions = positions + (id to 1) }
        ViewxPicks.goalFor = null
    }
    var busy by remember { mutableStateOf(false) }

    i?.progress?.forEach { GoalCard(it) }
    if (i?.progress.isNullOrEmpty()) Empty(Icons.Star, "No goals yet", "Set what you want to earn a month, the views a day you aim for, or the place to finish at on a campaign.")

    Column(Modifier.fillMaxWidth().glass().padding(18.dp), Arrangement.spacedBy(10.dp)) {
        Text("Your goals", style = Type.Headline)
        Field(monthly, "Earnings a month (R$)", keyboard = KeyboardOptions(keyboardType = KeyboardType.Number)) { monthly = it.filter(Char::isDigit).take(9) }
        Field(daily, "Views a day", keyboard = KeyboardOptions(keyboardType = KeyboardType.Number)) { daily = it.filter(Char::isDigit).take(10) }
        Text("Position to finish at", style = Type.Footnote, color = Ink.Secondary)
        val campaigns = data.campaigns.filter { c -> c.model == "LEADERBOARD" && (c.joined || c.id in positions) && i?.advice?.any { it.campaignId == c.id } == true }
        campaigns.forEach { c ->
            val target = positions[c.id]
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                CampaignThumb(c.image, c.shortName, 36.dp)
                Text(c.shortName, Modifier.weight(1f), style = Type.Subhead, maxLines = 1, overflow = TextOverflow.Ellipsis)
                RoundButton(Icons.Back, "One place lower", size = 40.dp) {
                    positions = when (val t = target) { null -> positions; else -> if (t >= c.prizes.size.coerceAtLeast(1)) positions - c.id else positions + (c.id to t + 1) }
                }
                Text(target?.let { "#$it" } ?: "—", Modifier.widthIn(min = 40.dp), style = Type.Headline, color = LocalAccent.current.light)
                RoundButton(Icons.Forward, "One place higher", size = 40.dp) {
                    positions = positions + (c.id to ((target ?: (c.prizes.size.coerceAtLeast(2))) - if (target == null) 0 else 1).coerceAtLeast(1))
                }
            }
            target?.let { t -> c.prizes.find { it.position == t }?.let { Text("#$t pays ${brl(it.amount)}", style = Type.Caption, color = Ink.Tertiary) } }
        }
        if (campaigns.isEmpty()) Text("Join a leaderboard campaign to aim for a place on it.", style = Type.Caption, color = Ink.Tertiary)
        GlassButton("Save goals", Modifier.fillMaxWidth(), Look.Solid, Icons.Check, busy = busy) {
            busy = true
            app.act("Goals saved") {
                try {
                    api.saveViewxGoals(VxGoals(monthly.toDoubleOrNull()?.takeIf { it > 0 }, daily.toDoubleOrNull()?.takeIf { it > 0 }, positions))
                    reload()
                } finally { busy = false }
            }
        }
    }
}
