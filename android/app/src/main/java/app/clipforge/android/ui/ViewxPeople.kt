/** Viewx: the people on the boards, the best split of the owner's views, and the owner's posts and money (features/viewx/people.tsx, account.tsx). */
package app.clipforge.android.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.clipforge.android.data.*
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

private val Parts = listOf(
    Triple("overview", "Resumo", Icons.Overview), Triple("campaigns", "Campanhas", Icons.Review), Triple("rankings", "Rankings", Icons.Trophy), Triple("posts", "Posts", Icons.Film),
    Triple("money", "Ganhos", Icons.Wallet), Triple("simulate", "Simular", Icons.Calc), Triple("goals", "Metas", Icons.Target),
)

@Composable
internal fun ViewxTabs(part: String, onPart: (String) -> Unit) = ChipRow {
    Parts.forEach { (id, name, icon) ->
        // The part on show is always in view, also when another part opened it.
        val seen = remember { BringIntoViewRequester() }
        LaunchedEffect(part) { if (id == part) seen.bringIntoView() }
        Chip(name, id == part, Modifier.bringIntoViewRequester(seen), icon = icon) { onPart(id) }
    }
}

private fun day(iso: String?) = iso?.let { runCatching { Instant.parse(it).atZone(ZoneId.systemDefault()).format(ptBr("d MMM")) }.getOrNull() } ?: "sem data"

/** One line of a list: a picture, two lines of text and what stands on the right. */
@Composable
private fun Line(lead: @Composable () -> Unit, title: String, modifier: Modifier = Modifier, detail: @Composable () -> Unit = {}, trail: @Composable ColumnScope.() -> Unit = {}) =
    Row(modifier.fillMaxWidth().padding(vertical = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        lead()
        Column(Modifier.weight(1f)) { Text(title, style = Type.Subhead, maxLines = 1, overflow = TextOverflow.Ellipsis); detail() }
        Column(horizontalAlignment = Alignment.End, content = trail)
    }

@Composable private fun Small(text: String, color: Color = Ink.Tertiary) = Text(text, style = Type.Caption, color = color, maxLines = 2, overflow = TextOverflow.Ellipsis)

@Composable
private fun Bar(share: Double, modifier: Modifier = Modifier) = Box(modifier.fillMaxWidth().height(8.dp).clip(Shapes.Pill).background(Color.White.copy(alpha = 0.08f))) {
    Box(Modifier.fillMaxWidth((share.toFloat() * grown()).coerceIn(0.01f, 1f)).fillMaxHeight().clip(Shapes.Pill).background(LocalAccent.current.color))
}

// --- People ------------------------------------------------------------------------------

@Composable
internal fun ColumnScope.ClipperSheet(name: String, days: Int, data: VxData, onChanged: () -> Unit) {
    val app = LocalApp.current
    val api = LocalApi.current
    var found by remember(name) { mutableStateOf<VxCompare?>(null) }
    var problem by remember(name) { mutableStateOf<String?>(null) }
    LaunchedEffect(name) { app.attempt({ problem = it }) { api.viewxClipper(name, days) }?.let { found = it } }
    val f = found ?: return Loading(problem) { app.act { found = api.viewxClipper(name, days) } }
    ClipperBody(f, days, data)
    if (!f.clipper.mine) GlassButton(if (f.clipper.followed) "Parar de acompanhar" else "Acompanhar", Modifier.fillMaxWidth(), if (f.clipper.followed) Look.Glass else Look.Solid, if (f.clipper.followed) Icons.Star else Icons.Follow) {
        val follow = !f.clipper.followed
        app.act(if (follow) "Acompanhando @$name" else "@$name saiu da sua lista") { api.followClipper(name, follow); found = f.copy(clipper = f.clipper.copy(followed = follow)); onChanged() }
    }
}

@Composable
internal fun ColumnScope.ClipperBody(f: VxCompare, days: Int, data: VxData) {
    val c = f.clipper
    val me = f.me.takeIf { !c.mine }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        Avatar(c.avatar, c.username, c.mine, 60.dp)
        Column { Text("@${c.username}", style = Type.Headline); Small("${count(c.places.size, "campanha")} · ${brl(c.prizes)} em prêmios hoje", Ink.Secondary) }
    }
    Row(Modifier.fillMaxWidth().well().padding(14.dp), Arrangement.spacedBy(12.dp)) {
        Figure("Em ${count(days, "dia")}", "+${compact(c.gained)}", me?.let { "você +${compact(it.gained)}" })
        Figure("Por dia", compact(c.perDay), me?.let { "você ${compact(it.perDay)}" })
        Figure("Total", compact(c.totalViews), me?.let { "você ${compact(it.totalViews)}" })
    }
    Race(f)
    Column(Modifier.fillMaxWidth().well().padding(horizontal = 14.dp, vertical = 6.dp)) {
        c.places.forEach { p ->
            val campaign = data.campaigns.find { it.id == p.campaignId }
            val s = f.shared.find { it.campaignId == p.campaignId }
            val say = when {
                s == null -> "${compact(p.totalViews)} views"
                s.gap <= 0 -> "Você está ${compact(-s.gap)} views na frente"
                else -> "${compact(s.gap)} views na sua frente" + (s.daysToPass?.let { ", você passa em ${count(it.toInt(), "dia")}" } ?: "")
            }
            Line({ CampaignThumb(campaign?.image, campaign?.shortName ?: "", 40.dp) }, campaign?.shortName ?: "Campanha", detail = { Small(say) }) {
                Text("#${p.position}", style = Type.Headline, color = LocalAccent.current.light)
                if (p.prize > 0) Small(brl(p.prize), Ink.Good)
            }
        }
    }
}

/** Both people's views over the readings, on one scale. */
@Composable
private fun Race(f: VxCompare) {
    val accent = LocalAccent.current
    val points = f.curve.filter { it.them != null || it.me != null }
    if (points.size < 2) return Small("A curva aparece depois de dois dias de leituras.")
    val both = f.me != null && !f.clipper.mine
    Column(Modifier.fillMaxWidth().well().padding(14.dp), Arrangement.spacedBy(10.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) { Status("@${f.clipper.username}", Ink.Secondary); if (both) Status("Você", accent.color) }
        val all = points.flatMap { listOf(it.them, if (both) it.me else null) }.filterNotNull()
        val top = all.max().coerceAtLeast(1.0)
        val from = all.min().let { if (it > top * 0.5) it * 0.95 else 0.0 }
        val times = points.map { Instant.parse(it.at).toEpochMilli() }
        val drawn = grown()
        Canvas(Modifier.fillMaxWidth().height(110.dp).drawnTo(drawn).semantics { contentDescription = "Views de @${f.clipper.username} de ${day(points.first().at)} até hoje" }) {
            fun line(color: Color, of: (VxCurve) -> Double?) {
                val path = Path()
                var started = false
                points.forEachIndexed { i, p ->
                    val v = of(p) ?: return@forEachIndexed
                    val at = Offset(size.width * ((times[i] - times[0]).toFloat() / (times.last() - times[0]).coerceAtLeast(1)), (size.height * (1 - (v - from) / (top - from).coerceAtLeast(1.0) * 0.96)).toFloat())
                    if (started) path.lineTo(at.x, at.y) else path.moveTo(at.x, at.y)
                    started = true
                }
                drawPath(path, color, style = Stroke(2.5.dp.toPx(), cap = StrokeCap.Round))
            }
            line(Ink.Secondary) { it.them }
            if (both) line(accent.color) { it.me }
        }
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) { Small(day(points.first().at)); Small("Hoje") }
    }
}

@Composable
internal fun Following(clippers: List<VxClipper>, days: Int, onOpen: (String) -> Unit, onFind: () -> Unit) {
    val me = clippers.find { it.mine }
    val list = clippers.filter { it.followed && !it.mine }
    Column(Modifier.fillMaxWidth().glass().padding(horizontal = 18.dp, vertical = 10.dp)) {
        list.forEach { c ->
            val ahead = c.gained - (me?.gained ?: 0.0)
            Line({ Avatar(c.avatar, c.username, size = 40.dp) }, "@${c.username}", Modifier.pressable(label = "@${c.username}") { onOpen(c.username) }, { Small(if (me == null) count(c.places.size, "campanha") else if (ahead > 0) "Ganhou ${compact(ahead)} a mais que você" else "Você ganhou ${compact(-ahead)} a mais") }) {
                Text("+${compact(c.gained)}", style = Type.Subhead, color = Ink.Good)
                Small("em ${count(days, "dia")}")
            }
        }
        if (list.isEmpty()) Text("Toque num clipador em Rankings e escolha Acompanhar. Ele aparece aqui, comparado com você.", Modifier.padding(vertical = 8.dp), style = Type.Subhead, color = Ink.Secondary)
        Text("Achar clipadores", Modifier.pressable(label = "Achar clipadores", onClick = onFind).padding(vertical = 10.dp), style = Type.Subhead, color = LocalAccent.current.light)
    }
}

@Composable
internal fun SplitCard(s: VxSplit, data: VxData) {
    val accent = LocalAccent.current
    val used = s.parts.filter { it.share > 0 }
    val more = s.earnings - s.even
    Column(Modifier.fillMaxWidth().glass().padding(18.dp), Arrangement.spacedBy(8.dp)) {
        Text(brl(s.earnings), style = Type.Title, color = Ink.Good)
        Small("Com ${compact(s.viewsPerDay)} views por dia assim. " + if (more >= 1) "${brl(more)} a mais que dividir igual." else "Igual a dividir por igual.", Ink.Secondary)
        if (used.isNotEmpty()) Row(Modifier.fillMaxWidth().height(10.dp).clip(Shapes.Pill), Arrangement.spacedBy(3.dp)) {
            used.forEachIndexed { i, p -> Box(Modifier.weight(p.share.toFloat()).fillMaxHeight().background(accent.color.copy(alpha = (1f - i * 0.2f).coerceAtLeast(0.3f)))) }
        }
        Column {
            s.parts.forEach { p ->
                Line({ CampaignThumb(data.campaigns.find { it.id == p.campaignId }?.image, p.shortName, 40.dp) }, p.shortName, detail = { Small(if (p.share > 0) "${Math.round(p.share * 100)}% · ${compact(p.viewsPerDay)} por dia" + (if (p.joined) "" else " · entrar") else "Já garante sem views novas") }) {
                    Text(brl(p.prize), style = Type.Subhead, color = Ink.Good)
                    p.position?.let { Small("#$it") }
                }
            }
        }
        Small("Conta até cada campanha terminar, com todos no ritmo de hoje. É previsão, não garantia.")
    }
}

// --- The owner's posts and money -------------------------------------------------------------

private fun postStatus(s: String?): Pair<String, Color>? = when (s?.lowercase()) {
    null -> null
    "approved", "accepted" -> "Aprovado" to Ink.Good
    "active" -> "Contando" to Ink.Good
    "pending", "processing" -> "Em análise" to Ink.Warn
    "rejected", "denied" -> "Recusado" to Ink.Bad
    "removed", "deleted" -> "Removido" to Ink.Bad
    else -> s to Ink.Tertiary
}

@Composable
internal fun ColumnScope.PostsPart(data: VxData) {
    val links = LocalUriHandler.current
    val all = data.account?.submissions.orEmpty()
    if (all.isEmpty()) return Empty(Icons.Film, "Nenhum post lido ainda", if (data.account != null) "Os posts que você enviar às campanhas aparecem aqui na próxima leitura." else "Conecte sua conta da Viewx para ver os posts que você enviou.")
    var campaign by rememberSaveable { mutableStateOf<String?>(null) }
    var network by rememberSaveable { mutableStateOf<String?>(null) }
    var by by rememberSaveable { mutableStateOf("views") }
    var limit by rememberSaveable { mutableIntStateOf(30) }
    val scoped = all.filter { (campaign == null || it.campaignId == campaign) && (network == null || it.platform == network) }
    val views = scoped.sumOf { it.views }
    val bad = scoped.filter { postStatus(it.status)?.second == Ink.Bad }
    val list = when (by) { "bad" -> bad.sortedByDescending { it.views }; "recent" -> scoped.sortedByDescending { it.createdAt ?: "" }; else -> scoped.sortedByDescending { it.views } }
    Row(Modifier.fillMaxWidth().glass().padding(18.dp), Arrangement.spacedBy(12.dp)) {
        Figure("Posts", whole(scoped.size.toDouble()), null)
        Figure("Views", compact(views), null)
        Figure("Por post", compact(if (scoped.isEmpty()) 0.0 else views / scoped.size), null)
    }
    ChipRow {
        data.campaigns.filter { c -> all.any { it.campaignId == c.id } }.forEach { c -> Chip(c.shortName, campaign == c.id, lead = { CampaignThumb(c.image, c.shortName, 30.dp) }) { campaign = if (campaign == c.id) null else c.id } }
        all.mapNotNull { it.platform }.distinct().takeIf { it.size > 1 }?.forEach { p -> Chip(platformName(p), network == p) { network = if (network == p) null else p } }
    }
    Segments(listOf("views" to "Mais views", "recent" to "Mais novos", "bad" to "Recusados ${bad.size}"), by) { by = it }
    Column(Modifier.fillMaxWidth().glass().padding(horizontal = 18.dp, vertical = 8.dp)) {
        list.take(limit).forEach { p ->
            val c = data.campaigns.find { it.id == p.campaignId }
            val url = p.url?.takeIf { it.startsWith("http") }
            Line(
                { CampaignThumb(c?.image, c?.shortName ?: p.platform ?: "", 40.dp) }, c?.shortName ?: "Campanha encerrada", if (url != null) Modifier.pressable(label = "Abrir post") { runCatching { links.openUri(url) } } else Modifier,
                { Small("${p.platform?.let(::platformName) ?: "Post"}, ${day(p.createdAt)}"); postStatus(p.status)?.let { (w, color) -> Status(w, color) } },
            ) { Text(compact(p.views), style = Type.Subhead); Small("views") }
        }
        if (list.isEmpty()) Text(if (by == "bad") "Nenhum post recusado." else "Nenhum post com esses filtros.", Modifier.padding(vertical = 12.dp), color = Ink.Tertiary)
    }
    if (list.size > limit) GlassButton("Mostrar mais ${minOf(30, list.size - limit)}", Modifier.fillMaxWidth()) { limit += 30 }
}

private fun moneyStatus(s: String): Pair<String, Color> = when (s.lowercase()) {
    "paid" -> "Pago" to Ink.Good
    "completed" -> "Concluído" to Ink.Good
    "approved" -> "Liberado" to Ink.Good
    "pending_period" -> "Espera o fim do período" to Ink.Warn
    "pending_info" -> "Falta um dado seu na Viewx" to Ink.Bad
    "pending" -> "Pendente" to Ink.Warn
    "processing" -> "Em andamento" to Ink.Warn
    "cancelled" -> "Cancelado" to Ink.Tertiary
    "rejected" -> "Recusado" to Ink.Bad
    "failed" -> "Falhou" to Ink.Bad
    else -> s to Ink.Tertiary
}

@Composable
internal fun ColumnScope.MoneyPart(data: VxData, money: VxMoney) {
    val a = data.account ?: return Empty(Icons.Wallet, "Conecte sua conta", "Os ganhos e saques aparecem depois que você entra na Viewx.")
    Balance(a)
    a.balance.minimumWithdrawal?.takeIf { it > a.balance.available }?.let { goal ->
        Column(Modifier.fillMaxWidth().glass().padding(18.dp), Arrangement.spacedBy(10.dp)) { Text("Faltam ${brl(goal - a.balance.available)} para poder sacar", style = Type.Subhead); Bar(a.balance.available / goal) }
    }
    Board {
        Group {
            SectionTitle("Por mês")
            val top = money.byMonth.maxOfOrNull { it.amount }?.coerceAtLeast(1.0) ?: 1.0
            Row(Modifier.fillMaxWidth().glass().padding(16.dp).height(170.dp), Arrangement.spacedBy(8.dp), Alignment.Bottom) {
                money.byMonth.forEach { m ->
                    Column(Modifier.weight(1f).fillMaxHeight(), Arrangement.spacedBy(6.dp, Alignment.Bottom), Alignment.CenterHorizontally) {
                        if (m.amount > 0) Text(compact(m.amount), style = Type.Caption, color = Ink.Secondary, maxLines = 1)
                        Box(Modifier.fillMaxWidth().height((110 * (m.amount / top)).coerceAtLeast(4.0).dp).clip(Shapes.Small).background(if (m.amount > 0) LocalAccent.current.color else Color.White.copy(alpha = 0.08f)))
                        Text(runCatching { LocalDate.parse("${m.month}-15").format(ptBr("MMM")).trimEnd('.') }.getOrDefault(m.month), style = Type.Caption, color = Ink.Tertiary, maxLines = 1)
                    }
                }
            }
        }
        if (money.byCampaign.isNotEmpty()) Group {
            SectionTitle("Por campanha")
            val most = money.byCampaign.maxOf { it.amount }.coerceAtLeast(1.0)
            Column(Modifier.fillMaxWidth().glass().padding(horizontal = 18.dp, vertical = 8.dp)) {
                money.byCampaign.take(8).forEach { c -> val name = c.name.substringAfter(" - ", c.name); Line({ CampaignThumb(c.image, name, 40.dp) }, name, detail = { Bar(c.amount / most, Modifier.padding(top = 6.dp)) }) { Text(brl(c.amount), style = Type.Subhead, color = Ink.Good) } }
            }
        }
        val moves = (a.earnings.map { it to false } + a.withdrawals.map { it to true }).sortedByDescending { it.first.createdAt ?: "" }
        if (moves.isNotEmpty()) Group(Modifier.full()) {
            SectionTitle("Extrato")
            Column(Modifier.fillMaxWidth().glass().padding(horizontal = 18.dp, vertical = 8.dp)) {
                moves.take(40).forEach { (e, out) ->
                    val (word, color) = moneyStatus(e.status)
                    val name = if (out) "Saque" else e.campaign?.let { it.substringAfter(" - ", it) } ?: "Ganho"
                    val gone = e.status == "cancelled"
                    Line(
                        { if (out) Box(Modifier.size(40.dp).clip(Shapes.Small).background(Color.White.copy(alpha = 0.08f)), Alignment.Center) { Icon(Icons.Wallet, null, Modifier.size(20.dp), Ink.Secondary) } else CampaignThumb(data.campaigns.find { it.name == e.campaign }?.image, name, 40.dp) },
                        name, detail = { Small(day(e.createdAt)); Status(word, color) },
                    ) { Text((if (gone) "" else if (out) "−" else "+") + brl(e.amount), style = Type.Subhead, color = if (gone) Ink.Tertiary else if (out) Ink.Primary else Ink.Good) }
                }
            }
        }
    }
}
