/** The championship plan inside the Agenda: each day's quota and free times, the campaigns, and the view projection. */
package app.clipforge.android.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.unit.dp
import app.clipforge.android.data.*
import kotlinx.serialization.Serializable
import java.time.Instant
import java.time.LocalDate
import java.time.temporal.ChronoUnit

@Serializable data class PlanLeader(val handle: String, val views: Double = 0.0, val posts: Int = 0)
@Serializable data class PlanCampaign(
    val slug: String, val name: String, val perDay: Int = 0, val start: String = "", val end: String = "", val prize: String = "", val hashtag: String = "",
    val mentions: List<String> = emptyList(), val status: String = "active", val note: String = "", val leaders: List<PlanLeader> = emptyList(), val daysLeft: Int = 0,
)
@Serializable data class PlanDay(val videos: Int = 0, val slots: List<String> = emptyList(), val done: Map<String, Int> = emptyMap())
@Serializable data class PlanLesson(val title: String, val body: String = "")
@Serializable data class PlanScenario(val label: String = "", val videosPerDay: Double = 0.0, val startViews: Double = 0.0, val weeklyGrowth: Double = 1.0)
@Serializable data class PlanPoint(val date: String, val conservative: Double = 0.0, val base: Double = 0.0, val target: Double = 0.0) {
    fun of(scenario: String) = when (scenario) { "conservative" -> conservative; "base" -> base; else -> target }
}
@Serializable data class Plan(
    val updated: String = "", val today: String = "", val campaigns: List<PlanCampaign> = emptyList(), val slots: List<String> = emptyList(), val lessons: List<PlanLesson> = emptyList(),
    val scenarios: Map<String, PlanScenario> = emptyMap(), val projection: List<PlanPoint> = emptyList(), val days: Map<String, PlanDay> = emptyMap(),
) {
    // The server writes days as "2026-12-24", which sort as text.
    fun running(day: String) = campaigns.filter { it.start <= day && it.end >= day }
    fun quota(day: String) = running(day).sumOf { it.perDay }
    fun ending(day: String) = campaigns.filter { it.end == day }

    /** Times of the daily plan with nothing near them, still to come at [clock] ("14:05") of [now]. */
    fun free(day: String, now: String, clock: String) = if (day < now) emptyList() else slots.filter { (day > now || it > clock) && it !in days[day]?.slots.orEmpty() }
}

object PlanMemory { var last: Plan? = null }

@Composable
fun PlanDayPanels(plan: Plan, day: LocalDate) {
    val nav = LocalNav.current
    val key = "$day"
    val quota = plan.quota(key)
    val done = plan.days[key] ?: PlanDay()
    val ends = plan.ending(key)
    val now = Instant.now().local()
    val free = plan.free(key, "${now.toLocalDate()}", "%02d:%02d".format(now.hour, now.minute))
    if (ends.isNotEmpty()) Status("Último dia de ${ends.joinToString(" e ") { it.name }}", Ink.Warn, Modifier.padding(horizontal = 6.dp))
    if (free.isNotEmpty()) Panel("Horários livres") {
        ChipRow { free.forEach { s -> Chip(s, false, icon = Icons.Send) { nav.navigate("post?when=${day}T$s") } } }
    }
    if (quota > 0) Panel("Cota do dia", { Text("${done.videos} de ${count(quota, "vídeo")}", Modifier.padding(end = 12.dp), style = Type.Footnote, color = Ink.Secondary) }) {
        plan.running(key).forEach { c ->
            val n = done.done[c.slug] ?: 0
            Measure(c.name, "$n de ${c.perDay}", n.toDouble() / c.perDay.coerceAtLeast(1), if (n >= c.perDay) Ink.Good else LocalAccent.current.color)
        }
    }
}

@Composable
fun PlanCampaigns(plan: Plan) {
    val app = LocalApp.current
    val context = LocalContext.current
    val links = LocalUriHandler.current
    val nav = LocalNav.current
    val today = plan.today.ifEmpty { "${LocalDate.now()}" }
    Board {
        plan.campaigns.forEach { c ->
            Lit(Accent.of(c.slug)) {
                val over = c.end < today
                val length = days(c.start, c.end).coerceAtLeast(1)
                val (word, color) = when { over -> "Encerrada" to Ink.Tertiary; c.status == "new" -> "Nova" to LocalAccent.current.color; c.status == "reduced" -> "Reduzida" to Ink.Warn; else -> "Ativa" to Ink.Good }
                Column(Modifier.fillMaxWidth().graphicsLayer { alpha = if (over) 0.6f else 1f }.glass().padding(18.dp), Arrangement.spacedBy(12.dp)) {
                    Row(Modifier.fillMaxWidth().pressable(label = "Abrir ${c.name} na Viewx", sink = 0.98f) { runCatching { links.openUri("https://viewx.com.br/c/${c.slug}") } }, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) { Text(c.name, style = Type.Headline); Text(c.prize, style = Type.Footnote, color = Ink.Secondary) }
                        Status(word, color)
                    }
                    Bar((days(c.start, today).toDouble() / length).coerceIn(0.0, 1.0), LocalAccent.current.color)
                    Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
                        Text(shortDay(c.start), style = Type.Caption, color = Ink.Tertiary)
                        Text(if (over) "Acabou" else if (c.daysLeft <= 1) "Último dia" else "Faltam ${c.daysLeft} dias", style = Type.Caption, color = Ink.Secondary)
                        Text(shortDay(c.end), style = Type.Caption, color = Ink.Tertiary)
                    }
                    Text(c.note, style = Type.Subhead, color = Ink.Secondary)
                    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                        Text("Hoje ${plan.days[today]?.done?.get(c.slug) ?: 0} de ${c.perDay}", Modifier.weight(1f), style = Type.Subhead)
                        val tags = (listOf(c.hashtag) + c.mentions).joinToString(" ")
                        GlassButton("Copiar tags", icon = Icons.Copy) { copyText(context, tags); app.tell("Tags de ${c.name} copiadas") }
                    }
                }
            }
        }
        val leaders = plan.campaigns.flatMap { c -> c.leaders.filter { it.posts > 0 }.map { Triple(it.handle, c.name, it.views / it.posts) } }.sortedByDescending { it.third }.take(8)
        if (leaders.isNotEmpty()) Panel("Views por post dos líderes") { leaders.forEach { (who, where, each) -> Measure("$who · $where", compact(each), each / leaders[0].third) } }
        if (plan.lessons.isNotEmpty()) Panel("O que os líderes ensinam") { plan.lessons.forEach { l -> Column(verticalArrangement = Arrangement.spacedBy(3.dp)) { Text(l.title, style = Type.Subhead); Say(l.body) } } }
    }
    if (plan.updated.isNotEmpty()) Say("Campanhas lidas em ${shortDay(plan.updated)}. Os rankings de agora ficam na aba Viewx.", Ink.Tertiary)
}

@Composable
fun PlanGoals(plan: Plan) {
    var scenario by rememberSaveable { mutableStateOf("target") }
    val s = plan.scenarios[scenario]
    val points = plan.projection
    if (s == null || points.size < 2) { Empty(Icons.Trend, "Sem projeção", "Nenhuma campanha do plano está em andamento."); return }
    Segments(listOf("conservative", "base", "target").filter { it in plan.scenarios }.map { it to plan.scenarios.getValue(it).label }, scenario) { scenario = it }
    val final = points.last().of(scenario)
    Board {
        Panel("Até ${shortDay(points.last().date)}") {
            Column { Text(compact(final), style = Type.Large, color = LocalAccent.current.light); Say("views somadas") }
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
                Stat("Views por dia", whole(final / (points.size - 1)), Modifier.weight(1f))
                Stat("Vídeos por dia", whole(s.videosPerDay), Modifier.weight(1f))
                Stat("Por vídeo hoje", whole(s.startViews), Modifier.weight(1f), if (s.weeklyGrowth == 1.0) "Sem crescer" else "+${Math.round((s.weeklyGrowth - 1) * 100)}% por semana")
            }
        }
        Panel("Views acumuladas") {
            Chart(points.map { ChartPoint(it.date, null, it.conservative, it.of(scenario), it.target) }, ::compact, Modifier.fillMaxWidth(), "Projeção de views acumuladas até ${compact(final)}")
            plan.campaigns.filter { it.end >= plan.today }.groupBy { it.end }.toSortedMap().forEach { (end, list) -> Status("${shortDay(end)}: fim de ${list.joinToString(", ") { it.name }}", Ink.Warn) }
            Say("Projeção, não medição. A faixa vai do cenário conservador à meta.", Ink.Tertiary)
        }
    }
}

private fun days(from: String, to: String) = runCatching { ChronoUnit.DAYS.between(LocalDate.parse(from), LocalDate.parse(to)) }.getOrDefault(0L)
internal fun shortDay(day: String): String = runCatching { LocalDate.parse(day).format(ptBr("d MMM")) }.getOrDefault(day)
