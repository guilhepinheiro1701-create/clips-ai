/**
 * The Viewx tab: the championships, organised in seven parts with a search over campaigns and clippers.
 * - Overview: balance, profit forecast, charts, what to do next and the goals at a glance;
 * - Campaigns: every running campaign by category, with join / stay / leave advice (ViewxParts.kt);
 * - Rankings: leaderboards by views gained over a chosen number of days, or by total;
 * - Posts and Earnings: what was sent to Viewx and every real earned (ViewxPeople.kt);
 * - Simulate: "if I post N clips a day at M views", where each campaign ends and what it pays;
 * - Goals: earnings a month, views a day, target positions, with progress and the pace still needed.
 * Every number comes from the server (src/lib/viewx), so the phone, the website and Claude's tools agree.
 */
package app.clipforge.android.ui

import android.content.Context
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.ui.unit.sp
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.edit
import app.clipforge.android.data.*
import java.time.Instant
import java.time.LocalDate

private val Windows = listOf(7, 15, 30, 60, 90)

private fun Context.viewxPrefs() = getSharedPreferences("viewx", 0)

/** The last Viewx report this process saw. */
object ViewxMemory { var report: VxReport? = null }

@Composable
fun RankingScreen() {
    val app = LocalApp.current
    val api = LocalApi.current
    val sheets = LocalSheets.current
    val prefs = LocalContext.current.viewxPrefs()
    var days by rememberSaveable { mutableIntStateOf(prefs.getInt("days", 30)) }
    var cost by rememberSaveable { mutableStateOf(prefs.getFloat("cost", 0f).toDouble()) }
    val context = LocalContext.current
    // Kept across tab switches and app starts: the tab draws the last report at once and refreshes underneath.
    var report by remember { mutableStateOf(ViewxMemory.report) }
    LaunchedEffect(api) { if (report == null) Store.read(context, api.base.toString(), "viewx", VxReport.serializer())?.let { if (report == null) report = it } }
    var problem by remember { mutableStateOf<String?>(null) }
    var syncing by remember { mutableStateOf(false) }
    var part by rememberSaveable { mutableStateOf(prefs.getString("part", "overview")!!) }
    var gainDays by rememberSaveable { mutableIntStateOf(prefs.getInt("gainDays", 7)) }
    var search by rememberSaveable { mutableStateOf("") }

    suspend fun load() {
        app.attempt(onError = { problem = it }) { api.viewx(days, cost, gainDays) }?.let {
            report = it; problem = null; ViewxMemory.report = it
            Store.write(context, api.base.toString(), "viewx", VxReport.serializer(), it)
        }
    }
    // Viewx is read on the server every few hours; this only follows the latest snapshot.
    WhileVisible(Triple(days, cost, gainDays), 60_000) { load() }

    fun sync() {
        syncing = true
        app.act { try { api.syncViewx().let { if (it.authExpired) app.tell("A Viewx pede para você entrar de novo.", bad = true) }; load() } finally { syncing = false } }
    }
    fun settings() = sheets.show("Viewx") {
        ViewxSettings(report?.status ?: VxStatus(), cost) { newCost ->
            cost = newCost
            prefs.edit { putFloat("cost", newCost.toFloat()) }
        }
    }

    Column(
        Modifier.fillMaxSize().fadeTop(statusBarHeight()).verticalScroll(rememberScrollState()).padding(screenPadding()), Arrangement.spacedBy(12.dp),
    ) {
        LargeTitle("Viewx") {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                LumiPill()
                if (report?.status?.connected == true || report?.data != null) {
                    if (syncing || report?.status?.syncing == true) Box(Modifier.size(48.dp), Alignment.Center) { Spinner() }
                    else RoundButton(Icons.Retry, "Ler a Viewx agora") { sync() }
                }
                RoundButton(Icons.Settings, "Ajustes da Viewx") { settings() }
            }
        }
        val r = report
        if (r == null) { Loading(problem) { app.act { load() } }; return@Column }
        problem?.let { Status("Mostrando o que havia antes. $it", Ink.Warn, Modifier.padding(horizontal = 6.dp), lines = 4) }
        if (r.status.authExpired || r.status.lastError != null) Status(r.status.lastError ?: "A Viewx pede para você entrar de novo.", Ink.Bad, Modifier.padding(horizontal = 6.dp), lines = 3)

        if (r.data == null) {
            Empty(
                Icons.Trophy, if (r.status.connected) "Lendo a Viewx…" else "Conectar a Viewx",
                if (r.status.connected) "A primeira leitura da sua conta leva alguns segundos." else "Entre com sua conta da Viewx para acompanhar rankings, ganhos e previsões aqui. O login fica no seu servidor.",
            ) {
                Spacer(Modifier.height(8.dp))
                if (r.status.connected) GlassButton("Ler agora", look = Look.Solid, icon = Icons.Retry, busy = syncing) { sync() }
                else GlassButton("Conectar", look = Look.Solid, icon = Icons.Trophy) { settings() }
            }
            return@Column
        }
        val f = r.forecast
        val i = r.insights
        ViewxTabs(part) { part = it; prefs.edit { putString("part", it) } }
        fun person(name: String) = sheets.show("@$name") { ClipperSheet(name, gainDays, r.data) { app.act { load() } } }
        if (part == "campaigns" || part == "rankings") Field(
            search, if (part == "campaigns") "Buscar campanhas" else "Buscar clipadores ou campanhas", hint = "Nome, @usuário ou #hashtag",
        ) { search = it }

        when (part) {
            "campaigns" -> CampaignsPart(r.data, f, i, search) { goTo -> part = goTo; prefs.edit { putString("part", goTo) } }
            "rankings" -> RankingsPart(r.data, i, gainDays, search, ::person) { gainDays = it; prefs.edit { putInt("gainDays", it) } }
            "posts" -> PostsPart(r.data)
            "money" -> MoneyPart(r.data, i?.money ?: VxMoney())
            "simulate" -> SimulatePart(r.data, i, days)
            "goals" -> GoalsPart(r.data, i) { app.act { load() } }
            else -> {
                // Money first, then what to do, then the campaigns, then the long-range charts.
                r.data.account?.let { Balance(it) } ?: Tag("Só dados públicos: conecte sua conta para ver posições e ganhos", Ink.Warn, onClick = ::settings)
                Segments(Windows.map { it to "$it d" }, days) { days = it; prefs.edit { putInt("days", it) } }
                if (f != null) Board {
                    Profit(f)
                    i?.let { Group { NextSteps(it, r.data) { part = "campaigns"; prefs.edit { putString("part", "campaigns") } } } }
                    i?.progress?.takeIf { it.isNotEmpty() }?.let { goals -> Group {
                        SectionTitle("Metas")
                        goals.forEach { GoalCard(it) }
                    } }
                    i?.split?.takeIf { it.parts.isNotEmpty() && it.viewsPerDay > 0 }?.let { s -> Group { SectionTitle("Onde pôr suas views"); SplitCard(s, r.data) } }
                    if (i != null) Group { SectionTitle("Quem você acompanha"); Following(i.clippers, gainDays, ::person) { part = "rankings"; prefs.edit { putString("part", "rankings") } } }
                    if (f.campaigns.isNotEmpty()) SectionTitle("Suas campanhas", Modifier.full())
                    f.campaigns.forEach { o ->
                        val campaign = r.data.campaigns.find { it.id == o.campaignId }
                        Outlook(o, campaign) { sheets.show(campaign?.shortName ?: o.name) { Leaderboard(o, campaign, r.data.boards[o.campaignId]) } }
                    }
                    Group {
                    SectionTitle("Ganhos, próximos ${f.horizonDays} dias")
                    Chart(
                        f.earnings.map { ChartPoint(it.date, it.earned, it.low, it.base, it.high) }, ::brl, Modifier.fillMaxWidth().glass().padding(16.dp),
                        "Ganhos até agora e a faixa da previsão",
                    )
                    }
                    Group {
                    SectionTitle("Views por dia")
                    Column(Modifier.fillMaxWidth().glass().padding(16.dp), Arrangement.spacedBy(10.dp)) {
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Figure("Próximos ${f.horizonDays} dias", compact(f.viewsTotal.base), "${compact(f.viewsTotal.low)} – ${compact(f.viewsTotal.high)}")
                            Figure("Por dia (7 d)", compact(i?.stats?.viewsPerDay7 ?: 0.0), i?.stats?.let { "${compact(it.viewsPerPost30)} por post" })
                            Figure("Posts por dia", i?.stats?.postsPerDay30?.let { String.format(java.util.Locale.forLanguageTag("pt-BR"), "%.1f", it) } ?: "—", "últimos 30 d")
                        }
                        Chart(f.views.map { ChartPoint(it.date, it.views, it.low, it.base, it.high) }, ::compact, Modifier.fillMaxWidth(), "Views por dia e a faixa da previsão")
                        i?.stats?.byPlatform30?.takeIf { it.isNotEmpty() }?.let { PlatformBars(it) }
                    }
                    }
                    f.notes.forEach { Status(it, Ink.Tertiary, Modifier.padding(horizontal = 6.dp), lines = 4) }
                }
            }
        }
        r.takenAt?.let { Text("Lido da Viewx ${Instant.parse(it).dayAndTime()}", Modifier.padding(horizontal = 20.dp), style = Type.Footnote, color = Ink.Tertiary) }
    }
}

@Composable
internal fun RowScope.Figure(label: String, value: String, range: String?, color: Color = Ink.Primary) {
    // Each figure takes an equal share of the row; the value shrinks to fit rather than being cut.
    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(label, style = Type.Footnote, color = Ink.Secondary, maxLines = 2)
        BasicText(
            value, style = Type.Title.copy(color = color), maxLines = 1,
            autoSize = TextAutoSize.StepBased(minFontSize = 12.sp, maxFontSize = Type.Title.fontSize),
        )
        range?.let { Text(it, style = Type.Caption, color = Ink.Tertiary, maxLines = 2) }
    }
}

@Composable
internal fun Balance(a: VxAccount) {
    Row(Modifier.fillMaxWidth().glass().padding(18.dp), Arrangement.spacedBy(12.dp)) {
        Figure("Disponível", brl(a.balance.available), a.balance.minimumWithdrawal?.let { "Saque a partir de ${brl(it)}" }, Ink.Good)
        Figure("A receber", brl(a.balance.incoming), null)
        Figure("Pago", brl(a.balance.paid), "@${a.user.username}")
    }
}

@Composable
private fun Profit(f: VxForecast) {
    val accent = LocalAccent.current
    Column(Modifier.fillMaxWidth().glass().padding(18.dp), Arrangement.spacedBy(6.dp)) {
        Text("Lucro previsto até ${LocalDate.parse(f.to).format(ptBr("d MMM"))}", style = Type.Subhead, color = Ink.Secondary)
        Text(brl(f.profit.base), style = Type.Large, color = if (f.profit.base >= 0) accent.light else Ink.Bad)
        Text("Entre ${brl(f.profit.low)} e ${brl(f.profit.high)}", style = Type.Footnote, color = Ink.Tertiary)
        Row(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Figure("Prêmios", brl(f.revenue.base), null)
            Figure("Custos", brl(f.cost), null)
            Figure("Últimos 30 d", "${brl(f.recentPerDay)}/dia", null)
        }
    }
}

@Composable
private fun Outlook(o: VxOutlook, c: VxCampaign?, onOpen: () -> Unit) {
    val accent = LocalAccent.current
    Column(Modifier.fillMaxWidth().pressable(label = "Abrir ranking") { onOpen() }.glass().padding(18.dp), Arrangement.spacedBy(8.dp)) {
        CampaignHead(c?.image, c?.shortName ?: o.name, if (o.prizeNow > 0) "${brl(o.prizeNow)} nesta posição agora" else "Fora dos prêmios agora") {
            Text(o.position?.let { "#$it" } ?: "—", style = Type.Title, color = accent.light)
        }
        Status(
            "${count(o.daysLeft, "dia")} restantes · ${compact(o.views)} views · ${compact(o.pace)}/dia",
            if (o.daysLeft <= 3) Ink.Warn else accent.color,
        )
        Row(Modifier.fillMaxWidth().well().padding(14.dp), Arrangement.spacedBy(12.dp)) {
            Figure("Termina em", o.base.position?.let { "#$it" } ?: "—", "#${o.high.position ?: "?"} – #${o.low.position ?: "?"}")
            Figure("Prêmio", brl(o.base.prize), "${brl(o.low.prize)} – ${brl(o.high.prize)}", if (o.base.prize > 0) Ink.Good else Ink.Primary)
            Figure("Views", compact(o.base.views), null)
        }
        o.nextGoal?.let { g ->
            Text(
                "+${compact(g.views)} views (${compact(g.perDay)}/dia) para o #${g.position}, ${brl(g.prize)}",
                style = Type.Footnote, color = Ink.Secondary,
            )
        }
        if (!o.endsInWindow) Text("Termina depois deste período: o prêmio não entra no lucro acima.", style = Type.Caption, color = Ink.Tertiary)
    }
}

@Composable
internal fun ColumnScope.Leaderboard(o: VxOutlook, c: VxCampaign?, board: VxBoard?) {
    val links = LocalUriHandler.current
    val me = board?.me
    Column(Modifier.fillMaxWidth().well().padding(horizontal = 16.dp, vertical = 8.dp)) {
        val rows = board?.rows.orEmpty().take(30)
        rows.forEach { BoardRow(it, it.userId == me?.userId && me != null, c) }
        if (me != null && rows.none { it.userId == me.userId }) {
            Text("…", Modifier.padding(vertical = 4.dp), color = Ink.Tertiary)
            BoardRow(me, true, c)
        }
        if (rows.isEmpty()) Text("Nenhum ranking lido ainda.", Modifier.padding(vertical = 12.dp), color = Ink.Tertiary)
    }
    Text(
        when (o.paceSource) {
            "history" -> "Os ritmos vêm das últimas leituras."
            "viewsGained" -> "Os ritmos usam o ganho diário da Viewx até haver mais leituras."
            else -> "Seu ritmo nesta campanha é estimado pelas suas views diárias."
        },
        Modifier.padding(horizontal = 4.dp), style = Type.Footnote, color = Ink.Tertiary,
    )
    c?.let { GlassButton("Abrir na Viewx", Modifier.fillMaxWidth(), Look.Solid, Icons.External) { runCatching { links.openUri("https://viewx.com.br/campanhas/${it.slug}") } } }
}

@Composable
internal fun BoardRow(row: VxRow, mine: Boolean, c: VxCampaign?) {
    val accent = LocalAccent.current
    val prize = c?.prizes?.find { it.position == row.position }?.amount
    Row(
        Modifier.fillMaxWidth().clip(Shapes.Small).background(if (mine) accent.soft else Color.Transparent).padding(vertical = 9.dp, horizontal = 6.dp),
        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
    ) {
        Text("${row.position}", Modifier.widthIn(min = 26.dp), style = Type.Subhead, color = if (mine) accent.light else Ink.Secondary)
        Avatar(row.avatar, row.username, mine)
        Column(Modifier.weight(1f)) {
            Text("@${row.username}", style = Type.Subhead, maxLines = 1, overflow = TextOverflow.Ellipsis, color = if (mine) accent.light else Ink.Primary)
            Text("${compact(row.totalViews)} views" + (row.viewsGained?.let { " · +${compact(it)}" } ?: "") + (row.posts?.let { " · ${whole(it)} posts" } ?: ""), style = Type.Caption, color = Ink.Tertiary)
        }
        prize?.let { Text(brl(it), style = Type.Footnote, color = Ink.Good) }
    }
}

// --- The chart ------------------------------------------------------------------

class ChartPoint(val date: String, val observed: Double?, val low: Double?, val base: Double?, val high: Double?)

/**
 * What happened as a solid line, the forecast as a dashed line inside its shaded range, and a mark for today.
 */
@Composable
fun Chart(points: List<ChartPoint>, label: (Double) -> String, modifier: Modifier = Modifier, description: String) {
    val accent = LocalAccent.current
    if (points.size < 2) { Text("Dados insuficientes ainda.", modifier, style = Type.Footnote, color = Ink.Tertiary); return }
    val top = points.maxOf { maxOf(it.observed ?: 0.0, it.high ?: 0.0) }.coerceAtLeast(1.0)
    val today = points.indexOfLast { it.observed != null }.coerceAtLeast(0)
    Column(modifier.semantics { contentDescription = description }, Arrangement.spacedBy(6.dp)) {
        Text(label(top), style = Type.Caption, color = Ink.Tertiary)
        val drawn = grown()
        Canvas(Modifier.fillMaxWidth().height(150.dp).drawnTo(drawn)) {
            val w = size.width
            val h = size.height
            fun x(i: Int) = w * i / (points.size - 1)
            fun y(v: Double) = (h - (v / top * h)).toFloat()
            for (k in 0..3) drawLine(Color.White.copy(alpha = 0.06f), Offset(0f, h * k / 3), Offset(w, h * k / 3), 1f)

            val band = Path()
            val future = points.indices.filter { points[it].high != null && points[it].low != null }
            if (future.size > 1) {
                future.forEachIndexed { n, i -> if (n == 0) band.moveTo(x(i), y(points[i].high!!)) else band.lineTo(x(i), y(points[i].high!!)) }
                future.reversed().forEach { i -> band.lineTo(x(i), y(points[i].low!!)) }
                band.close()
                drawPath(band, accent.color.copy(alpha = 0.18f))
                val base = Path()
                future.forEachIndexed { n, i -> if (n == 0) base.moveTo(x(i), y(points[i].base!!)) else base.lineTo(x(i), y(points[i].base!!)) }
                drawPath(base, accent.color, style = Stroke(2.5.dp.toPx(), cap = StrokeCap.Round, pathEffect = PathEffect.dashPathEffect(floatArrayOf(10f, 8f))))
            }
            val seen = points.indices.filter { points[it].observed != null }
            if (seen.size > 1) {
                val line = Path()
                seen.forEachIndexed { n, i -> if (n == 0) line.moveTo(x(i), y(points[i].observed!!)) else line.lineTo(x(i), y(points[i].observed!!)) }
                drawPath(line, accent.light, style = Stroke(2.5.dp.toPx(), cap = StrokeCap.Round))
            }
            drawLine(Color.White.copy(alpha = 0.35f), Offset(x(today), 0f), Offset(x(today), h), 1.5f, pathEffect = PathEffect.dashPathEffect(floatArrayOf(4f, 6f)))
        }
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
            fun short(d: String) = runCatching { LocalDate.parse(d).format(ptBr("d MMM")) }.getOrDefault(d)
            // Today can be either end: a forecast starts there, a history stops there.
            Text(if (today == 0) "Hoje" else short(points.first().date), style = Type.Caption, color = Ink.Tertiary)
            if (today in 1 until points.lastIndex) Text("Hoje", style = Type.Caption, color = Ink.Secondary)
            Text(short(points.last().date), style = Type.Caption, color = Ink.Tertiary)
        }
    }
}

// --- Connecting -----------------------------------------------------------------

@Composable
private fun ColumnScope.ViewxSettings(status: VxStatus, cost: Double, onCost: (Double) -> Unit) {
    val app = LocalApp.current
    val api = LocalApi.current
    val sheets = LocalSheets.current
    var byCookie by remember { mutableStateOf(false) }
    var email by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var codeSent by remember { mutableStateOf(false) }
    var cookie by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var costText by remember { mutableStateOf(if (cost > 0) whole(cost) else "") }

    if (status.connected) {
        Column(Modifier.fillMaxWidth().well().padding(18.dp), Arrangement.spacedBy(6.dp)) {
            Status(if (status.authExpired) "Sessão expirada" else "Conectado" + (status.username?.let { " como @$it" } ?: ""), if (status.authExpired) Ink.Bad else Ink.Good)
            Text(
                "Cada leitura mantém a sessão viva. Se expirar, entre de novo com um novo código.",
                style = Type.Footnote, color = Ink.Secondary,
            )
        }
        Text("Ler a Viewx a cada", Modifier.padding(start = 4.dp, top = 4.dp), style = Type.Footnote, color = Ink.Secondary)
        Segments(listOf(1 to "1 h", 3 to "3 h", 6 to "6 h", 12 to "12 h", 24 to "24 h"), status.intervalHours) { h -> app.act("Lendo a Viewx a cada $h h") { api.viewxInterval(h) } }
    }
    if (!status.connected || status.authExpired) {
        Segments(listOf(false to "E-mail", true to "Cookie do navegador"), byCookie) { byCookie = it }
        if (byCookie) {
            Field(cookie, "Cookie", hint = "__Secure-viral.session_token=…", lines = 3) { cookie = it }
            Text("Num computador logado na viewx.com.br, copie o cabeçalho Cookie de uma requisição na aba Rede do navegador.", style = Type.Footnote, color = Ink.Tertiary)
        } else {
            Field(email, "E-mail", keyboard = KeyboardOptions(keyboardType = KeyboardType.Email)) { email = it; codeSent = false }
            if (codeSent) {
                Field(code, "Código do e-mail", keyboard = KeyboardOptions(keyboardType = KeyboardType.Number)) { code = it.trim() }
                Text("A Viewx mandou um código de acesso para $email.", style = Type.Footnote, color = Ink.Tertiary)
            }
        }
        if (!byCookie && !codeSent) {
            GlassButton("Me mande um código", Modifier.fillMaxWidth(), Look.Solid, Icons.Send, busy = busy, enabled = email.isNotBlank()) {
                busy = true
                app.act("Código enviado. Veja seu e-mail.") {
                    try {
                        api.viewxCode(email.trim())
                        codeSent = true
                    } finally { busy = false }
                }
            }
        } else {
            GlassButton(
                "Conectar a Viewx", Modifier.fillMaxWidth(), Look.Solid, Icons.Trophy, busy = busy,
                enabled = if (byCookie) cookie.isNotBlank() else code.isNotBlank(),
            ) {
                busy = true
                app.act("Viewx conectada. Lendo sua conta…") {
                    try {
                        api.connectViewx(if (byCookie) VxConnectBody(cookie = cookie) else VxConnectBody(email = email.trim(), code = code))
                        sheets.hide()
                    } finally { busy = false; code = "" }
                }
            }
            if (!byCookie) GlassButton("Mandar novo código", Modifier.fillMaxWidth(), Look.Glass, Icons.Retry, enabled = !busy) {
                app.act("Novo código enviado.") { api.viewxCode(email.trim()); code = "" }
            }
        }
        Text("A sessão vai para o seu servidor ClipForge, que a guarda criptografada e fala com a Viewx. Fora isso, ela nunca sai do seu servidor.", style = Type.Footnote, color = Ink.Tertiary)
    }
    Field(costText, "Custos mensais (R$)", hint = "Luz, IA, ferramentas…", keyboard = KeyboardOptions(keyboardType = KeyboardType.Number)) {
        costText = it.filter { c -> c.isDigit() }
        onCost(costText.toDoubleOrNull() ?: 0.0)
    }
    if (status.connected) GlassButton("Desconectar a Viewx", Modifier.fillMaxWidth(), Look.Danger, Icons.SignOut) {
        sheets.confirm("Desconectar a Viewx?", "A sessão é apagada do seu servidor. As leituras já feitas ficam.", "Desconectar", Look.Danger) {
            app.act("Viewx desconectada") { api.disconnectViewx() }
        }
    }
}
