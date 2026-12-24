/** Aprendizado: presets that teach the AI which clips the owner wants. The site's /learning, network included. */
package app.clipforge.android.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.withInfiniteAnimationFrameNanos
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.MotionDurationScale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.clipforge.android.data.*
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sin

private val Kinds = listOf("shorts" to "Shorts", "long" to "Vídeos longos", "any" to "Tudo")
private fun enc(text: String) = java.net.URLEncoder.encode(text, "UTF-8").replace("+", "%20")
private fun times(v: Double) = "%.2f×".format(java.util.Locale.forLanguageTag("pt-BR"), v)

@Composable
fun LearningScreen() = Lit(Accent(165f)) {
    val app = LocalApp.current
    val api = LocalApi.current
    val nav = LocalNav.current
    val sheets = LocalSheets.current
    var list by remember { mutableStateOf<List<JsonObject>?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    WhileVisible(Unit, 15_000) { app.attempt({ problem = it }) { list = api.read("learning").list("profiles"); problem = null } }
    val create: () -> Unit = { sheets.show("Novo aprendizado") { NewPreset { id -> nav.navigate("learning/$id") } } }
    Column(Modifier.fillMaxSize().fadeTop(statusBarHeight()).verticalScroll(rememberScrollState()).padding(screenPadding(32.dp)), Arrangement.spacedBy(12.dp)) {
        PageTitle("Aprendizado", { RoundButton(Icons.Plus, "Novo aprendizado", onClick = create) }) { nav.back() }
        Text("Mostre à IA exemplos do que você quer e do que não quer. Cada projeto pode usar um destes.", Modifier.padding(horizontal = 6.dp), style = Type.Subhead, color = Ink.Secondary)
        val l = list
        when {
            l == null -> Loading(problem) { app.act { list = api.read("learning").list("profiles") } }
            l.isEmpty() -> Empty(Icons.Wand, "Nenhum aprendizado ainda", "Crie um, mande vídeos de que você gosta e a IA passa a procurar momentos parecidos.") { GlassButton("Criar o primeiro", look = Look.Solid, onClick = create) }
            else -> Board {
                l.forEach { p ->
                    val c = p.obj("counts")
                    Panel(p.str("name").orEmpty(), { Tag(Kinds.toMap()[p.str("kind")] ?: "Tudo", Ink.Secondary) }) {
                        Column(Modifier.fillMaxWidth().pressable(label = "Abrir ${p.str("name")}", sink = 0.98f) { nav.navigate("learning/${p.str("id")}") }, Arrangement.spacedBy(8.dp)) {
                            p.str("summary")?.takeIf { it.isNotBlank() }?.let { Text(it, style = Type.Subhead, color = Ink.Secondary, maxLines = 4, overflow = TextOverflow.Ellipsis) }
                            val waiting = (c.num("pending") ?: 0.0).toInt()
                            Say("${(c.num("want") ?: 0.0).toInt()} para querer · ${(c.num("avoid") ?: 0.0).toInt()} para evitar" + if (waiting > 0) " · $waiting em análise" else "", Ink.Tertiary)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ColumnScope.NewPreset(onMade: (String) -> Unit) {
    val app = LocalApp.current
    val api = LocalApi.current
    val sheets = LocalSheets.current
    var name by remember { mutableStateOf("") }
    var kind by remember { mutableStateOf("shorts") }
    var busy by remember { mutableStateOf(false) }
    Field(name, "Nome", hint = "Clipes engraçados", keyboard = Sentences, focus = true) { name = it.take(60) }
    FieldLabel("Para fazer")
    Segments(Kinds, kind) { kind = it }
    GlassButton("Criar", Modifier.fillMaxWidth(), Look.Solid, enabled = name.isNotBlank(), busy = busy) {
        busy = true
        app.act { try { val id = api.change("POST", "learning", jsonOf("name" to name.trim(), "kind" to kind)).let { it.obj("profile") ?: it.obj("preset") }.str("id"); sheets.hide(); if (id != null) onMade(id) } finally { busy = false } }
    }
}

@Composable
fun PresetScreen(id: String) = Lit(Accent(165f)) {
    val app = LocalApp.current
    val api = LocalApi.current
    val nav = LocalNav.current
    val sheets = LocalSheets.current
    var preset by remember { mutableStateOf<JsonObject?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    var side by rememberSaveable { mutableStateOf("examples") }
    suspend fun load() { app.attempt({ problem = it }) { preset = api.read("learning/$id").obj("preset"); problem = null } }
    LaunchedEffect(id) { load() }
    // Examples are studied in the background; look again until they are done.
    val waiting = preset.list("examples").any { it.str("status") in setOf("pending", "analyzing", "uploading") }
    if (waiting) WhileVisible(id, 5_000) { load() }
    Column(Modifier.fillMaxSize().imePadding().fadeTop(statusBarHeight()).verticalScroll(rememberScrollState()).padding(screenPadding(32.dp)), Arrangement.spacedBy(12.dp)) {
        PageTitle(preset.str("name") ?: "Aprendizado", { if (preset != null) RoundButton(Icons.Edit, "Nome e tipo") { sheets.show("Nome e tipo") { EditPreset(id, preset!!) { preset = it } } } }) { nav.back() }
        val p = preset ?: run { Loading(problem) { app.act { load() } }; return@Column }
        p.str("summary")?.takeIf { it.isNotBlank() }?.let { Panel("O que a IA entendeu") { Text(it, style = Type.Subhead, color = Ink.Secondary) } }
        Segments(listOf("examples" to "Exemplos", "weights" to "Pesos", "rules" to "Regras"), side) { side = it }
        PresetSide(p, side) { preset = it }
        GlassButton("Apagar este aprendizado", Modifier.fillMaxWidth(), Look.Danger, Icons.Trash) {
            sheets.confirm("Apagar “${p.str("name")}”?", "Os exemplos vão junto. Os clipes já feitos ficam.", "Apagar", Look.Danger) { app.act("Aprendizado apagado") { api.change("DELETE", "learning/$id"); nav.back() } }
        }
    }
}

@Composable
internal fun ColumnScope.PresetSide(p: JsonObject, side: String, onChange: (JsonObject) -> Unit) = when (side) {
    "weights" -> Weights(p, onChange)
    "rules" -> Rules(p, onChange)
    else -> Examples(p, onChange)
}

@Composable
private fun ColumnScope.EditPreset(id: String, p: JsonObject, onDone: (JsonObject) -> Unit) {
    val app = LocalApp.current
    val api = LocalApi.current
    val sheets = LocalSheets.current
    var name by remember { mutableStateOf(p.str("name").orEmpty()) }
    var kind by remember { mutableStateOf(p.str("kind") ?: "any") }
    Field(name, "Nome", keyboard = Sentences) { name = it.take(60) }
    FieldLabel("Para fazer")
    Segments(Kinds, kind) { kind = it }
    GlassButton("Salvar", Modifier.fillMaxWidth(), Look.Solid, enabled = name.isNotBlank()) { app.act("Salvo") { api.change("PATCH", "learning/$id", jsonOf("name" to name.trim(), "kind" to kind)).obj("preset")?.let(onDone); sheets.hide() } }
}

// --- Examples ----------------------------------------------------------------

@Composable
private fun ColumnScope.Examples(p: JsonObject, onChange: (JsonObject) -> Unit) {
    val app = LocalApp.current
    val api = LocalApi.current
    val sheets = LocalSheets.current
    val context = LocalContext.current
    val id = p.str("id")!!
    var label by rememberSaveable { mutableStateOf("want") }
    var type by rememberSaveable { mutableStateOf("url") }
    var url by rememberSaveable { mutableStateOf("") }
    var title by rememberSaveable { mutableStateOf("") }
    var text by rememberSaveable { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    suspend fun again() { api.read("learning/$id").obj("preset")?.let(onChange) }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris ->
        uris.forEach { uri ->
            val file = Picked.of(context, uri)
            Transfers.start(context, file.name, "Enviando", "Exemplo enviado: a IA está estudando") {
                api.sendFile("learning/$id/examples/file?name=${enc(file.name)}&label=$label", file, file.body(context) { part -> step("Enviando", part) })
                "learning/$id"
            }
        }
    }
    Board {
        Panel("Adicionar exemplo") {
            Segments(listOf("want" to "Quero assim", "avoid" to "Evitar"), label) { label = it }
            ChipRow { listOf("url" to "Link", "file" to "Arquivo", "text" to "Texto").forEach { (key, name) -> Chip(name, type == key) { type = key } } }
            when (type) {
                "url" -> Field(url, "Link do vídeo", hint = "YouTube, TikTok, Twitch, Kick…", keyboard = Exact) { url = it.trim() }
                "text" -> { Field(title, "Título", hint = "Opcional", keyboard = Sentences) { title = it.take(120) }; Field(text, "O que você quer ou não quer", hint = "Momentos em que o streamer ri de si mesmo…", lines = 4, keyboard = Sentences) { text = it.take(20_000) } }
                else -> Say("Vídeo ou áudio do seu celular. A IA assiste e tira a lição.")
            }
            if (type == "file") GlassButton("Escolher arquivos", Modifier.fillMaxWidth(), Look.Solid, Icons.Film) { pick.launch("*/*") }
            else GlassButton("Adicionar", Modifier.fillMaxWidth(), Look.Solid, Icons.Plus, if (type == "url") url.startsWith("http") else text.trim().length >= 20, busy) {
                busy = true
                app.act("Exemplo adicionado") {
                    try {
                        api.change("POST", "learning/$id/examples", if (type == "url") jsonOf("type" to "url", "label" to label, "url" to url) else jsonOf("type" to "text", "label" to label, "text" to text.trim()).with("title" to title.trim().ifEmpty { null }))
                        url = ""; title = ""; text = ""
                        again()
                    } finally { busy = false }
                }
            }
        }
        val examples = p.list("examples")
        if (examples.isEmpty()) Panel("Exemplos") { Say("Nenhum ainda. Três ou quatro já mudam as escolhas da IA.") }
        else listOf("want" to "Quero assim", "avoid" to "Evitar").forEach { (key, name) ->
            val some = examples.filter { it.str("label") == key }
            if (some.isNotEmpty()) Panel("$name (${some.size})") {
                some.forEach { e ->
                    val eid = e.str("id")
                    val state = e.str("status")
                    val stuck = state == "failed" || (state == "ready" && e.obj("factors") == null)
                    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                        Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
                            Text(e.str("title") ?: e.str("sourceUrl") ?: e.str("excerpt") ?: "Exemplo", style = Type.Subhead, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            when {
                                state == "failed" -> Say(e.str("error") ?: "Não deu para estudar este exemplo.", Ink.Bad)
                                state != "ready" -> Say(if (state == "uploading") "Enviando…" else "A IA está estudando…", Ink.Tertiary)
                                e.obj("factors") == null -> Say("Salvo, mas sem notas da IA. Tente de novo.", Ink.Warn)
                                else -> e.str("excerpt")?.let { Text(it, style = Type.Caption, color = Ink.Tertiary, maxLines = 2, overflow = TextOverflow.Ellipsis) }
                            }
                        }
                        if (stuck) RoundButton(Icons.Retry, "Tentar de novo", size = 42.dp) { app.act { api.change("POST", "learning/$id/examples/$eid"); again() } }
                        RoundButton(Icons.Trash, "Tirar este exemplo", size = 42.dp) { sheets.confirm("Tirar este exemplo?", "A IA deixa de levar ele em conta.", "Tirar", Look.Danger) { app.act("Exemplo removido") { api.change("DELETE", "learning/$id/examples/$eid"); again() } } }
                    }
                }
            }
        }
    }
}

// --- Weights: the network and its sliders ------------------------------------

@Composable
private fun ColumnScope.Weights(p: JsonObject, onChange: (JsonObject) -> Unit) {
    val app = LocalApp.current
    val api = LocalApi.current
    val id = p.str("id")!!
    var factors by remember(p) { mutableStateOf(p.list("factors")) }
    var picked by rememberSaveable { mutableStateOf<String?>(null) }
    fun save(key: String, value: Double?) = app.act { api.change("PATCH", "learning/$id", JsonObject(mapOf("overrides" to JsonObject(mapOf(key to value.asJson()))))).obj("preset")?.let(onChange) }
    @Composable fun dial(f: JsonObject) {
        val key = f.str("key")!!
        val value = f.num("value") ?: 1.0
        Slide(f.str("word") ?: f.str("label").orEmpty(), value, 0.25..2.5, 0.05, format = ::times, onDone = { save(key, factors.find { it.str("key") == key }.num("value")) }) { v -> factors = factors.map { if (it.str("key") == key) it.with("value" to v, "manual" to true) else it } }
        if (f.flag("manual") == true) Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Ajustado por você. A IA aprendeu ${times(f.num("learned") ?: 1.0)}", Modifier.weight(1f), style = Type.Caption, color = Ink.Tertiary)
            Text("Voltar", Modifier.pressable(label = "Voltar ao que a IA aprendeu") { save(key, null) }.padding(8.dp), style = Type.Footnote, color = LocalAccent.current.color)
        }
    }
    Board {
        Panel("Como a IA decide") {
            Network(factors, p.list("examples"), picked) { picked = it }
            val f = factors.find { it.str("key") == picked }
            if (f != null) dial(f) else Say("Arraste para girar e toque num ponto para mudar o peso. Verde pesa mais, vermelho pesa menos.")
        }
        listOf(false to "Do vídeo", true to "Da live").forEach { (stream, name) ->
            val some = factors.filter { (it.flag("stream") == true) == stream }
            if (some.isNotEmpty()) Panel(name) { some.forEach { dial(it) } }
        }
    }
}

private class Dot(val key: String?, val x: Float, val y: Float, val z: Float, val radius: Float, val color: Color, val word: String)

/** Factors on the left, the examples in the middle, the clip's score on the right, in a hand-made perspective. */
@Composable
private fun Network(factors: List<JsonObject>, examples: List<JsonObject>, picked: String?, onPick: (String?) -> Unit) {
    val up = Ink.Good
    val down = Ink.Bad
    val tint = LocalAccent.current.color
    val dots = remember(factors, examples) {
        val left = factors.mapIndexed { i, f ->
            val a = i * 2 * PI / factors.size
            val ring = if (i % 2 == 0) 1.0 else 0.72
            val v = f.num("value") ?: 1.0
            Dot(f.str("key"), -1.2f, (sin(a) * ring).toFloat(), (cos(a) * ring).toFloat(), (0.035 + 0.03 * v).toFloat(), if (v > 1.05) up else if (v < 0.95) down else Color.White.copy(alpha = 0.7f), f.str("word") ?: f.str("label").orEmpty())
        }
        val ready = examples.filter { it.str("status") == "ready" }
        val middle = ready.mapIndexed { i, e ->
            val a = i * 2 * PI / ready.size + 0.3
            Dot(null, 0f, (sin(a) * 0.55).toFloat(), (cos(a) * 0.55).toFloat(), 0.045f, if (e.str("label") == "avoid") Ink.Warn else tint, "")
        }
        val end = Dot(null, 1.2f, 0f, 0f, 0.09f, Color.White, "Nota")
        val wires = left.mapIndexed { i, d -> Triple(d, end, (factors[i].num("value") ?: 1.0).toFloat()) } + ready.flatMapIndexed { i, e ->
            left.mapNotNull { d -> (e.obj("factors").num(d.key.orEmpty()) ?: 0.0).takeIf { it >= 0.6 }?.let { Triple(d, middle[i], it.toFloat()) } } + Triple(middle[i], end, 1f)
        }
        (left + middle + end) to wires
    }
    var yaw by remember { mutableFloatStateOf(0.6f) }
    var pitch by remember { mutableFloatStateOf(0.25f) }
    var turning by remember { mutableStateOf(true) }
    if (turning) LaunchedEffect(Unit) { if (coroutineContext[MotionDurationScale]?.scaleFactor == 0f) return@LaunchedEffect; var before = withInfiniteAnimationFrameNanos { it }; while (true) withInfiniteAnimationFrameNanos { yaw += (it - before) / 1e9f * 0.18f; before = it } }
    val writer = rememberTextMeasurer()
    val hold by rememberUpdatedState(onPick)
    val now by rememberUpdatedState(dots.first)
    // Where a point lands: x, y and how near it is.
    fun put(d: Dot, w: Float, h: Float): Triple<Float, Float, Float> {
        val x1 = d.x * cos(yaw) + d.z * sin(yaw)
        val z1 = -d.x * sin(yaw) + d.z * cos(yaw)
        val y1 = d.y * cos(pitch) - z1 * sin(pitch)
        val near = 3.2f / (3.2f + d.y * sin(pitch) + z1 * cos(pitch))
        val unit = minOf(w, h * 1.25f) * 0.26f
        return Triple(w / 2 + x1 * unit * near, h / 2 + y1 * unit * near, near)
    }
    Canvas(
        Modifier.fillMaxWidth().height(270.dp).clearAndSetSemantics { contentDescription = "Rede dos pesos da IA. Os mesmos pesos estão na lista abaixo." }
            .pointerInput(Unit) { detectDragGestures(onDragStart = { turning = false }) { change, by -> change.consume(); yaw += by.x * 0.008f; pitch = (pitch + by.y * 0.006f).coerceIn(-1.2f, 1.2f) } }
            .pointerInput(Unit) {
                detectTapGestures { at ->
                    turning = false
                    val w = size.width.toFloat(); val h = size.height.toFloat()
                    hold(now.filter { it.key != null }.map { d -> put(d, w, h).let { hypot(it.first - at.x, it.second - at.y) } to d.key }.minByOrNull { it.first }?.takeIf { it.first < 36.dp.toPx() }?.second)
                }
            },
    ) {
        dots.second.forEach { (a, b, v) ->
            val (ax, ay, an) = put(a, size.width, size.height)
            val (bx, by) = put(b, size.width, size.height)
            val lit = picked != null && a.key == picked
            drawLine((if (a.color == Color.White.copy(alpha = 0.7f)) Color.White else a.color).copy(alpha = if (lit) 0.9f else 0.07f + 0.1f * v.coerceAtMost(2.5f) * an), Offset(ax, ay), Offset(bx, by), (if (lit) 2.dp else (0.6f + 0.5f * v).dp).toPx())
        }
        dots.first.map { it to put(it, size.width, size.height) }.sortedBy { it.second.third }.forEach { (d, at) ->
            val (x, y, near) = at
            val r = d.radius * size.minDimension * 0.42f * near
            if (d.key != null && d.key == picked) drawCircle(d.color.copy(alpha = 0.25f), r * 2.2f, Offset(x, y))
            drawCircle(d.color.copy(alpha = (0.35f + 0.65f * (near - 0.7f) / 0.6f).coerceIn(0.35f, 1f)), r, Offset(x, y))
            // Names only on the near side, so they do not pile up.
            if (d.word.isNotEmpty() && (near > 1.08f || d.key == picked || d.key == null)) {
                val t = writer.measure(d.word, Type.Caption)
                drawText(t, Color.White.copy(alpha = 0.85f), Offset((x - t.size.width / 2).coerceIn(0f, maxOf(0f, size.width - t.size.width)), y + r + 2.dp.toPx()))
            }
        }
    }
}

// --- Rules --------------------------------------------------------------------

@Composable
private fun ColumnScope.Rules(p: JsonObject, onChange: (JsonObject) -> Unit) {
    val app = LocalApp.current
    val api = LocalApi.current
    val id = p.str("id")!!
    var params by remember(id) { mutableStateOf(p.obj("params") ?: JsonObject(emptyMap())) }
    var saved by remember(id) { mutableStateOf(params) }
    suspend fun save() { val now = params; saved = now; api.change("PATCH", "learning/$id", jsonOf("params" to now)).obj("preset")?.let(onChange) }
    // Sliders settle before the save: one request for a whole drag. Leaving the page saves what was still settling.
    LaunchedEffect(params) { if (params != saved) { delay(500); app.attempt({ app.tell(it, true) }) { save() } } }
    DisposableEffect(id) { onDispose { if (params != saved) app.act { save() } } }
    Say("O que ficar desligado segue as escolhas de cada projeto.")
    Board {
        listOf("shorts" to "Shorts", "long" to "Vídeos longos").forEach { (group, name) ->
            val fields = p.list("paramFields").filter { it.str("group") == group }
            if (fields.isNotEmpty() && (p.str("kind") == "any" || p.str("kind") == group)) Panel(name) {
                fields.forEach { f ->
                    val key = f.str("key")!!
                    val value = params[key] as? JsonPrimitive
                    Toggle(f.str("label").orEmpty(), value != null, f.str("hint").orEmpty()) { on -> params = params.with(key to if (on) f["start"] else null) }
                    if (value != null) when (f.str("kind")) {
                        "number" -> Slide("Valor", params.num(key) ?: 0.0, (f.num("min") ?: 0.0)..(f.num("max") ?: 100.0), f.num("step") ?: 1.0, format = { "${whole(it)} ${f.str("unit").orEmpty()}".trim() }) { params = params.with(key to it) }
                        "boolean" -> Segments(listOf(true to "Sim", false to "Não"), params.flag(key) == true) { params = params.with(key to it) }
                        else -> Segments(f.list("choices").map { it.str("value").orEmpty() to it.str("label").orEmpty() }, params.str(key).orEmpty()) { params = params.with(key to it) }
                    }
                }
            }
        }
    }
}
