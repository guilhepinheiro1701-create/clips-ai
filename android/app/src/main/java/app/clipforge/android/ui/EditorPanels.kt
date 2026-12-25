/** The editor's seven tools: the post's text, the lines, their look, the frame, what lies over it, the sound and the score. */
package app.clipforge.android.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.clipforge.android.data.*
import kotlinx.coroutines.delay
import kotlinx.serialization.json.*

private fun percent(v: Double) = "${Math.round(v * 100)}%"
private fun decimal(v: Double, digits: Int = 2) = "%.${digits}f".format(java.util.Locale.forLanguageTag("pt-BR"), v)
private fun secs(v: Double) = "${decimal(v)} s"
private fun times(v: Double) = "${decimal(v)}×"

/** A field that keeps what is being typed, and takes the draft's words again once it is left. */
@Composable
internal fun LiveField(value: String, label: String, modifier: Modifier = Modifier, hint: String = "", lines: Int = 1, max: Int = 500, keyboard: KeyboardOptions = Sentences, onChange: (String) -> Unit) {
    var text by remember { mutableStateOf(value) }
    var here by remember { mutableStateOf(false) }
    LaunchedEffect(value, here) { if (!here && text != value) text = value }
    Field(text, label, modifier.onFocusChanged { here = it.hasFocus }, hint, lines, keyboard = keyboard) { text = it.take(max); onChange(text) }
}

/** Seconds typed by hand. Nothing changes until there is a number in it. */
@Composable
internal fun SecondsField(label: String, value: Double, modifier: Modifier = Modifier, onChange: (Double) -> Unit) =
    LiveField(decimal(value).trimEnd('0').trimEnd(',').ifEmpty { "0" }, label, modifier, max = 9, keyboard = KeyboardOptions(keyboardType = KeyboardType.Decimal)) { t -> t.replace(',', '.').toDoubleOrNull()?.let { onChange(it.coerceAtLeast(0.0)) } }

@Composable
private fun <T> AddButton(label: String, options: List<Pair<T, String>>, modifier: Modifier = Modifier, empty: String = "Nada para escolher ainda", onPick: (T) -> Unit) {
    val sheets = LocalSheets.current
    val app = LocalApp.current
    GlassButton(label, modifier, icon = Icons.Plus) {
        if (options.isEmpty()) return@GlassButton app.tell(empty)
        sheets.show(label) {
            var words by remember { mutableStateOf("") }
            if (options.size > 14) Field(words, "Buscar") { words = it }
            options.filter { it.second.contains(words.trim(), true) }.forEach { (id, name) ->
                Text(name, Modifier.fillMaxWidth().pressable(label = name, sink = 0.98f) { sheets.hide(); onPick(id) }.well().heightIn(min = 52.dp).padding(16.dp), style = Type.Subhead, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

// --- Texto ------------------------------------------------------------------

@Composable
fun TextTool(edit: Editing) {
    val api = LocalApi.current
    val app = LocalApp.current
    val context = LocalContext.current
    Panel("Texto da postagem") {
        @Composable fun words(key: String, label: String, lines: Int, max: Int) {
            Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                LiveField(edit.draft.str(key).orEmpty(), label, Modifier.weight(1f), lines = lines, max = max) { edit.set(key to it, tag = key) }
                RoundButton(Icons.Copy, "Copiar ${label.lowercase()}", size = 44.dp) { copyText(context, edit.draft.str(key).orEmpty()); app.tell("Copiado") }
            }
        }
        words("title", "Título", 2, 200)
        words("hook", "Gancho", 2, 500)
        words("description", "Descrição", 4, 3000)
        val tags = edit.draft.words("hashtags").joinToString(" ") { "#${it.trimStart('#')}" }
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            LiveField(tags, "Hashtags", Modifier.weight(1f), "#futebol #shorts", 2, 1200, KeyboardOptions.Default) { t -> edit.set("hashtags" to parseTags(t).take(20).map { "#${it.take(59)}" }, tag = "tags") }
            RoundButton(Icons.Copy, "Copiar hashtags", size = 44.dp) { copyText(context, tags); app.tell("Copiado") }
        }
        GlassButton("Escrever outro", Modifier.fillMaxWidth(), icon = Icons.Wand, enabled = edit.busy == null, busy = edit.busy == "Escrevendo") {
            edit.work("Escrevendo") {
                val answer = api.slowly("POST", "clips/${edit.clipId}/metadata", jsonOf("variation" to (1..5).random()))
                val c = answer.obj("clip")
                edit.set("title" to c.str("title"), "description" to c.str("description"), "hook" to c.str("hook"), "hashtags" to c.words("hashtags"))
                app.tell(if (answer.str("degraded") != null) "Escrito pelo gerador simples: a IA não respondeu" else "Texto novo pronto")
            }
        }
    }
    Panel("Capa") {
        val at = (edit.draft.num("thumbnailTime") ?: edit.start) - edit.start
        Say("O quadro de ${clock(at.coerceIn(0.0, edit.length))} é a capa do clipe.")
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
            GlassButton("Ver o quadro", Modifier.weight(1f)) { edit.playing = false; edit.time = at.coerceIn(0.0, edit.length) }
            GlassButton("Usar o de agora", Modifier.weight(1f)) { edit.set("thumbnailTime" to edit.start + edit.time); app.tell("Capa escolhida. Salve para valer") }
        }
    }
    Panel("Clipe") {
        @Composable fun fact(name: String, value: String) = Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) { Text(name, Modifier.weight(1f), style = Type.Subhead, color = Ink.Secondary); Text(value, style = Type.Subhead) }
        fact("Duração", clock(edit.length))
        fact("No vídeo original", "${clock(edit.start)} – ${clock(edit.end)}")
    }
    PremierePanel(edit)
}

@Composable
private fun PremierePanel(edit: Editing) {
    val api = LocalApi.current
    val app = LocalApp.current
    val context = LocalContext.current
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) edit.work("Lendo a edição") {
            val xml = context.contentResolver.openInputStream(uri)?.use { it.readBytes().toString(Charsets.UTF_8) } ?: throw ApiError("O arquivo não abriu.")
            val s = api.sendText("clips/${edit.clipId}/timeline", xml, "application/xml").obj("summary")
            edit.load()
            app.tell("Clipe atualizado pelo Premiere: ${secs(s.num("durationSec") ?: 0.0)}, ${count((s.num("cuts") ?: 0.0).toInt(), "corte")}")
        }
    }
    Panel("Editar em outro programa") {
        Say("Baixe em camadas para o Premiere ou o DaVinci. Depois traga a edição de volta: exporte dele em Final Cut Pro XML.")
        fun save(format: String, ending: String, type: String) = saveDocument(context, api, "api/clips/${edit.clipId}/timeline?format=$format", edit.draft.str("title").orEmpty(), ending, type)
        ActionRow(Icons.Download, "Pacote completo", "Vídeo em camadas, legendas e linha do tempo. Leva 1 ou 2 minutos") { save("package", "zip", "application/zip") }
        ActionRow(Icons.Download, "Só a linha do tempo", "Arquivo XML") { save("xml", "xml", "application/xml") }
        ActionRow(Icons.Note, "Só as legendas", "Arquivo SRT") { save("srt", "srt", "application/x-subrip") }
        ActionRow(Icons.Up, "Trazer a edição de volta", if (edit.busy == "Lendo a edição") "Lendo…" else "O XML que o Premiere exportou", enabled = edit.busy == null) { pick.launch("*/*") }
    }
}

// --- Falas ------------------------------------------------------------------

@Composable
fun LinesTool(edit: Editing, padding: PaddingValues) {
    val sheets = LocalSheets.current
    val list = rememberLazyListState()
    val cues = edit.cues
    val now by remember(edit) { derivedStateOf { edit.cues.indexOfFirst { edit.time >= (it.num("start") ?: 0.0) && edit.time < (it.num("end") ?: 0.0) } } }
    // Follows the needle, except while a line is being written.
    LaunchedEffect(now) { if (now >= 0 && (edit.playing || edit.cue == null) && list.layoutInfo.visibleItemsInfo.none { it.index == now + 1 }) list.animateScrollToItem(now + 1) }
    LazyColumn(Modifier.fillMaxSize(), list, padding, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        item("head") {
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                Text(count(cues.size, "fala"), Modifier.weight(1f).padding(start = 6.dp), style = Type.Headline)
                GlassButton("Nova aqui", icon = Icons.Plus) { edit.playing = false; edit.op("type" to "insert", "time" to edit.time) { edit.cue = edit.cues.indexOfFirst { edit.time >= (it.num("start") ?: 0.0) - 0.01 && edit.time < (it.num("end") ?: 0.0) }.takeIf { it >= 0 } } }
                RoundButton(Icons.Retry, "Refazer a partir da fala") {
                    sheets.confirm("Refazer as legendas?", "O ClipForge escreve tudo de novo a partir do que foi falado. O que você mudou nas falas some, mas dá para desfazer.", "Refazer") { edit.op("type" to "respeak", name = "Refazendo as legendas") }
                }
            }
        }
        if (cues.isEmpty()) item("none") { Empty(Icons.Note, "Nenhuma legenda", "Adicione uma, ou refaça a partir da fala.") }
        itemsIndexed(cues) { i, c ->
            val start = c.num("start") ?: 0.0
            val end = c.num("end") ?: 0.0
            val open = edit.cue == i
            Column(
                Modifier.fillMaxWidth().clip(Shapes.Inner).background(if (open) LocalAccent.current.soft else if (i == now) Color.White.copy(alpha = 0.09f) else Color.White.copy(alpha = 0.04f))
                    .then(if (open) Modifier else Modifier.pressable(label = c.str("text"), sink = 0.99f) { edit.playing = false; edit.cue = i; edit.time = start + 0.01 }).padding(horizontal = 14.dp, vertical = 11.dp),
                Arrangement.spacedBy(8.dp),
            ) {
                if (!open) {
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text(clock(start), Modifier.width(38.dp), style = Type.Footnote, color = if (i == now) LocalAccent.current.light else Ink.Tertiary)
                        Text(c.str("text").orEmpty(), Modifier.weight(1f), style = Type.Subhead)
                    }
                    return@Column
                }
                CueEditor(edit, i, c.str("text").orEmpty())
                Text("${secs(start)} até ${secs(end)}", Modifier.padding(horizontal = 4.dp), style = Type.Footnote, color = Ink.Secondary)
                ChipRow {
                    Chip("Dividir", false, icon = Icons.Scissors) { edit.op("type" to "split", "index" to i, "time" to if (edit.time > start + 0.1 && edit.time < end - 0.1) edit.time else (start + end) / 2) }
                    Chip("Juntar com a próxima", false, enabled = i < cues.lastIndex, icon = Icons.Down) { edit.op("type" to "merge", "index" to i) }
                    Chip("Apagar", false, icon = Icons.Trash) { edit.cue = null; edit.change { d -> d.with("captions" to d.list("captions").filterIndexed { n, _ -> n != i }) } }
                    Chip("Pronto", false, icon = Icons.Check) { edit.cue = null }
                }
            }
        }
    }
}

/** The line's words go to the server when the typing pauses: it spreads their times again. */
@Composable
private fun CueEditor(edit: Editing, i: Int, text: String) {
    var typed by remember(i) { mutableStateOf<String?>(null) }
    LaunchedEffect(typed) {
        val t = typed?.trim() ?: return@LaunchedEffect
        delay(450)
        if (t.isNotEmpty() && t != edit.cues.getOrNull(i).str("text")) edit.op("type" to "text", "index" to i, "text" to t, tag = "cue-$i")
    }
    // Left before the pause: what was typed still counts.
    val last by rememberUpdatedState(typed)
    DisposableEffect(i) { onDispose { val t = last?.trim(); if (!t.isNullOrEmpty() && t != edit.cues.getOrNull(i).str("text")) edit.op("type" to "text", "index" to i, "text" to t, tag = "cue-$i") } }
    LiveField(text, "Fala", lines = 2, max = 2000) { typed = it }
}

// --- Legenda ----------------------------------------------------------------

@Composable
fun CaptionTool(edit: Editing) {
    val api = LocalApi.current
    val app = LocalApp.current
    var book by remember { mutableStateOf(StyleBook.last) }
    var problem by remember { mutableStateOf<String?>(null) }
    suspend fun load() { app.attempt({ problem = it }) { book = StyleBook.read(api); problem = null } }
    LaunchedEffect(Unit) { if (book == null) load() }
    val on = edit.state.flag("captionsOff") != true
    Column(Modifier.fillMaxWidth().glass().padding(horizontal = 20.dp, vertical = 8.dp)) { Toggle("Mostrar as legendas", on) { edit.setState("captionsOff" to !it) } }
    if (!on) return
    val b = book ?: return Loading(problem) { app.act { load() } }
    val style = edit.draft.obj("captionOverrides") ?: JsonObject(emptyMap())
    val preset = b.presets.find { it.obj("config") == style }?.str("key")
    StyleControls(style, b, preset, { edit.set("captionOverrides" to it) }) { changes -> edit.change("style-${changes.firstOrNull()?.first}") { d -> d.with("captionOverrides" to d.obj("captionOverrides").with(*changes)) } }
}

// --- Quadro -----------------------------------------------------------------

@Composable
fun FrameTool(edit: Editing, reel: Reel?) {
    val sheets = LocalSheets.current
    val layout = edit.state.obj("layout") ?: jsonOf("kind" to "full")
    val kind = layout.str("kind") ?: "full"
    val W = edit.source.num("width") ?: 0.0
    val H = edit.source.num("height") ?: 0.0
    val cam = (if (kind == "split") layout.obj("cam") else null) ?: edit.open.obj("facecam")
    val known = W > 0 && H > 0

    fun mark() = sheets.show("Marcar a webcam") {
        CamPicker(edit, W, H, cam) { box ->
            sheets.hide()
            edit.setState("layout" to jsonOf("kind" to "split", "cam" to box, "camShare" to (layout.num("camShare") ?: edit.choices.num("camShare") ?: 0.36), "camPosition" to (layout.str("camPosition") ?: "top")))
            edit.op("type" to "track", "facecam" to box, name = "Enquadrando o jogo")
        }
    }
    Panel("Divisão da tela") {
        if (edit.aspect !in edit.open.words("splittable")) return@Panel Say("Dividir a tela é só para 9:16. Em ${edit.aspect}, o clipe usa o quadro inteiro.")
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
            Sketch("Inteira", kind == "full", null, Modifier.weight(1f)) { edit.setState("layout" to jsonOf("kind" to "full")) }
            Sketch("Cam e jogo", kind == "split", 0.36f, Modifier.weight(1f)) {
                if (cam == null) { if (known) mark() } else if (kind != "split") edit.setState("layout" to jsonOf("kind" to "split", "cam" to cam, "camShare" to (edit.choices.num("camShare") ?: 0.36), "camPosition" to "top"))
            }
            Sketch("Fala e lances", kind == "react", 0.43f, Modifier.weight(1f)) { if (kind != "react") edit.setState("layout" to jsonOf("kind" to "react", "share" to (edit.choices.num("reactShare") ?: 0.43), "position" to "top")) }
        }
        fun lay(vararg f: Pair<String, Any?>, tag: String? = null) = edit.setState("layout" to layout.with(*f), tag = tag)
        when (kind) {
            "react" -> {
                Say("Quem fala ocupa um painel. O outro mostra os lances que você põe em Camadas.")
                Segments(listOf("top" to "Fala em cima", "bottom" to "Fala embaixo"), layout.str("position") ?: "top") { lay("position" to it) }
                Slide("Tamanho da fala", layout.num("share") ?: 0.43, 0.25..0.75, 0.01, format = ::percent) { lay("share" to it, tag = "share") }
            }
            "split" -> {
                Segments(listOf("top" to "Cam em cima", "bottom" to "Cam embaixo"), layout.str("camPosition") ?: "top") { lay("camPosition" to it) }
                Slide("Tamanho da webcam", layout.num("camShare") ?: 0.36, 0.2..0.55, 0.01, format = ::percent) { lay("camShare" to it, tag = "share") }
                if (known) GlassButton("Marcar a webcam de novo", Modifier.fillMaxWidth(), icon = Icons.Scan) { mark() }
            }
            else -> if (cam == null) Say("Nenhuma webcam foi achada. Escolha “Cam e jogo” para marcar você mesmo.")
        }
    }
    val reframe = edit.draft.obj("reframe")
    Panel("Enquadramento", { reframe.str("strategy")?.let { s -> Status(edit.choices.obj("follows").str(s) ?: s, if (s == "center") Ink.Tertiary else Ink.Good) } }) {
        Segments(listOf("9:16" to "9:16", "1:1" to "1:1", "16:9" to "16:9"), edit.aspect) { edit.set("aspectRatio" to it) }
        GlassButton("Achar quem aparece", Modifier.fillMaxWidth(), icon = Icons.Wand, enabled = edit.busy == null && known, busy = edit.busy == "Procurando quem aparece") {
            edit.op("type" to "track", "facecam" to if (kind == "split") cam else null, name = "Procurando quem aparece") { }
        }
        if (known && reel != null) {
            CropPlacer(edit, W, H)
            Say(if (reframe.str("strategy") == "manual") "Arraste o quadro para mudar de lugar." else "Arraste o quadro para deixar parado onde você quiser.")
        }
        Slide("Aproximar", edit.state.num("zoom") ?: 1.0, 1.0..2.5, 0.05, format = ::times) { edit.setState("zoom" to it, tag = "zoom") }
    }
    Panel("Automático") {
        val planned = edit.open.flag("zoomPlanned") == true && edit.open.flag("zoomAllowed") == true
        Toggle("Zoom nos momentos fortes", planned && edit.state.flag("autoZoomOff") != true, if (planned) "" else "Este clipe não tem nenhum planejado.", planned) { edit.setState("autoZoomOff" to !it) }
    }
}

@Composable
private fun Sketch(name: String, on: Boolean, split: Float?, modifier: Modifier, onPick: () -> Unit) {
    val accent = LocalAccent.current
    Column(
        modifier.pressable(label = name, onClick = onPick).well().then(if (on) Modifier.background(accent.soft).border(1.5.dp, accent.color, Shapes.Inner) else Modifier).padding(vertical = 12.dp, horizontal = 6.dp),
        Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally,
    ) {
        Column(Modifier.size(31.dp, 54.dp), Arrangement.spacedBy(2.dp)) {
            if (split != null) Box(Modifier.fillMaxWidth().weight(split).clip(Shapes.Small).background(accent.color.copy(alpha = 0.7f)))
            Box(Modifier.fillMaxWidth().weight(1 - (split ?: 0f)).clip(Shapes.Small).background(Color.White.copy(alpha = 0.25f)))
        }
        Text(name, style = Type.Caption, color = if (on) accent.light else Ink.Secondary, maxLines = 1)
    }
}

/** The whole source with what the clip shows of it. A drag puts one fixed frame there. */
@Composable
private fun CropPlacer(edit: Editing, W: Double, H: Double) {
    val accent = LocalAccent.current
    val s = edit.scene ?: return
    var held by remember { mutableStateOf<Offset?>(null) }
    LaunchedEffect(edit.scene) { held = null }
    Box(Modifier.fillMaxWidth().aspectRatio((W / H).toFloat()).clip(Shapes.Small).background(Color.Black)) {
        SourceFrame(edit)
        androidx.compose.foundation.Canvas(
            Modifier.fillMaxSize().semantics { contentDescription = "Posição do corte" }.pointerInput(edit) {
                awaitEachGesture {
                    val down = awaitFirstDown()
                    down.consume()
                    fun put(at: Offset) { held = Offset((at.x / size.width).coerceIn(0f, 1f), (at.y / size.height).coerceIn(0f, 1f)) }
                    put(down.position)
                    while (true) { val c = awaitPointerEvent().changes.first(); if (!c.pressed) break; c.consume(); put(c.position) }
                    held?.let { edit.op("type" to "center", "x" to it.x, "y" to it.y, failed = { held = null }) }
                }
            },
        ) {
            val c = s.cropAt(edit.time)
            val w = (c.w / W * size.width).toFloat()
            val h = (c.h / H * size.height).toFloat()
            val at = held?.let { Offset((it.x * size.width - w / 2).coerceIn(0f, size.width - w), (it.y * size.height - h / 2).coerceIn(0f, size.height - h)) } ?: Offset((c.x / W * size.width).toFloat(), (c.y / H * size.height).toFloat())
            shade(Rect(at, Size(w, h)), accent.color)
        }
    }
}

private fun androidx.compose.ui.graphics.drawscope.DrawScope.shade(r: Rect, color: Color) {
    val dark = Color.Black.copy(alpha = 0.55f)
    drawRect(dark, Offset.Zero, Size(size.width, r.top))
    drawRect(dark, Offset(0f, r.bottom), Size(size.width, (size.height - r.bottom).coerceAtLeast(0f)))
    drawRect(dark, Offset(0f, r.top), Size(r.left, r.height))
    drawRect(dark, Offset(r.right, r.top), Size((size.width - r.right).coerceAtLeast(0f), r.height))
    drawRect(color, r.topLeft, r.size, style = Stroke(2.dp.toPx()))
}

/** A box dragged around the webcam, on the source. Kept in source pixels. */
@Composable
private fun ColumnScope.CamPicker(edit: Editing, W: Double, H: Double, cam: JsonObject?, onDone: (JsonObject) -> Unit) {
    val accent = LocalAccent.current
    var box by remember { mutableStateOf(cam?.let { Rect((it.num("x")!! / W).toFloat(), (it.num("y")!! / H).toFloat(), ((it.num("x")!! + it.num("w")!!) / W).toFloat(), ((it.num("y")!! + it.num("h")!!) / H).toFloat()) }) }
    Say("Arraste um quadro em volta da webcam. Ela fica parada num painel e o jogo segue a ação no outro.")
    Box(Modifier.fillMaxWidth().aspectRatio((W / H).toFloat()).clip(Shapes.Small).background(Color.Black)) {
        SourceFrame(edit)
        androidx.compose.foundation.Canvas(
            Modifier.fillMaxSize().semantics { contentDescription = "Área da webcam" }.pointerInput(Unit) {
                awaitEachGesture {
                    val down = awaitFirstDown()
                    down.consume()
                    fun share(p: Offset) = Offset((p.x / size.width).coerceIn(0f, 1f), (p.y / size.height).coerceIn(0f, 1f))
                    val a = share(down.position)
                    while (true) {
                        val c = awaitPointerEvent().changes.first()
                        if (!c.pressed) break
                        c.consume()
                        val b = share(c.position)
                        box = Rect(minOf(a.x, b.x), minOf(a.y, b.y), maxOf(a.x, b.x), maxOf(a.y, b.y))
                    }
                }
            },
        ) { box?.let { shade(Rect(it.left * size.width, it.top * size.height, it.right * size.width, it.bottom * size.height), accent.color) } }
    }
    val b = box
    // Smaller than this is a slip, not a webcam.
    GlassButton("Usar esta área", Modifier.fillMaxWidth(), Look.Solid, enabled = b != null && b.width >= 0.04f && b.height >= 0.04f) {
        onDone(jsonOf("x" to Math.round(b!!.left * W), "y" to Math.round(b.top * H), "w" to Math.round(b.width * W), "h" to Math.round(b.height * H)))
    }
}

// --- Camadas ----------------------------------------------------------------

private const val TITLE = "headline"

@Composable
fun LayersTool(edit: Editing) {
    val names = remember(edit.open) { edit.media.associate { it.str("id") to it.str("name").orEmpty() } }
    TitlePanel(edit)
    LayerList(edit, names)
    FootagePanel(edit, names)
    EffectsPanel(edit, names)
    Panel("Cor e ritmo") {
        LookPick("Cor do clipe", edit.design.obj("look"), edit) { edit.setDesign { d -> d.with("look" to it) } }
        if (edit.design.list("broll").isNotEmpty() || edit.state.obj("layout").str("kind") == "react") LookPick("Cor dos lances", edit.design.obj("brollLook"), edit) { edit.setDesign { d -> d.with("brollLook" to it) } }
        Slide("Velocidade", edit.design.num("speed") ?: 1.0, 0.5..2.0, 0.05, format = ::times) { v -> edit.setDesign("speed") { it.with("speed" to v) } }
    }
    FilesPanel(edit)
}

@Composable
private fun LookPick(label: String, now: JsonObject?, edit: Editing, onPick: (JsonObject?) -> Unit) {
    val looks = edit.choices.list("looks")
    fun same(a: JsonObject, b: JsonObject) = (a.keys + b.keys).all { a.num(it) == b.num(it) }
    val key = if (now == null) "" else looks.find { l -> l.obj("look")?.let { same(it, now) } == true }?.str("value") ?: "own"
    Pick(label, key, looks.map { it.str("value").orEmpty() to it.str("label").orEmpty() } + if (key == "own") listOf("own" to "Sob medida") else emptyList()) { k -> if (k != "own") onPick(looks.find { it.str("value") == k }?.obj("look")) }
}

@Composable
private fun TitlePanel(edit: Editing) {
    val title = edit.design.list("layers").find { it.str("id") == TITLE && it.str("kind") == "text" }
    var typed by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(typed) {
        val t = typed ?: return@LaunchedEffect
        delay(350)
        if (t.trim() != edit.design.list("layers").find { it.str("id") == TITLE }.str("text").orEmpty()) edit.op("type" to "title", "text" to t, tag = "title")
    }
    Panel("Título na tela") {
        LiveField(title.str("text").orEmpty(), "Título", hint = "NEYMAR FOI MELHOR QUE O *MESSI*?", lines = 2) { typed = it }
        Say("Ponha *asteriscos* em volta da palavra que deve se destacar.")
        if (title == null) return@Panel
        fun put(vararg f: Pair<String, Any?>, tag: String? = null) = edit.setItem("layers", TITLE, *f, tag = tag)
        TextStyles(edit, title.str("preset")) { put("preset" to it, "style" to emptyMap<String, Any>()) }
        Slide("Tamanho", sizeOf(edit, title), 24.0..140.0, 1.0) { put("style" to title.obj("style").with("size" to it), tag = "size") }
        val seam = title.str("anchor") == "seam"
        Toggle("Prender na divisa", seam, "Fica onde os dois painéis se encontram.") { put("anchor" to if (it) "seam" else null) }
        if (!seam) Slide("Altura", title.num("y") ?: 0.5, 0.05..0.95, 0.01, format = ::percent) { put("y" to it, tag = "y") }
    }
}

private fun sizeOf(edit: Editing, layer: JsonObject) = layer.obj("style").num("size") ?: edit.choices.list("textStyles").find { it.str("key") == layer.str("preset") }.num("size") ?: 64.0

/** Every text style, drawn as it comes out. */
@Composable
private fun TextStyles(edit: Editing, now: String?, onPick: (String) -> Unit) {
    val styles = edit.choices.list("textStyles")
    ChipRow {
        styles.forEach { s ->
            val key = s.str("key").orEmpty()
            val art = remember(key) { s.str("art")?.let(::picture) }
            Column(
                Modifier.pressable(label = s.str("name")) { onPick(key) }.width(112.dp).clip(Shapes.Small).background(Color.White.copy(alpha = 0.08f))
                    .then(if (key == now) Modifier.background(LocalAccent.current.soft).border(1.5.dp, LocalAccent.current.color, Shapes.Small) else Modifier).padding(8.dp),
                Arrangement.spacedBy(5.dp), Alignment.CenterHorizontally,
            ) {
                Box(Modifier.fillMaxWidth().height(40.dp), Alignment.Center) { art?.let { Image(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Fit) } }
                Text(s.str("name").orEmpty(), style = Type.Caption, maxLines = 1, color = if (key == now) LocalAccent.current.light else Ink.Secondary)
            }
        }
    }
}

private fun visuals(edit: Editing) = edit.media.filter { it.str("status") == "ready" && it.str("kind") in setOf("video", "image") }

@Composable
private fun LayerList(edit: Editing, names: Map<String?, String>) {
    val layers = edit.design.list("layers").filter { it.str("id") != TITLE }
    fun shift(id: String, by: Int) = edit.setDesign { d ->
        val all = d.list("layers").toMutableList()
        val i = all.indexOfFirst { it.str("id") == id }
        if (i < 0 || i + by !in all.indices) d else { all.add(i + by, all.removeAt(i)); d.with("layers" to all) }
    }
    fun add(item: JsonObject) { edit.playing = false; edit.addItem("layers", item); edit.layer = item.str("id") }
    fun stay() = arrayOf("start" to edit.time, "end" to minOf(edit.length, edit.time + 3))
    Panel("Camadas") {
        if (layers.isEmpty()) Say("Textos, fotos e vídeos por cima do clipe. Na prévia, arraste uma camada para mudar de lugar.")
        // The one on top first, as it is seen.
        layers.asReversed().forEach { l ->
            val id = l.str("id").orEmpty()
            val open = edit.layer == id
            val hidden = l.flag("hidden") == true
            val name = l.str("name")?.ifEmpty { null } ?: when (l.str("kind")) {
                "text" -> l.str("text").orEmpty().replace("*", ""); "shape" -> edit.choice("shapes").find { it.first == l.str("shape") }?.second ?: "Forma"
                "svg" -> "Desenho"; else -> names[l.str("mediaId")] ?: "Arquivo apagado"
            }
            Column(Modifier.fillMaxWidth().clip(Shapes.Inner).background(Color.White.copy(alpha = if (open) 0.07f else 0f)).padding(horizontal = if (open) 10.dp else 0.dp, vertical = if (open) 6.dp else 0.dp), Arrangement.spacedBy(12.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(
                        Modifier.weight(1f).pressable(label = name, sink = 0.98f) { edit.layer = if (open) null else id; edit.playing = false; edit.time = ((l.num("start") ?: 0.0) + 0.4).coerceAtMost(l.num("end") ?: edit.length).coerceIn(0.0, edit.length) }.heightIn(min = 48.dp).graphicsLayer { alpha = if (hidden) 0.45f else 1f },
                        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
                    ) {
                        Icon(when (l.str("kind")) { "text" -> Icons.Note; "image" -> Icons.Image; "video" -> Icons.Film; else -> Icons.Overview }, null, Modifier.size(19.dp), if (open) LocalAccent.current.light else Ink.Tertiary)
                        Text(name, Modifier.weight(1f), style = Type.Subhead, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(clock(l.num("start") ?: 0.0), style = Type.Footnote, color = Ink.Tertiary)
                    }
                    Chip(if (hidden) "Mostrar" else "Esconder", false) { edit.setItem("layers", id, "hidden" to !hidden) }
                }
                if (open) {
                    LayerFields(edit, l, id)
                    Row(Modifier.fillMaxWidth().padding(bottom = 6.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                        RoundButton(Icons.Up, "Trazer para a frente", size = 44.dp) { shift(id, 1) }
                        RoundButton(Icons.Down, "Mandar para trás", size = 44.dp) { shift(id, -1) }
                        Spacer(Modifier.weight(1f))
                        GlassButton("Apagar", look = Look.Danger, icon = Icons.Trash) { edit.layer = null; edit.dropItem("layers", id) }
                    }
                }
            }
        }
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
            GlassButton("Texto", Modifier.weight(1f), icon = Icons.Plus) { add(jsonOf("id" to freshId("text"), "kind" to "text", "text" to "Novo texto", "preset" to "simples", "y" to 0.3, *stay())) }
            AddButton("Foto ou vídeo", visuals(edit).map { it to it.str("name").orEmpty() }, Modifier.weight(1.4f), "Envie ou importe um arquivo primeiro") { m ->
                val kind = m.str("kind")!!
                add(jsonOf("id" to freshId(kind), "kind" to kind, "mediaId" to m.str("id"), "w" to 0.5, "y" to 0.3, "in" to mapOf("type" to "pop", "sec" to 0.25), *stay()))
            }
        }
    }
}

@Composable
private fun LayerFields(edit: Editing, l: JsonObject, id: String) {
    fun put(vararg f: Pair<String, Any?>, tag: String? = null) = edit.setItem("layers", id, *f, tag = tag)
    if (l.str("kind") == "text") {
        key(id) { LiveField(l.str("text").orEmpty(), "Texto", lines = 2) { if (it.isNotBlank()) put("text" to it, tag = "text") } }
        TextStyles(edit, l.str("preset")) { put("preset" to it, "style" to emptyMap<String, Any>()) }
        Slide("Tamanho", sizeOf(edit, l), 20.0..260.0, 1.0) { put("style" to l.obj("style").with("size" to it), tag = "size") }
    }
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp)) {
        key(id) {
            SecondsField("Aparece", l.num("start") ?: 0.0, Modifier.weight(1f)) { put("start" to it, tag = "start") }
            SecondsField("Some", l.num("end") ?: edit.length, Modifier.weight(1f)) { put("end" to it, tag = "end") }
        }
    }
    ChipRow {
        Chip("Aparece aqui", false) { put("start" to edit.time) }
        Chip("Some aqui", false) { put("end" to edit.time) }
        Chip("O clipe todo", false) { put("start" to 0, "end" to null) }
    }
    Slide("Para o lado", l.num("x") ?: 0.5, 0.0..1.0, 0.01, format = ::percent) { put("x" to it, tag = "x") }
    Slide("Altura", l.num("y") ?: 0.5, 0.0..1.0, 0.01, format = ::percent) { put("y" to it, tag = "y") }
    if (l.num("w") != null) Slide("Largura", l.num("w")!!, 0.05..1.5, 0.01, format = ::percent) { put("w" to it, tag = "w") }
    Slide("Girar", l.num("rotate") ?: 0.0, -180.0..180.0, 1.0, format = { "${it.toInt()}°" }) { put("rotate" to it, tag = "rotate") }
    Slide("Opacidade", l.num("opacity") ?: 1.0, 0.0..1.0, 0.05, format = ::percent) { put("opacity" to it, tag = "opacity") }
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp)) {
        listOf("in" to "Entrada", "out" to "Saída").forEach { (side, label) ->
            Pick(label, l.obj(side).str("type") ?: "none", edit.choice("animations"), Modifier.weight(1f)) { put(side to if (it == "none") null else mapOf("type" to it, "sec" to (l.obj(side).num("sec") ?: 0.3))) }
        }
    }
}

@Composable
private fun FootagePanel(edit: Editing, names: Map<String?, String>) {
    val app = LocalApp.current
    var every by remember { mutableDoubleStateOf(5.0) }
    val pieces = edit.design.list("broll").sortedBy { it.num("start") ?: 0.0 }
    val options = visuals(edit).map { it.str("id")!! to it.str("name").orEmpty() }
    Panel("Lances") {
        Say(if (edit.state.obj("layout").str("kind") == "react") "Aparecem no painel que não é da fala." else "Cobrem a tela inteira. Para manter quem fala à vista, escolha “Fala e lances” em Quadro.")
        pieces.forEachIndexed { i, p ->
            val id = p.str("id").orEmpty()
            key(id) {
                Column(Modifier.fillMaxWidth().well().padding(12.dp), Arrangement.spacedBy(8.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(names[p.str("mediaId")] ?: "Arquivo apagado", Modifier.weight(1f).pressable(label = "Ver este lance", sink = 0.98f) { edit.playing = false; edit.time = ((p.num("start") ?: 0.0) + 0.05).coerceAtMost(edit.length) }, style = Type.Subhead, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        RoundButton(Icons.Trash, "Tirar este lance", size = 40.dp) { edit.dropItem("broll", id) }
                    }
                    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
                        SecondsField("De", p.num("start") ?: 0.0, Modifier.weight(1f)) { edit.setItem("broll", id, "start" to it, tag = "start") }
                        SecondsField("Até", p.num("end") ?: pieces.getOrNull(i + 1).num("start") ?: edit.length, Modifier.weight(1f)) { edit.setItem("broll", id, "end" to it, tag = "end") }
                        SecondsField("No vídeo, em", p.num("from") ?: 0.0, Modifier.weight(1f)) { edit.setItem("broll", id, "from" to it, tag = "from") }
                    }
                }
            }
        }
        AddButton("Lance neste ponto", options, Modifier.fillMaxWidth(), "Envie ou importe um vídeo primeiro") { m ->
            edit.addItem("broll", jsonOf("id" to freshId("b"), "mediaId" to m, "start" to edit.time, "end" to minOf(edit.length, edit.time + 5)))
        }
        if (options.isNotEmpty()) {
            Slide("Tempo de cada lance", every, 1.0..15.0, 0.5, format = { "${decimal(it, 1)} s" }) { every = it }
            AddButton("Encher o clipe com um vídeo", options, Modifier.fillMaxWidth()) { m -> edit.op("type" to "footage", "mediaIds" to listOf(m), "every" to every, name = "Espalhando os lances") { app.tell(count(edit.design.list("broll").size, "lance") + " no clipe") } }
        }
    }
}

@Composable
private fun EffectsPanel(edit: Editing, names: Map<String?, String>) {
    val effects = edit.choice("effects")
    val sounds = edit.choice("sounds")
    val rows = (edit.design.list("effects").map { Triple("effects", it, effects.find { e -> e.first == it.str("type") }?.second ?: "Efeito") } +
        edit.design.list("sounds").map { Triple("sounds", it, sounds.find { s -> s.first == it.str("sfx") }?.second ?: names[it.str("mediaId")] ?: "Arquivo apagado") }).sortedBy { it.second.num("start") ?: 0.0 }
    Panel("Efeitos e sons") {
        rows.forEach { (list, item, name) ->
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Icon(if (list == "effects") Icons.Wand else Icons.Sound, null, Modifier.size(18.dp), Ink.Tertiary)
                Text(name, Modifier.weight(1f).pressable(label = "Ver $name", sink = 0.98f) { edit.playing = false; edit.time = (item.num("start") ?: 0.0).coerceAtMost(edit.length) }.padding(vertical = 10.dp), style = Type.Subhead, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(clock(item.num("start") ?: 0.0), style = Type.Footnote, color = Ink.Tertiary)
                RoundButton(Icons.Trash, "Tirar $name", size = 40.dp) { edit.dropItem(list, item.str("id").orEmpty()) }
            }
        }
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
            AddButton("Efeito", effects, Modifier.weight(1f)) { type -> edit.addItem("effects", jsonOf("id" to freshId("fx"), "type" to type, "start" to edit.time, "end" to minOf(edit.length, edit.time + if (type == "flash") 0.35 else 1.0))) }
            val heard = edit.media.filter { it.str("status") == "ready" && it.flag("hasAudio") == true }.map { "media:${it.str("id")}" to it.str("name").orEmpty() }
            AddButton("Som", sounds + heard, Modifier.weight(1f)) { v -> edit.addItem("sounds", jsonOf("id" to freshId("snd"), "start" to edit.time, if (v.startsWith("media:")) "mediaId" to v.drop(6) else "sfx" to v)) }
        }
    }
}

@Composable
private fun FilesPanel(edit: Editing) {
    val api = LocalApi.current
    val app = LocalApp.current
    val sheets = LocalSheets.current
    val context = LocalContext.current
    var url by remember { mutableStateOf("") }
    var from by remember { mutableStateOf("") }
    var to by remember { mutableStateOf("") }
    val files = edit.media
    if (files.any { it.str("status") == "processing" }) WhileVisible(edit.clipId, 3_000) { app.attempt { edit.reloadMedia() } }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { picked -> picked.forEach { startMediaUpload(context, api, Picked.of(context, it)) { app.act { edit.reloadMedia() } } } }
    Panel("Arquivos", { GlassButton("Enviar", icon = Icons.Up) { pick.launch("*/*") } }) {
        TransfersPanel()
        Field(url, "Link", hint = "YouTube, TikTok ou arquivo", keyboard = Exact) { url = it }
        if (firstLink(url) != null) {
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
                Field(from, "Do minuto", Modifier.weight(1f), "0:30") { from = it.take(8) }
                Field(to, "Até o minuto", Modifier.weight(1f), "1:10") { to = it.take(8) }
            }
            GlassButton("Trazer do link", Modifier.fillMaxWidth(), icon = Icons.Download, enabled = edit.busy == null, busy = edit.busy == "Trazendo o arquivo") {
                val link = firstLink(url)!!
                edit.work("Trazendo o arquivo", "Chegando na biblioteca") {
                    api.slowly("POST", "media", jsonOf("url" to link).with("from" to seconds(from), "to" to seconds(to)))
                    url = ""; from = ""; to = ""
                    edit.reloadMedia()
                }
            }
        }
        if (files.isEmpty()) Say("Vídeos, fotos e sons que você envia ficam aqui, para qualquer clipe.")
        files.take(40).forEach { m ->
            val name = m.str("name").orEmpty()
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                if (m.str("status") == "processing") Spinner(18.dp) else Icon(when (m.str("kind")) { "image" -> Icons.Image; "audio" -> Icons.Sound; else -> Icons.Film }, null, Modifier.size(18.dp), Ink.Tertiary)
                Text(name, Modifier.weight(1f), style = Type.Subhead, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (m.str("status") == "failed") Text("Falhou", style = Type.Footnote, color = Ink.Bad) else m.num("durationSec")?.takeIf { it > 0 }?.let { Text(clock(it), style = Type.Footnote, color = Ink.Tertiary) }
                RoundButton(Icons.Trash, "Apagar $name", size = 40.dp) {
                    sheets.confirm("Apagar “$name”?", "Os clipes que usam este arquivo ficam sem ele.", "Apagar", Look.Danger) { app.act("Apagado") { api.deleteMedia(m.str("id")!!); edit.reloadMedia() } }
                }
            }
        }
        if (files.size > 40) Say("E mais ${files.size - 40} na Biblioteca.")
    }
}

// --- Som --------------------------------------------------------------------

@Composable
fun SoundTool(edit: Editing) {
    val audio = edit.state.obj("audio") ?: JsonObject(emptyMap())
    fun put(vararg f: Pair<String, Any?>, tag: String? = null) = edit.setState("audio" to audio.with(*f), tag = tag)
    MusicPanel(edit, audio.obj("music")) { music, tag -> put("music" to music, tag = tag) }
    PausePanel(edit)
    Panel("Voz") {
        Say("Vale no vídeo final. A prévia toca a voz original.")
        Toggle("Volume igual em todo clipe", audio.flag("normalize") == true) { put("normalize" to it) }
        if (audio.flag("normalize") == true) Segments(listOf(-14 to "Redes", -16 to "Podcast", -11 to "Alto"), (audio.num("targetLufs") ?: -14.0).toInt()) { put("targetLufs" to it) }
        Toggle("Melhorar a voz", audio.flag("enhanceVoice") == true, "Tira o grave abafado e equilibra falas altas e baixas.") { put("enhanceVoice" to it) }
        Text("Tirar ruído", style = Type.Subhead)
        Segments(listOf("off" to "Não", "light" to "Leve", "strong" to "Forte"), audio.str("denoise") ?: "off") { put("denoise" to it) }
        Say("Bom para chiado. Com jogo ou música no fundo, deixe em Não.")
        Slide("Entrar aos poucos", audio.num("fadeInSec") ?: 0.0, 0.0..2.0, 0.05, format = ::secs) { put("fadeInSec" to it, tag = "fade-in") }
        Slide("Sair aos poucos", audio.num("fadeOutSec") ?: 0.0, 0.0..2.0, 0.05, format = ::secs) { put("fadeOutSec" to it, tag = "fade-out") }
    }
}

/** The moods of the library's tracks (src/lib/music-moods.ts on the server). */
private val Moods = listOf(
    "beat" to "Trap e rap", "suspense" to "Suspense", "mystery" to "Mistério", "horror" to "Terror", "sad" to "Triste", "touching" to "Emocionante",
    "inspiring" to "Inspirador", "epic" to "Épico", "energy" to "Energia", "funny" to "Engraçado", "calm" to "Calmo",
)

@Composable
private fun MusicPanel(edit: Editing, music: JsonObject?, onChange: (JsonObject?, String?) -> Unit) {
    val api = LocalApi.current
    val app = LocalApp.current
    val sheets = LocalSheets.current
    val context = LocalContext.current
    val tracks = edit.open.list("music")
    val track = tracks.find { it.str("id") == music.str("trackId") }
    var mood by remember { mutableStateOf<String?>(null) }
    fun choose(id: String) = onChange((music ?: jsonOf("volume" to 0.15, "duck" to true, "duckLevel" to 0.35)).with("trackId" to id, "offsetSec" to 0), null)
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) edit.work("Enviando a música", "Música no clipe") {
            val file = Picked.of(context, uri)
            val id = api.sendFile("music", file, file.body(context) { }).obj("track").str("id")!!
            edit.reloadMusic()
            choose(id)
        }
    }
    Panel("Música", { GlassButton("Enviar", icon = Icons.Up, enabled = edit.busy == null, busy = edit.busy == "Enviando a música") { pick.launch("audio/*") } }) {
        val moods = Moods.filter { (key, _) -> tracks.any { key in it.words("moods") } }
        if (moods.isNotEmpty()) ChipRow {
            moods.forEach { (key, name) ->
                Chip(name, mood == key) {
                    // Pressed again, the next track of the mood, to hear them in turn.
                    val fits = tracks.filter { key in it.words("moods") }
                    mood = key
                    onChange((music ?: jsonOf("volume" to 0.2, "duck" to true, "duckLevel" to 0.65)).with("trackId" to fits[(fits.indexOfFirst { it.str("id") == track.str("id") } + 1) % fits.size].str("id"), "offsetSec" to 0), null)
                }
            }
        }
        Pick("Música", if (track != null) music.str("trackId")!! else "", listOf("" to "Sem música") + tracks.filter { mood == null || mood in it.words("moods") || it.str("id") == track.str("id") }.map { it.str("id")!! to "${it.str("name")} · ${clock(it.num("durationSec") ?: 0.0)}" }) { if (it.isEmpty()) onChange(null, null) else choose(it) }
        if (tracks.isEmpty()) Say("Envie uma música que você pode usar. As redes calam ou derrubam vídeos com música sem licença.")
        if (music != null && track == null) Say("Este clipe usa um som que não está nas suas músicas. Escolha outra para trocar.")
        if (music == null || track == null) return@Panel
        fun put(key: String, v: Any?) = onChange(music.with(key to v), "music-$key")
        Slide("Volume", music.num("volume") ?: 0.15, 0.0..1.0, 0.01, format = ::percent) { put("volume", it) }
        Toggle("Abaixar quando alguém fala", music.flag("duck") == true) { put("duck", it) }
        if (music.flag("duck") == true) Slide("Volume durante a fala", music.num("duckLevel") ?: 0.35, 0.0..1.0, 0.01, format = ::percent) { put("duckLevel", it) }
        Slide("Começar a música em", music.num("offsetSec") ?: 0.0, 0.0..maxOf(1.0, (track.num("durationSec") ?: 1.0) - 1), 1.0, format = ::clock) { put("offsetSec", it) }
        track.str("credit")?.takeIf { it.isNotBlank() }?.let { Say("O crédito desta música entra sozinho na legenda do post: $it") }
        ActionRow(Icons.Trash, "Apagar a música", color = Ink.Bad) {
            sheets.confirm("Apagar “${track.str("name")}”?", "Os clipes que usam esta música saem sem ela.", "Apagar", Look.Danger) { app.act("Música apagada") { api.change("DELETE", "music/${track.str("id")}"); edit.reloadMusic(); onChange(null, null) } }
        }
    }
}

@Composable
private fun PausePanel(edit: Editing) {
    val api = LocalApi.current
    val app = LocalApp.current
    val pauses = edit.state.obj("pauses") ?: jsonOf("enabled" to false, "minPauseSec" to 0.6, "ranges" to emptyList<Any>())
    val on = pauses.flag("enabled") == true
    val free = edit.busy == null
    fun find(settings: JsonObject) = edit.work("Procurando pausas") {
        val body = jsonOf("minPauseSec" to (settings.num("minPauseSec") ?: 0.6), "fillers" to (settings.flag("fillers") == true), "repeats" to (settings.flag("repeats") == true))
        val answer = api.slowly("POST", "clips/${edit.clipId}/pauses", body.with("start" to edit.start, "end" to edit.end))
        edit.setState("pauses" to body.with("enabled" to true, "ranges" to answer["ranges"]))
        if (answer.list("ranges").isEmpty()) app.tell("Nada para cortar neste clipe")
    }
    Panel("Pausas", { if (edit.busy == "Procurando pausas") Status("Procurando", Ink.Cyan) }) {
        Toggle("Cortar o silêncio", on, "Só trechos quietos: risada e som ficam.", free) { if (it) find(pauses) else edit.setState("pauses" to pauses.with("enabled" to false)) }
        if (!on) return@Panel
        Toggle("Cortar hesitações", pauses.flag("fillers") == true, "“éé”, “hã”, “um”", free) { find(pauses.with("fillers" to it)) }
        Toggle("Cortar repetições", pauses.flag("repeats") == true, "“eu eu acho”", free) { find(pauses.with("repeats" to it)) }
        var least by remember(pauses.num("minPauseSec")) { mutableDoubleStateOf(pauses.num("minPauseSec") ?: 0.6) }
        Slide("Pausa mínima", least, 0.3..2.0, 0.05, enabled = free, format = ::secs, onDone = { if (it != pauses.num("minPauseSec")) find(pauses.with("minPauseSec" to it)) }) { least = it }
        edit.scene?.let { s -> Say("${count(s.removed.size, "corte")} · ${decimal(edit.length, 1)} s → ${decimal(s.output(edit.length), 1)} s") }
        // Trimming the clip leaves new stretches unsearched.
        GlassButton("Procurar de novo", Modifier.fillMaxWidth(), icon = Icons.Retry, enabled = free) { find(pauses) }
    }
}

// --- Nota -------------------------------------------------------------------

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ScoreTool(edit: Editing) {
    val score = edit.open.obj("score")
    val total = score.num("total") ?: return Empty(Icons.Star, "Sem nota", "Este clipe foi criado à mão.")
    Panel("Nota") {
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Ring((total / 100).toFloat(), 68.dp, 5.dp) { Text("${Math.round(total)}", style = Type.Headline) }
            Text(score.str("reason").orEmpty(), Modifier.weight(1f), style = Type.Subhead, color = Ink.Secondary)
        }
        val marks = score.words("highlights")
        if (marks.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) { marks.forEach { Tag(it, Ink.Secondary) } }
        score.obj("kind")?.let { KindWords(it) }
    }
    Panel("O que contou") {
        score.list("factors").forEach { f ->
            val v = f.num("value") ?: 0.0
            val w = f.num("weight") ?: 1.0
            Measure(f.str("label").orEmpty(), (if (w != 1.0) "peso ${decimal(w, 1)} · " else "") + "${Math.round(v * 100)}", v)
        }
    }
}

/** What a kind of moment is, and how the AI looks for it. */
@Composable
fun KindWords(kind: JsonObject) = Column(Modifier.fillMaxWidth().well().padding(14.dp), Arrangement.spacedBy(8.dp)) {
    Text(kind.str("label").orEmpty(), style = Type.Headline)
    listOf("ideal" to "O ideal", "cues" to "Sinais", "framing" to "Enquadramento", "avoid" to "Evitar").forEach { (key, label) ->
        val text = kind.str(key) ?: kind.words(key).joinToString(", ").ifEmpty { null } ?: return@forEach
        Text(label, style = Type.Caption, color = LocalAccent.current.light)
        Say(text)
    }
}
