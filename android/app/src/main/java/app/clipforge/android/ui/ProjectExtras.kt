/** What a project holds beside its clips: the live it came from, what was said, what the AI understood, and clips joined into one. */
package app.clipforge.android.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.clipforge.android.data.*
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonObject

// --- Order and kinds --------------------------------------------------------

/** The same three orders and kinds as the site's grid (src/lib/clip-order.ts). */
internal fun List<Clip>.ordered(by: String, kind: String?): List<Clip> {
    val shown = if (kind == null) this else filter { (it.momentKind ?: "other") == kind }
    return when (by) {
        "score" -> shown.sortedWith(compareByDescending<Clip> { it.score?.total ?: -1.0 }.thenBy { it.index })
        "time" -> shown.sortedWith(compareBy({ it.start }, { it.index }))
        else -> shown.sortedBy { it.index }
    }
}

@Composable
internal fun ClipOrder(clips: List<Clip>, kinds: List<JsonObject>, sort: String, kind: String?, onSort: (String) -> Unit, onKind: (String?) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Segments(listOf("rank" to "Melhores", "score" to "Nota", "time" to "Ordem do vídeo"), sort) { onSort(it) }
        val present = clips.groupingBy { it.momentKind ?: "other" }.eachCount().toList().sortedByDescending { it.second }
        if (present.size > 1) ChipRow {
            Chip("Todos", kind == null) { onKind(null) }
            present.forEach { (k, n) -> Chip("${kinds.find { it.str("key") == k }.str("label") ?: "Outro"} $n", kind == k) { onKind(if (kind == k) null else k) } }
        }
    }
}

fun SheetHost.momentGuide(kinds: List<JsonObject>) = show("Momentos ideais para cortar") {
    Say("Todo clipe bom é um destes. A IA julga por esta lista e diz qual tipo viu.")
    kinds.forEach { KindWords(it) }
}

/** A video in a sheet. */
fun SheetHost.watch(title: String, footage: Footage, poster: String? = null) = show(title) {
    val player = rememberClipPlayer(remember(footage) { footage })
    LaunchedEffect(player) { player?.exo?.play() }
    PlayerPane(player, poster, Modifier.fillMaxWidth().aspectRatio((player?.aspect ?: (16f / 9)).coerceIn(0.7f, 2.2f)))
}

// --- Transcript -------------------------------------------------------------

@Stable
internal class Spoken(private val api: Api, private val project: String) {
    var rows by mutableStateOf<List<JsonObject>?>(null); private set
    var about by mutableStateOf<JsonObject?>(null); private set
    var total by mutableIntStateOf(0); private set
    var query by mutableStateOf("")
    var busy by mutableStateOf(false); private set
    var problem by mutableStateOf<String?>(null)

    suspend fun load(more: Boolean = false) {
        busy = true
        try {
            val from = if (more) rows.orEmpty().size else 0
            val words = query.trim()
            val q = if (words.isEmpty()) "" else "&q=${java.net.URLEncoder.encode(words, "UTF-8")}"
            val answer = api.read("projects/$project/transcript?offset=$from&limit=200$q")
            about = answer.obj("transcript")
            total = answer.num("total")?.toInt() ?: 0
            rows = (if (more) rows.orEmpty() else emptyList()) + answer.list("segments")
            problem = null
        } finally { busy = false }
    }
}

/** Every line that was said. A tap offers to cut from there. */
internal fun LazyGridScope.transcript(s: Spoken, label: String, onMore: () -> Unit, onPick: (JsonObject) -> Unit) {
    fun wide(key: String, content: @Composable () -> Unit) = item(key, { GridItemSpan(maxLineSpan) }) { content() }
    wide("said-head") {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Field(s.query, "Buscar na transcrição", hint = "Uma palavra ou frase") { s.query = it.take(200) }
            s.about?.let { a ->
                Say("$label · ${a.str("provider")} · ${Math.round((a.num("confidence") ?: 0.0) * 100)}% de certeza · ${count(s.total, "trecho")}")
                val voices = a.list("speakers")
                if (voices.size > 1) ChipRow { voices.forEach { v -> Status("${v.str("label")} ${clock(v.num("totalSpeakingSec") ?: 0.0)}", hexColor(v.str("color"))) } }
            }
        }
    }
    val rows = s.rows
    if (rows == null) { wide("said-load") { Loading(s.problem, retry = onMore) }; return }
    if (rows.isEmpty()) { wide("said-none") { Empty(Icons.Search, "Nenhum trecho assim", "Tente outra palavra.") }; return }
    items(rows, { "said-${it.num("index")}" }, { GridItemSpan(maxLineSpan) }) { row ->
        Row(Modifier.fillMaxWidth().pressable(label = row.str("text"), sink = 0.99f) { onPick(row) }.padding(horizontal = 6.dp), Arrangement.spacedBy(12.dp)) {
            Text(clock(row.num("start") ?: 0.0), Modifier.width(52.dp), style = Type.Footnote, color = row.obj("speaker").str("color")?.let(::hexColor) ?: Ink.Tertiary)
            Text(row.str("text").orEmpty(), Modifier.weight(1f), style = Type.Subhead)
        }
    }
    if (rows.size < s.total) wide("said-more") { GlassButton("Mostrar mais, faltam ${s.total - rows.size}", Modifier.fillMaxWidth(), enabled = !s.busy, busy = s.busy, onClick = onMore) }
}

// --- What the AI understood -------------------------------------------------

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun BriefPanel(brief: JsonObject) = Panel("O que a IA entendeu") {
    Text(brief.str("summary").orEmpty(), style = Type.Body)
    Say("Lido uma vez da transcrição inteira, antes de cortar. Todo clipe foi julgado com isto ao lado.")
    @Composable fun part(name: String, lines: List<String>) { if (lines.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(4.dp)) { Text(name, style = Type.Caption, color = LocalAccent.current.light); lines.forEach { Text(it, style = Type.Subhead) } } }
    part("Tom", listOfNotNull(brief.str("tone")?.ifBlank { null }))
    part("Público", listOfNotNull(brief.str("audience")?.ifBlank { null }))
    val topics = brief.words("topics")
    if (topics.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text("Assuntos", style = Type.Caption, color = LocalAccent.current.light)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) { topics.forEach { Tag(it, Ink.Secondary) } }
    }
    part("Quem fala", brief.list("speakers").map { "${it.str("id")}: ${it.str("role")}" })
    part("Piadas que voltam", brief.words("callbacks"))
    part("Deixado de fora de propósito", brief.words("skip"))
}

// --- Montages ---------------------------------------------------------------

@Composable
internal fun MontagesPanel(project: String, clips: List<Clip>) {
    val app = LocalApp.current
    val api = LocalApi.current
    val sheets = LocalSheets.current
    val context = LocalContext.current
    var list by remember(project) { mutableStateOf<List<JsonObject>?>(null) }
    suspend fun load() { app.attempt { list = api.read("projects/$project/montages").list("montages") } }
    fun JsonObject.busy() = str("status") in setOf("PENDING", "RUNNING")
    val working = list.orEmpty().any { it.busy() }
    WhileVisible(project, if (working) 2_500 else 30_000) { load() }
    val ready = clips.count { it.render?.file != null }
    val all = list.orEmpty()
    if (all.isEmpty() && ready < 2) return
    Panel("Compilações", { if (ready >= 2) GlassButton("Juntar clipes", icon = Icons.Plus) { sheets.show("Juntar clipes") { JoinSheet(project, clips) { app.act { load() } } } } }) {
        if (all.isEmpty()) Say("Junte clipes já renderizados num vídeo só.")
        all.forEach { m ->
            val name = m.str("name").orEmpty()
            val url = m.str("url")?.let(api::absolute)
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                if (m.busy()) Ring(((m.num("progress") ?: 0.0) / 100).toFloat(), 42.dp, 4.dp) { Text("${m.num("progress")?.toInt() ?: 0}%", style = Type.Caption) }
                else RoundButton(Icons.Play, "Assistir $name", size = 42.dp) { if (url != null && m.str("status") == "COMPLETED") sheets.watch(name, Footage(url)) }
                Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
                    Text(name, style = Type.Subhead, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (m.str("status") == "FAILED") Text(m.str("errorMessage") ?: "Falhou", style = Type.Footnote, color = Ink.Bad)
                    else Text(listOfNotNull("${m.words("clipIds").size} clipes", m.str("aspectRatio"), m.num("durationSec")?.takeIf { it > 0 }?.let(::clock)).joinToString(" · "), style = Type.Footnote, color = Ink.Tertiary)
                }
                if (url != null && m.str("status") == "COMPLETED") RoundButton(Icons.Download, "Baixar $name", size = 42.dp) { saveVideo(context, api, url, name); app.tell("Baixando para a galeria") }
                if (!m.busy()) RoundButton(Icons.Trash, "Apagar $name", size = 42.dp) {
                    sheets.confirm("Apagar “$name”?", "Só a compilação some. Os clipes ficam.", "Apagar", Look.Danger) { app.act("Apagada") { api.change("DELETE", "montages/${m.str("id")}"); load() } }
                }
            }
        }
    }
}

@Composable
private fun JoinSheet(project: String, clips: List<Clip>, onMade: () -> Unit) {
    val app = LocalApp.current
    val api = LocalApi.current
    val sheets = LocalSheets.current
    val sorted = remember { clips.sortedBy { it.index } }
    // In the order they were ticked, which is the order they play in.
    var chosen by remember { mutableStateOf(sorted.filter { it.render?.file != null }.map { it.id }.take(30)) }
    var fade by remember { mutableStateOf("fade") }
    var name by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val by = remember { clips.associateBy { it.id } }
    val total = (chosen.sumOf { by[it]?.durationSec ?: 0.0 } - if (fade == "fade") 0.4 * (chosen.size - 1).coerceAtLeast(0) else 0.0).coerceAtLeast(0.0)
    Say("Vira um vídeo só, igual aos renders: legenda, enquadramento e música.")
    fun shift(i: Int, d: Int) { chosen = chosen.toMutableList().apply { add(i + d, removeAt(i)) } }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        chosen.forEachIndexed { i, id ->
            val c = by[id] ?: return@forEachIndexed
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                Text("${i + 1}", Modifier.width(22.dp), style = Type.Headline, color = LocalAccent.current.light)
                Text(c.title, Modifier.weight(1f), style = Type.Subhead, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(clock(c.durationSec), style = Type.Footnote, color = Ink.Tertiary)
                if (i > 0) RoundButton(Icons.Up, "Subir ${c.title}", size = 38.dp) { shift(i, -1) }
                if (i < chosen.lastIndex) RoundButton(Icons.Down, "Descer ${c.title}", size = 38.dp) { shift(i, 1) }
                RoundButton(Icons.Close, "Tirar ${c.title}", size = 38.dp) { chosen = chosen - id }
            }
        }
        sorted.filter { it.id !in chosen }.forEach { c ->
            val ok = c.render?.file != null
            ActionRow(Icons.Plus, c.title, if (ok) clock(c.durationSec) else "Sem render", enabled = ok && chosen.size < 30) { chosen = chosen + c.id }
        }
    }
    Field(name, "Nome", hint = "Compilação de ${chosen.size} clipes", keyboard = Sentences) { name = it.take(120) }
    Segments(listOf("fade" to "Transição suave", "cut" to "Corte seco"), fade) { fade = it }
    GlassButton("Juntar ${count(chosen.size, "clipe")}, ${clock(total)}", Modifier.fillMaxWidth(), Look.Solid, enabled = chosen.size >= 2 && !busy, busy = busy) {
        busy = true
        app.act("Juntando. O vídeo aparece no projeto") {
            try { api.change("POST", "projects/$project/montages", jsonOf("clipIds" to chosen, "transition" to fade).with("name" to name.trim().ifEmpty { null })); sheets.hide(); onMade() } finally { busy = false }
        }
    }
}

// --- The live ---------------------------------------------------------------

/** How much each point of a live was worth, where the clips came from, and a clip made anywhere on it. */
@Composable
internal fun LivePanel(project: String, live: JsonObject, onMade: suspend () -> Unit) {
    val app = LocalApp.current
    val api = LocalApi.current
    val nav = LocalNav.current
    val accent = LocalAccent.current
    val go = openLink()
    val length = live.num("durationSec") ?: 0.0
    val chart = live.obj("chart")
    val clips = live.list("clips")
    val ready = live.list("sections").isNotEmpty() && chart != null
    val where = if (live.str("platform") == "kick") "Kick" else "Twitch"
    fun link(sec: Double): String {
        val url = live.str("url").orEmpty()
        if (live.str("platform") != "twitch") return url
        val s = sec.toLong()
        return url + (if ('?' in url) "&" else "?") + "t=${s / 3600}h${s / 60 % 60}m${s % 60}s"
    }
    var line by remember { mutableStateOf("hype") }
    var picked by remember { mutableStateOf<Double?>(null) }
    var making by remember { mutableStateOf<Double?>(null) }
    var progress by remember { mutableDoubleStateOf(0.0) }
    fun make(at: Double, moment: String? = null) {
        if (making != null) return
        making = at
        progress = 0.0
        app.act("Clipe da live adicionado") {
            try {
                val job = api.change("POST", "projects/$project/stream-clip", jsonOf("vodTime" to at).with("momentId" to moment)).str("jobId")!!
                api.follow(job) { progress = it }
                picked = null
                onMade()
            } finally { making = null }
        }
    }

    Panel("Live${live.str("channel")?.let { " de $it" }.orEmpty()}", { RoundButton(Icons.External, "Abrir a live", size = 40.dp) { go(live.str("url").orEmpty()) } }) {
        val chat = live.obj("chat")
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
            Stat("Duração", clock(length), Modifier.weight(1f))
            Stat(if (chat == null || chat.flag("available") == true) "Mensagens" else "Sem chat", if (chat.flag("available") == true) short(chat.num("messages") ?: 0.0) else "–", Modifier.weight(1f))
            Stat(if (live.str("mode") == "long") "Trechos" else "Momentos", "${live.list("moments").size}", Modifier.weight(1f))
        }
        val lines = listOf("hype" to "Tudo junto", "chat" to "Chat", "watch" to "IA").filter { (k, _) -> k == "hype" || chart.numbers(k).any { it > 0 } }
        val values = chart.numbers(line)
        if (values.size < 2) { Say("O gráfico aparece quando a live tiver sido lida."); return@Panel }
        if (lines.size > 1) Segments(lines, line) { line = it }
        Say(when (line) { "chat" -> "Mensagens do chat por segundo."; "watch" -> "Quanto a IA pararia para clipar em cada ponto, enquanto assistia."; else -> "Quanto cada ponto vale um clipe: chat, voz, tela, a IA e clipes de quem assistiu." })
        val top = values.max().coerceAtLeast(0.001)
        Canvas(
            Modifier.fillMaxWidth().height(150.dp).semantics { contentDescription = "Gráfico da live" }
                .pointerInput(ready, length) { if (ready) detectTapGestures { picked = (it.x / size.width * length).coerceIn(0.0, length) } },
        ) {
            val step = (chart.num("binSec") ?: 1.0) / length * size.width
            clips.forEach { c ->
                val a = ((c.num("vodStart") ?: 0.0) / length * size.width).toFloat()
                val b = ((c.num("vodEnd") ?: 0.0) / length * size.width).toFloat()
                // A few seconds of eight hours: give it a width that shows.
                drawRect(Color.White.copy(alpha = 0.22f), Offset(a, 0f), Size((b - a).coerceAtLeast(3.dp.toPx()), size.height))
            }
            val path = Path()
            values.forEachIndexed { i, v -> val y = size.height - (v / top * size.height * 0.94).toFloat(); if (i == 0) path.moveTo(0f, y) else path.lineTo((i * step).toFloat(), y) }
            drawPath(path, accent.color, style = Stroke(2.dp.toPx()))
            path.lineTo(((values.size - 1) * step).toFloat(), size.height); path.lineTo(0f, size.height); path.close()
            drawPath(path, accent.color.copy(alpha = 0.16f))
            (making ?: picked)?.let { val x = (it / length * size.width).toFloat(); drawLine(Color.White, Offset(x, 0f), Offset(x, size.height), 1.5.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(10f, 8f))) }
        }
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) { listOf(0.0, length / 2, length).forEach { Text(clock(it), style = Type.Caption, color = Ink.Tertiary) } }
        Strip("Mapa da live", length, live.list("activities"), "name")
        Strip("Capítulos", length, live.list("chapters"), "title")
        val at = picked
        when {
            making != null -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { Status("Clipando em ${clock(making!!)}", Ink.Cyan); Bar(progress, Ink.Cyan) }
            at != null -> Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                GlassButton("Clipar em ${clock(at)}", Modifier.weight(1f), Look.Solid, Icons.Scissors) { make(at) }
                RoundButton(Icons.External, "Ver na $where", size = 46.dp) { go(link(at)) }
            }
            ready -> Say("Toque no gráfico para clipar aquele ponto da live.")
        }
        var all by remember { mutableStateOf(false) }
        val moments = live.list("moments").sortedBy { it.num("peak") ?: 0.0 }
        (if (all) moments else moments.take(3)).forEach { m ->
            val peak = m.num("peak") ?: 0.0
            val clip = clips.find { peak >= (it.num("vodStart") ?: 0.0) - 1 && peak <= (it.num("vodEnd") ?: 0.0) + 1 }
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Text(clock(peak), Modifier.width(56.dp).pressable(label = "Ver na live") { go(link(m.num("start") ?: peak)) }, style = Type.Footnote, color = accent.light)
                Column(Modifier.weight(1f)) {
                    Text((if (m.flag("userAdded") == true) "Adicionado por você, " else "") + m.words("why").joinToString(", ").ifEmpty { "movimento da live" }, style = Type.Subhead, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    m.words("chatSample").firstOrNull()?.let { Text("“$it”", style = Type.Footnote, color = Ink.Tertiary, maxLines = 1, overflow = TextOverflow.Ellipsis) }
                }
                if (clip != null) GlassButton("Ver clipe") { nav.navigate("clip/${clip.str("id")}") }
                else if (ready) GlassButton("Clipar", enabled = making == null, busy = making == peak) { make(peak, m.str("id")) }
            }
        }
        if (moments.size > 3) GlassButton(if (all) "Mostrar menos" else "Mostrar os ${moments.size}", Modifier.fillMaxWidth()) { all = !all }
    }
}

private fun JsonObject?.numbers(key: String): List<Double> = (this?.get(key) as? kotlinx.serialization.json.JsonArray).orEmpty().map { (it as? kotlinx.serialization.json.JsonPrimitive)?.content?.toDoubleOrNull() ?: 0.0 }
private fun short(n: Double) = when { n >= 1_000_000 -> "%.1f mi".format(java.util.Locale.forLanguageTag("pt-BR"), n / 1_000_000); n >= 1_000 -> "%.1f mil".format(java.util.Locale.forLanguageTag("pt-BR"), n / 1_000); else -> "${n.toInt()}" }

/** What the live was doing, along the chart. A tap says the name of a part too narrow to hold it. */
@Composable
private fun Strip(label: String, total: Double, parts: List<JsonObject>, name: String) {
    if (parts.isEmpty() || total <= 0) return
    val app = LocalApp.current
    Text(label, style = Type.Caption, color = Ink.Tertiary)
    Row(Modifier.fillMaxWidth().height(28.dp).clip(Shapes.Small), Arrangement.spacedBy(2.dp)) {
        parts.forEachIndexed { i, p ->
            val from = p.num("start") ?: 0.0
            val to = p.num("end") ?: from
            val text = p.str(name).orEmpty()
            Box(
                Modifier.weight(((to - from) / total).toFloat().coerceAtLeast(0.004f)).fillMaxHeight().background(if (i % 2 == 0) LocalAccent.current.soft else Color.White.copy(alpha = 0.1f))
                    .pressable(label = text, sink = 1f) { app.tell("$text, ${clock(from)} a ${clock(to)}") }, Alignment.CenterStart,
            ) { Text(text, Modifier.padding(horizontal = 7.dp), style = Type.Caption, maxLines = 1, overflow = TextOverflow.Ellipsis) }
        }
    }
}

/** What went on while the video was analysed. */
fun SheetHost.jobLog(job: Job) = show("Registro") {
    if (job.logs.isEmpty()) Say("Nada ainda.")
    job.logs.forEach { l ->
        Text("${l.createdAt.toInstant()?.time().orEmpty()}  ${l.message}", style = Type.Footnote, color = when (l.level) { "error" -> Ink.Bad; "warn" -> Ink.Warn; else -> Ink.Secondary })
    }
}
