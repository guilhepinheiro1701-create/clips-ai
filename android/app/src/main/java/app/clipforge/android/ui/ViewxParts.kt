/** The Viewx tab's parts beyond the overview: campaigns with advice, rankings by gain, the simulator and goals. */
package app.clipforge.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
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

private fun verdictWord(v: String) = when (v) { "join" -> "Entrar"; "stay" -> "Ficar"; "leave" -> "Sair"; else -> "Ignorar" }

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
            Text(name, style = Type.Headline, maxLines = 2, overflow = TextOverflow.Ellipsis)
            subtitle?.let { Text(it, style = Type.Caption, color = Ink.Secondary, maxLines = 2, overflow = TextOverflow.Ellipsis) }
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
    SectionTitle("O que fazer agora")
    Column(Modifier.fillMaxWidth().glass().padding(horizontal = 18.dp, vertical = 10.dp)) {
        moves.forEach { a ->
            Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                CampaignThumb(data.campaigns.find { it.id == a.campaignId }?.image, a.shortName, 40.dp)
                Column(Modifier.weight(1f)) {
                    Text(a.shortName, style = Type.Subhead, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Text(a.reasons.firstOrNull() ?: "", style = Type.Caption, color = Ink.Tertiary, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
                Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Tag(verdictWord(a.verdict), verdictColor(a.verdict))
                    if (a.expected > 0) Text(brl(a.expected), style = Type.Footnote, color = Ink.Good)
                }
            }
        }
        Text("Todas as campanhas", Modifier.pressable(label = "Todas as campanhas", onClick = onAll).padding(vertical = 8.dp), style = Type.Subhead, color = LocalAccent.current.light)
    }
}

@Composable
fun GoalCard(g: VxGoalProgress) {
    val accent = LocalAccent.current
    val money = g.kind == "monthlyEarnings"
    val fmt: (Double) -> String = { if (money) brl(it) else if (g.kind == "position") "#${it.toInt()}" else compact(it) }
    Column(Modifier.fillMaxWidth().glass().padding(18.dp), Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(g.label, Modifier.weight(1f), style = Type.Headline, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Tag(if (g.onTrack) "No ritmo" else "Atrás", if (g.onTrack) Ink.Good else Ink.Warn)
        }
        Box(Modifier.fillMaxWidth().height(8.dp).clip(Shapes.Pill).background(Color.White.copy(alpha = 0.08f))) {
            Box(Modifier.fillMaxWidth(g.progress.toFloat().coerceIn(0f, 1f) * grown()).fillMaxHeight().clip(Shapes.Pill).background(if (g.onTrack) Ink.Good else accent.color))
        }
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
            Text("${if (g.kind == "position") "Agora" else "Feito"} ${if (g.kind == "position" && g.current <= 0) "—" else fmt(g.current)}", style = Type.Footnote, color = Ink.Secondary)
            Text("Meta ${fmt(g.target)}", style = Type.Footnote, color = Ink.Secondary)
        }
        g.needPerDay?.takeIf { it > 0 }?.let {
            Text(if (money) "Precisa de ${brl(it)} por dia daqui em diante" else "Precisa de ${compact(it)} views por dia", style = Type.Footnote, color = Ink.Primary)
        }
        if (g.note.isNotBlank()) Text(g.note, style = Type.Caption, color = Ink.Tertiary)
    }
}

/** Views per platform over 30 days, as bars. */
@Composable
fun PlatformBars(by: Map<String, Double>) {
    val total = by.values.sum().takeIf { it > 0 } ?: return
    Column(Modifier.fillMaxWidth().padding(top = 4.dp), Arrangement.spacedBy(6.dp)) {
        by.entries.sortedByDescending { it.value }.forEachIndexed { n, (p, v) ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(platformName(p).let { if (it == p) p.replaceFirstChar(Char::uppercase) else it }, Modifier.width(78.dp), style = Type.Caption, color = Ink.Secondary)
                Box(Modifier.weight(1f).height(6.dp).clip(Shapes.Pill).background(Color.White.copy(alpha = 0.06f))) {
                    Box(Modifier.fillMaxWidth((v / total).toFloat() * grown(n)).fillMaxHeight().clip(Shapes.Pill).background(LocalAccent.current.color))
                }
                Text(compact(v), Modifier.width(52.dp), style = Type.Caption, color = Ink.Tertiary)
            }
        }
    }
}

// --- Campaigns ---------------------------------------------------------------------------

private val Categories = listOf(
    Triple("all", "Todas", Icons.Tools), Triple("mine", "Minhas", Icons.Mine), Triple("join", "Vale entrar", Icons.Yes), Triple("leave", "Vale sair", Icons.No),
    Triple("ending", "Terminando", Icons.Clock), Triple("leaderboard", "Ranking", Icons.Medal), Triple("cpm", "Por view", Icons.Coins),
)
private val Orders = listOf("advice" to "Recomendadas", "prize" to "Maior prêmio", "ending" to "Acaba antes", "people" to "Menos gente")

@Composable
fun ColumnScope.CampaignsPart(data: VxData, f: VxForecast?, i: VxInsights?, search: String, goTo: (String) -> Unit) {
    val sheets = LocalSheets.current
    var category by rememberSaveable { mutableStateOf("all") }
    var order by rememberSaveable { mutableStateOf("advice") }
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
        Categories.forEach { (key, label, icon) ->
            val n = live.count { c -> c.matches(search) && inCategory(c, key) }
            Chip(if (n > 0) "$label $n" else label, category == key, icon = icon) { category = key }
        }
    }
    ChipRow { Orders.forEach { (key, label) -> Chip(label, order == key) { order = key } } }
    val first: Comparator<VxCampaign> = when (order) {
        "prize" -> compareByDescending { it.prizes.firstOrNull()?.amount ?: 0.0 }
        "ending" -> compareBy { advice[it.id]?.daysLeft ?: Int.MAX_VALUE }
        "people" -> compareBy { it.participantCount ?: Double.MAX_VALUE }
        else -> compareBy { 0 }
    }
    val shown = live.filter { it.matches(search) && inCategory(it) }
        .sortedWith(first.thenBy { listOf("join", "leave", "stay", "skip").indexOf(advice[it.id]?.verdict ?: "skip") }.thenByDescending { advice[it.id]?.score ?: 0.0 })
    if (shown.isEmpty()) Empty(Icons.Search, "Nenhuma campanha aqui", if (search.isBlank()) "Tente outra categoria." else "Nada combina com \"$search\".")
    Board { shown.forEach { c ->
        val a = advice[c.id]
        AdviceCard(c, a) {
            sheets.show(c.shortName) { CampaignSheet(c, a, f?.campaigns?.find { it.campaignId == c.id }, data.boards[c.id], goTo) }
        }
    } }
}

@Composable
internal fun AdviceCard(c: VxCampaign, a: VxAdvice?, onOpen: () -> Unit) {
    Column(Modifier.fillMaxWidth().pressable(label = c.shortName, onClick = onOpen).glass().padding(18.dp), Arrangement.spacedBy(8.dp)) {
        val prize = if (c.model == "CPM") c.cpm?.let { "${brl(it.payRate)} / 1000 views" } else c.prizes.firstOrNull()?.let { "1º ${brl(it.amount)} · ${c.prizes.size} pagos" }
        CampaignHead(c.image, c.shortName, listOfNotNull(prize, a?.let { "${count(it.daysLeft, "dia")} restantes" }).joinToString(" · ")) {
            if (c.joined) Tag("Dentro", Ink.Secondary)
            a?.let { Tag(verdictWord(it.verdict), verdictColor(it.verdict)) }
        }
        c.participantCount?.let { Text("${whole(it)} clipadores" + (c.hashtags.takeIf { h -> h.isNotEmpty() }?.let { h -> " · " + h.take(3).joinToString(" ") { t -> "#$t" } } ?: ""), style = Type.Footnote, color = Ink.Tertiary, maxLines = 2, overflow = TextOverflow.Ellipsis) }
        if (a != null) {
            Row(Modifier.fillMaxWidth().well().padding(14.dp), Arrangement.spacedBy(12.dp)) {
                Figure("Previsto", brl(a.expected), a.position?.let { "termina #$it" }, if (a.expected > 0) Ink.Good else Ink.Primary)
                Figure("Por 1000 views", brl(a.perThousand), null)
                Figure("Seu ritmo", "${compact(a.pace)}/d", if (a.joined) "medido" else "se entrar")
            }
            a.reasons.firstOrNull()?.let { Text(it, style = Type.Caption, color = Ink.Tertiary, maxLines = 2, overflow = TextOverflow.Ellipsis) }
        }
    }
}

@Composable
private fun ColumnScope.CampaignSheet(c: VxCampaign, a: VxAdvice?, o: VxOutlook?, board: VxBoard?, goTo: (String) -> Unit) {
    val links = LocalUriHandler.current
    val sheets = LocalSheets.current
    CampaignHead(c.image, c.shortName, if (c.model == "CPM") "Pago por view" else "Ranking · ${c.prizes.size} posições pagas")
    if (a != null) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Tag(verdictWord(a.verdict), verdictColor(a.verdict))
            Text(if (a.expected > 0) "Cerca de ${brl(a.expected)} com ${compact(a.pace)} views por dia" else "Sem prêmio com ${compact(a.pace)} views por dia", style = Type.Subhead)
        }
        a.reasons.forEach { Text("• $it", Modifier.padding(horizontal = 4.dp), style = Type.Footnote, color = Ink.Secondary) }
    }
    if (c.hashtags.isNotEmpty()) Text(c.hashtags.joinToString(" ") { "#$it" }, Modifier.padding(horizontal = 4.dp), style = Type.Footnote, color = Ink.Tertiary)
    c.budget?.let { Text("Orçamento: restam ${brl(it.remaining)} de ${brl(it.value)}", Modifier.padding(horizontal = 4.dp), style = Type.Footnote, color = Ink.Tertiary) }
    if (o != null) Leaderboard(o, c, board)
    else {
        Column(Modifier.fillMaxWidth().well().padding(horizontal = 16.dp, vertical = 8.dp)) {
            board?.rows.orEmpty().take(20).forEach { BoardRow(it, false, c) }
            if (board?.rows.isNullOrEmpty()) Text("Nenhum ranking lido ainda.", Modifier.padding(vertical = 12.dp), color = Ink.Tertiary)
        }
        GlassButton("Abrir na Viewx", Modifier.fillMaxWidth(), Look.Solid, Icons.External) { runCatching { links.openUri("https://viewx.com.br/campanhas/${c.slug}") } }
    }
    GlassButton("Simular esta campanha", Modifier.fillMaxWidth(), icon = Icons.Trend) { ViewxPicks.simulate = setOf(c.id); sheets.hide(); goTo("simulate") }
    GlassButton("Definir meta de posição", Modifier.fillMaxWidth(), icon = Icons.Star) { ViewxPicks.goalFor = c.id; sheets.hide(); goTo("goals") }
}

/** What a campaign sheet hands to the simulator or the goals: kept across the switch of part. */
object ViewxPicks {
    var simulate by mutableStateOf<Set<String>?>(null)
    var goalFor by mutableStateOf<String?>(null)
}

// --- Rankings ----------------------------------------------------------------------------

private val GainWindows = listOf(1 to "24 h", 3 to "3 d", 7 to "7 d", 15 to "15 d", 30 to "30 d")

@Composable
fun ColumnScope.RankingsPart(data: VxData, i: VxInsights?, gainDays: Int, search: String, onPerson: (String) -> Unit, onDays: (Int) -> Unit) {
    val boards = data.campaigns.filter { data.boards[it.id]?.rows?.isNotEmpty() == true }.sortedByDescending { it.joined }
    if (boards.isEmpty()) { Empty(Icons.Trophy, "Nenhum ranking ainda", "Eles aparecem depois da próxima leitura da Viewx."); return }
    val q = search.trim().removePrefix("@").lowercase()
    var picked by rememberSaveable { mutableStateOf("") }
    var byGain by rememberSaveable { mutableStateOf(true) }
    // A search that names a campaign picks it.
    val matching = boards.filter { it.matches(search) }
    val campaignId = if (q.isNotBlank() && matching.isNotEmpty() && boards.none { it.id == picked && it.matches(search) }) matching.first().id else picked
    // Nothing picked: everyone added up over all campaigns.
    val everyone = campaignId.isEmpty() && !i?.clippers.isNullOrEmpty()
    val people = i?.clippers.orEmpty()
    val followed = people.filter { it.followed }.map { it.username }.toSet()
    val c = boards.find { it.id == campaignId } ?: boards.first()
    val g = i?.gains?.campaigns?.find { it.campaignId == c.id }

    Board { Group {
    ChipRow {
        Chip("Todas somadas", everyone, icon = Icons.People) { picked = "" }
        boards.forEach { b -> Chip(b.shortName, !everyone && b.id == c.id, lead = { CampaignThumb(b.image, b.shortName, 30.dp) }) { picked = b.id } }
    }
    Segments(GainWindows, gainDays) { onDays(it) }
    Segments(listOf(true to "Por views ganhas", false to "Pelo total"), byGain) { byGain = it }

    i?.gains?.account?.let { acc ->
        Row(Modifier.fillMaxWidth().glass().padding(18.dp), Arrangement.spacedBy(12.dp)) {
            Figure("Você, ${i.gains.days} d", compact(acc.views), "${compact(acc.perDay)}/dia")
            val mine = people.find { it.mine }
            if (everyone) {
                Figure("Nos rankings", mine?.let { "+${compact(it.gained)}" } ?: "—", mine?.let { "${compact(it.perDay)}/dia" })
                Figure("Posição em ganho", mine?.let { "#${people.sortedByDescending { p -> p.gained }.indexOf(it) + 1}" } ?: "—", "de ${people.size}")
                return@Row
            }
            Figure("Em ${c.shortName}", g?.me?.let { "+${compact(it.gained)}" } ?: "—", g?.me?.let { "${compact(it.perDay)}/dia" })
            val rank = g?.rows?.indexOfFirst { it.mine }?.takeIf { it >= 0 }?.plus(1)
            Figure("Posição em ganho", rank?.let { "#$it" } ?: "—", g?.rows?.size?.let { "de $it" })
        }
    }
    if (!everyone) g?.let {
        Text(
            if (it.since != null) "Ganhos desde ${it.since.take(10).split('-').reversed().take(2).joinToString("/")} (${dec(it.days)} dias de leituras)."
            else "Ainda não há leitura tão antiga: os ganhos usam o ganho diário da Viewx × ${it.days.toInt()} dias.",
            Modifier.padding(horizontal = 6.dp), style = Type.Caption, color = Ink.Tertiary,
        )
    }
    }
    val accent = LocalAccent.current
    val rows: List<VxGainRow> = ((if (everyone) people.sortedByDescending { it.totalViews }.mapIndexed { n, p -> VxGainRow(n + 1, p.userId, p.username, p.totalViews, p.gained, p.perDay, p.mine, p.avatar) } else g?.rows) ?: data.boards[c.id]?.rows.orEmpty().map { VxGainRow(it.position, it.userId, it.username, it.totalViews, it.viewsGained ?: 0.0, it.viewsGained ?: 0.0, it.userId != null && it.userId == data.boards[c.id]?.me?.userId, it.avatar) })
        .let { list -> if (byGain) list.sortedByDescending { it.gained } else list.sortedBy { it.position } }
        .filter { q.isBlank() || (!everyone && c.matches(search)) || it.username.lowercase().contains(q) }
    Column(Modifier.fillMaxWidth().glass().padding(horizontal = 14.dp, vertical = 8.dp)) {
        rows.take(60).forEachIndexed { n, row ->
            val all = if (everyone) people.find { it.username == row.username } else null
            val prize = if (all != null) all.prizes.takeIf { it > 0 } else c.prizes.find { it.position == row.position }?.amount
            Row(
                Modifier.fillMaxWidth().pressable(label = "@${row.username}") { onPerson(row.username) }.clip(Shapes.Small).background(if (row.mine) accent.soft else Color.Transparent).padding(vertical = 9.dp, horizontal = 6.dp),
                Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
            ) {
                Text("${if (byGain) n + 1 else row.position}", Modifier.widthIn(min = 26.dp), style = Type.Subhead, color = if (row.mine) accent.light else Ink.Secondary)
                Avatar(row.avatar, row.username, row.mine, 40.dp)
                Column(Modifier.weight(1f)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text("@${row.username}", Modifier.weight(1f, fill = false), style = Type.Subhead, maxLines = 1, overflow = TextOverflow.Ellipsis, color = if (row.mine) accent.light else Ink.Primary)
                        if (row.username in followed) Icon(Icons.Star, "Você acompanha", Modifier.size(14.dp), accent.light)
                    }
                    Text((all?.let { count(it.places.size, "campanha") } ?: "#${row.position}") + " · ${compact(row.totalViews)} views" + (prize?.let { " · ${brl(it)}" } ?: ""), style = Type.Caption, color = Ink.Tertiary)
                }
                Column(horizontalAlignment = Alignment.End) {
                    Text("+${compact(row.gained)}", style = Type.Subhead, color = if (row.gained > 0) Ink.Good else Ink.Tertiary)
                    Text("${compact(row.perDay)}/dia", style = Type.Caption, color = Ink.Tertiary)
                }
            }
        }
        if (rows.isEmpty()) Text("Ninguém combina com \"$search\".", Modifier.padding(vertical = 12.dp), color = Ink.Tertiary)
    } }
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
    var split by remember { mutableStateOf<VxSplit?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }

    val clipsN = clips.replace(',', '.').toDoubleOrNull() ?: 0.0
    val perClipN = perClip.filter { it.isDigit() }.toDoubleOrNull() ?: 0.0
    val perDay = clipsN * perClipN
    LaunchedEffect(perDay, days, chosen) {
        delay(350)
        app.attempt({ problem = it }) { api.simulateViewx(VxSimBody(perDay, days, chosen.toList().ifEmpty { null })) }?.let { result = it.simulation; split = it.split; problem = null }
    }

    Board {
    Column(Modifier.fillMaxWidth().glass().padding(18.dp), Arrangement.spacedBy(10.dp)) {
        Text("E se", style = Type.Headline)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Field(clips, "Clipes por dia", Modifier.weight(1f), keyboard = KeyboardOptions(keyboardType = KeyboardType.Decimal)) { clips = it.filter { c -> c.isDigit() || c == ',' || c == '.' }.take(5) }
            Field(perClip, "Views por clipe", Modifier.weight(1f), keyboard = KeyboardOptions(keyboardType = KeyboardType.Number)) { perClip = it.filter { c -> c.isDigit() }.take(9) }
        }
        Text(
            "= ${compact(perDay)} views por dia. Hoje você faz ${dec(stats.postsPerDay30)} clipes por dia com ${compact(stats.viewsPerPost30)} views cada (30 d).",
            style = Type.Footnote, color = Ink.Secondary,
        )
        Segments(SimDays, days) { days = it }
        Text("Dividido igualmente entre", style = Type.Footnote, color = Ink.Secondary)
        ChipRow {
            live.forEach { c -> Chip(c.shortName, c.id in chosen, lead = { CampaignThumb(c.image, c.shortName, 30.dp) }) { chosen = if (c.id in chosen) chosen - c.id else chosen + c.id } }
        }
        if (chosen.isEmpty()) Text("Nenhuma escolhida: as campanhas em que você está.", style = Type.Caption, color = Ink.Tertiary)
    }
    problem?.let { Status(it, Ink.Warn, Modifier.padding(horizontal = 6.dp), lines = 3) }
    result?.let { r ->
    Column(Modifier.fillMaxWidth().glass().padding(18.dp), Arrangement.spacedBy(6.dp)) {
        Text("Em ${r.days} dias", style = Type.Subhead, color = Ink.Secondary)
        Text(brl(r.earnings), style = Type.Large, color = if (r.earnings > 0) Ink.Good else Ink.Primary)
        Row(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Figure("Views", compact(r.totalViews), "${compact(r.viewsPerDay)}/dia")
            Figure("Pago depois", brl(r.later), "campanhas que terminam depois")
            Figure("Por 1000 views", brl(if (r.totalViews > 0) r.earnings / r.totalViews * 1000 else 0.0), null)
        }
    }
    split?.takeIf { it.parts.isNotEmpty() && it.viewsPerDay > 0 && r.campaigns.size > 1 }?.let { s -> Group { SectionTitle("A divisão que paga mais"); SplitCard(s, data) } }
    r.campaigns.forEach { run -> RunCard(run, data.campaigns.find { it.id == run.campaignId }?.image) }
    }
    }
}

@Composable
private fun RunCard(run: VxRun, image: String?) {
    var open by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().pressable(label = run.shortName) { open = !open }.glass().padding(18.dp), Arrangement.spacedBy(8.dp)) {
        CampaignHead(image, run.shortName, "${count(run.daysLeft, "dia")} restantes") {
            Text(run.position?.let { "#$it" } ?: "—", style = Type.Title, color = LocalAccent.current.light)
        }
        Text(
            "${compact(run.viewsNow)} → ${compact(run.viewsAtEnd)} views" + if (!run.paidInWindow) " · pago depois do período" else "",
            style = Type.Footnote, color = Ink.Secondary,
        )
        Text(if (run.prize > 0) brl(run.prize) else "Sem prêmio", style = Type.Subhead, color = if (run.prize > 0) Ink.Good else Ink.Tertiary)
        if (run.ladder.isNotEmpty()) {
            Text(if (open) "O que cada posição paga pede" else "Toque para ver o que cada posição paga pede", style = Type.Caption, color = Ink.Tertiary)
            if (open) Column(Modifier.fillMaxWidth().well().padding(12.dp), Arrangement.spacedBy(6.dp)) {
                run.ladder.forEach { rung ->
                    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                        Text("#${rung.position}", Modifier.width(36.dp), style = Type.Footnote, color = Ink.Secondary)
                        Text(brl(rung.prize), Modifier.weight(1f), style = Type.Footnote, color = Ink.Good)
                        Text(if (rung.views <= 0) "já está lá" else "+${compact(rung.views)} · ${compact(rung.perDay)}/dia", style = Type.Footnote)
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

    Board {
    i?.progress?.forEach { GoalCard(it) }
    if (i?.progress.isNullOrEmpty()) Empty(Icons.Star, "Nenhuma meta ainda", "Defina quanto quer ganhar por mês, quantas views por dia busca, ou a posição para terminar numa campanha.")

    Column(Modifier.fillMaxWidth().glass().padding(18.dp), Arrangement.spacedBy(10.dp)) {
        Text("Suas metas", style = Type.Headline)
        Field(monthly, "Ganhos por mês (R$)", keyboard = KeyboardOptions(keyboardType = KeyboardType.Number)) { monthly = it.filter(Char::isDigit).take(9) }
        Field(daily, "Views por dia", keyboard = KeyboardOptions(keyboardType = KeyboardType.Number)) { daily = it.filter(Char::isDigit).take(10) }
        Text("Posição para terminar", style = Type.Footnote, color = Ink.Secondary)
        val campaigns = data.campaigns.filter { c -> c.model == "LEADERBOARD" && (c.joined || c.id in positions) && i?.advice?.any { it.campaignId == c.id } == true }
        campaigns.forEach { c ->
            val target = positions[c.id]
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                CampaignThumb(c.image, c.shortName, 36.dp)
                Text(c.shortName, Modifier.weight(1f), style = Type.Subhead, maxLines = 2, overflow = TextOverflow.Ellipsis)
                RoundButton(Icons.Back, "Uma posição abaixo", size = 40.dp) {
                    positions = when (val t = target) { null -> positions; else -> if (t >= c.prizes.size.coerceAtLeast(1)) positions - c.id else positions + (c.id to t + 1) }
                }
                Text(target?.let { "#$it" } ?: "—", Modifier.widthIn(min = 40.dp), style = Type.Headline, color = LocalAccent.current.light)
                RoundButton(Icons.Forward, "Uma posição acima", size = 40.dp) {
                    positions = positions + (c.id to ((target ?: (c.prizes.size.coerceAtLeast(2))) - if (target == null) 0 else 1).coerceAtLeast(1))
                }
            }
            target?.let { t -> c.prizes.find { it.position == t }?.let { Text("#$t paga ${brl(it.amount)}", style = Type.Caption, color = Ink.Tertiary) } }
        }
        if (campaigns.isEmpty()) Text("Entre numa campanha de ranking para mirar numa posição nela.", style = Type.Caption, color = Ink.Tertiary)
        GlassButton("Salvar metas", Modifier.fillMaxWidth(), Look.Solid, Icons.Check, busy = busy) {
            busy = true
            app.act("Metas salvas") {
                try {
                    api.saveViewxGoals(VxGoals(monthly.toDoubleOrNull()?.takeIf { it > 0 }, daily.toDoubleOrNull()?.takeIf { it > 0 }, positions))
                    reload()
                } finally { busy = false }
            }
        }
    }
    }
}
