/** Legendas: the caption styles, each playing its own sample, and every control the renderer reads. The site's /templates. */
package app.clipforge.android.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.withInfiniteAnimationFrameNanos
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.clipforge.android.data.*
import kotlinx.serialization.json.JsonObject

/** The styles, the ready-made looks and the fonts, once read. */
class StyleBook(val styles: List<JsonObject>, val presets: List<JsonObject>, val fonts: List<JsonObject>) {
    val ratios = fonts.associate { it.str("value").orEmpty() to (it.num("emRatio") ?: 0.86) }
    val fontNames = fonts.map { it.str("value").orEmpty() to it.str("label").orEmpty() }
    companion object {
        var last: StyleBook? = null
        suspend fun read(api: Api) = api.read("caption-styles").let { StyleBook(it.list("styles"), it.list("presets"), it.list("fonts")) }.also { last = it }
    }
}

private val Sample = run {
    val words = listOf("Essa", "jogada", "mudou", "tudo", "na", "final")
    listOf(jsonOf("start" to 0, "end" to words.size * 0.42, "text" to words.joinToString(" "), "words" to words.mapIndexed { i, w -> mapOf("w" to w, "s" to i * 0.42, "e" to (i + 1) * 0.42) }, "emphasis" to listOf(1, 5)))
}

/** One clock for every card, so they all say the same word at once. */
@Composable
private fun sampleTime(): State<Double> = produceState(1.0) {
    val length = 6 * 0.42 + 0.6
    val start = withInfiniteAnimationFrameNanos { it }
    while (true) withInfiniteAnimationFrameNanos { value = (it - start) / 1e9 % length }
}

@Composable
fun StylesScreen() = Lit(Accent(75f)) {
    val app = LocalApp.current
    val api = LocalApi.current
    val nav = LocalNav.current
    val sheets = LocalSheets.current
    var book by remember { mutableStateOf(StyleBook.last) }
    var problem by remember { mutableStateOf<String?>(null) }
    var open by remember { mutableStateOf<JsonObject?>(null) }
    suspend fun load() { app.attempt({ problem = it }) { book = StyleBook.read(api); problem = null } }
    LaunchedEffect(Unit) { load() }
    val b = book
    val now = open
    CompositionLocalProvider(LocalFontRatios provides (b?.ratios?.takeIf { it.isNotEmpty() } ?: LocalFontRatios.current)) {
        if (b != null && now != null) {
            BackHandler { open = null }
            StyleEditor(b, now, { open = null }) { style -> open = style; app.act { load() } }
            return@CompositionLocalProvider
        }
        val time = sampleTime()
        LazyVerticalGrid(
            GridCells.Adaptive(156.dp), Modifier.fillMaxSize().fadeTop(statusBarHeight()), contentPadding = screenPadding(32.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            fun wide(key: String, content: @Composable () -> Unit) = item(key, { GridItemSpan(maxLineSpan) }) { content() }
            wide("head") { PageTitle("Legendas") { nav.back() } }
            wide("say") { Text("Escolha um modelo e ajuste do seu jeito. O que aparece aqui é o que sai no vídeo.", Modifier.padding(horizontal = 6.dp), style = Type.Subhead, color = Ink.Secondary) }
            if (b == null) { wide("load") { Loading(problem) { app.act { load() } } }; return@LazyVerticalGrid }
            val (ready, mine) = b.styles.partition { it.flag("isSystem") == true }
            if (mine.isNotEmpty()) wide("mine") { SectionTitle("Seus estilos") }
            items(mine, { it.str("id")!! }) { s ->
                StyleCard(s, null, { time.value }, {
                    sheets.confirm("Apagar “${s.str("name")}”?", "Os clipes que já usam este estilo continuam iguais.", "Apagar", Look.Danger) { app.act("Estilo apagado") { api.change("DELETE", "caption-styles/${s.str("id")}"); load() } }
                }) { open = s }
            }
            wide("ready") { SectionTitle("Modelos") }
            items(ready, { it.str("id")!! }) { s -> StyleCard(s, b.presets.find { it.str("key") == s.str("presetKey") }?.str("note"), { time.value }) { open = s } }
        }
    }
}

@Composable
private fun StyleCard(s: JsonObject, note: String?, time: () -> Double, onDelete: (() -> Unit)? = null, onOpen: () -> Unit) {
    Column(Modifier.pressable(label = "Editar ${s.str("name")}", onClick = onOpen).glass().padding(10.dp), Arrangement.spacedBy(7.dp)) {
        SampleFrame(s.obj("config") ?: JsonObject(emptyMap()), time, Modifier.fillMaxWidth().height(104.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(s.str("name").orEmpty(), Modifier.weight(1f).padding(start = 4.dp), style = Type.Subhead, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (onDelete != null) RoundButton(Icons.Trash, "Apagar ${s.str("name")}", size = 38.dp, onClick = onDelete)
        }
        note?.let { Text(it, Modifier.padding(horizontal = 4.dp), style = Type.Caption, color = Ink.Tertiary, maxLines = 3, overflow = TextOverflow.Ellipsis) }
    }
}

/** The part of a 9:16 frame the captions sit on. */
@Composable
internal fun SampleFrame(config: JsonObject, time: () -> Double, modifier: Modifier) = BoxWithConstraints(
    modifier.clip(Shapes.Small).background(Brush.linearGradient(listOf(Color(0xFF2A2F3A), Color(0xFF101216)))).clipToBounds(),
    when (config.str("position")) { "top" -> Alignment.TopCenter; "center" -> Alignment.Center; else -> Alignment.BottomCenter },
) {
    val tall: Dp = maxWidth * 16 / 9
    // Captions that sit far from the edge would leave a low card: bring that part of the frame into it.
    val away = tall * (config.num("marginY") ?: 0.16).toFloat() - maxHeight * 0.25f
    val shift = when (config.str("position")) { "center" -> 0.dp; "top" -> -away.coerceAtLeast(0.dp); else -> away.coerceAtLeast(0.dp) }
    CaptionArt(Sample, config, time(), tall, Modifier.offset(y = shift).wrapContentHeight(when (config.str("position")) { "top" -> Alignment.Top; "center" -> Alignment.CenterVertically; else -> Alignment.Bottom }, unbounded = true))
}

@Composable
private fun StyleEditor(book: StyleBook, style: JsonObject, onBack: () -> Unit, onSaved: (JsonObject) -> Unit) {
    val app = LocalApp.current
    val api = LocalApi.current
    val system = style.flag("isSystem") == true
    var draft by remember(style) { mutableStateOf(style.obj("config") ?: JsonObject(emptyMap())) }
    var name by remember(style) { mutableStateOf(style.str("name").orEmpty() + if (system) " (meu)" else "") }
    var busy by remember { mutableStateOf(false) }
    val time = sampleTime()
    val save: () -> Unit = {
        busy = true
        app.act(if (system) "Salvo nos seus estilos" else "Estilo salvo") {
            try {
                val answer = if (system) api.change("POST", "caption-styles", jsonOf("name" to name.trim(), "config" to draft).with("presetKey" to style.str("presetKey")))
                else api.change("PATCH", "caption-styles/${style.str("id")}", jsonOf("name" to name.trim(), "config" to draft))
                answer.obj("style")?.let(onSaved)
            } finally { busy = false }
        }
    }
    Column(Modifier.fillMaxSize().imePadding().padding(screenPadding(0.dp)), Arrangement.spacedBy(12.dp)) {
        PageTitle(style.str("name").orEmpty(), { GlassButton(if (system) "Salvar cópia" else "Salvar", look = Look.Solid, enabled = name.isNotBlank() && draft.isNotEmpty(), busy = busy, onClick = save) }, onBack)
        // The sample stays in view while the controls go by.
        SampleFrame(draft, { time.value }, Modifier.fillMaxWidth().height(if (isWide()) 90.dp else 150.dp))
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(bottom = 32.dp), Arrangement.spacedBy(12.dp)) {
            if (system) Say("Este é um modelo pronto: salvar cria uma cópia sua.")
            Field(name, "Nome", keyboard = Sentences) { name = it.take(80) }
            StyleControls(draft, book, style.str("presetKey"), { draft = it }) { draft = draft.with(*it) }
        }
    }
}

private fun px(v: Double) = "${if (v == Math.rint(v)) v.toLong().toString() else "%.1f".format(v).replace('.', ',')} px"
private fun percent(v: Double) = "${Math.round(v * 100)}%"

/** Every caption control. [onPreset] replaces the whole look; [onChange] some of its fields. */
@Composable
fun StyleControls(style: JsonObject, book: StyleBook, preset: String?, onPreset: (JsonObject) -> Unit, onChange: (Array<Pair<String, Any?>>) -> Unit) {
    fun set(vararg c: Pair<String, Any?>) = onChange(arrayOf(*c))
    fun n(key: String, or: Double) = style.num(key) ?: or
    var picked by remember { mutableStateOf(preset) }
    @Composable fun slide(label: String, key: String, from: Double, to: Double, step: Double, format: (Double) -> String) = Slide(label, n(key, from), from..to, step, format = format) { set(key to it) }
    Board {
        Panel("Modelo") {
            ChipRow {
                book.presets.forEach { p ->
                    val c = p.obj("config")
                    Column(
                        Modifier.pressable(label = p.str("name")) { picked = p.str("key"); c?.let(onPreset) }.width(104.dp).clip(Shapes.Small).background(Color.White.copy(alpha = 0.06f))
                            .then(if (picked == p.str("key")) Modifier.border(1.5.dp, LocalAccent.current.color, Shapes.Small) else Modifier).padding(7.dp),
                        Arrangement.spacedBy(6.dp), Alignment.CenterHorizontally,
                    ) {
                        SampleFrame(c ?: JsonObject(emptyMap()), { 1.0 }, Modifier.fillMaxWidth().height(56.dp))
                        Text(p.str("name").orEmpty(), style = Type.Caption, maxLines = 1)
                    }
                }
            }
        }
        Panel("Letra") {
            Pick("Fonte", style.str("fontFamily") ?: "Inter", book.fontNames.ifEmpty { listOf("Inter" to "Inter") }) { set("fontFamily" to it) }
            Pick("Peso", n("fontWeight", 700.0).toInt(), listOf(400 to "Normal", 500 to "Média", 600 to "Seminegrito", 700 to "Negrito", 800 to "Extra negrito", 900 to "Preta")) { set("fontWeight" to it) }
            Segments(listOf("none" to "Normal", "upper" to "MAIÚSCULA", "lower" to "minúscula"), style.str("textCase") ?: "none") { set("textCase" to it) }
            slide("Tamanho", "fontSize", 20.0, 160.0, 2.0, ::px)
            slide("Espaço entre letras", "letterSpacing", -2.0, 16.0, 0.5, ::px)
        }
        Panel("Cores") {
            listOf(listOf("Texto" to "color", "Destaque" to "highlightColor"), listOf("Contorno" to "strokeColor", "Fundo" to "backgroundColor"), listOf("Sombra" to "shadowColor")).forEach { pair ->
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp)) { pair.forEach { (label, key) -> Colour(label, style.str(key) ?: "#ffffff", Modifier.weight(1f)) { set(key to it) } }; if (pair.size == 1) Spacer(Modifier.weight(1f)) }
            }
            slide("Contorno", "strokeWidth", 0.0, 16.0, 0.5, ::px)
            slide("Opacidade do fundo", "backgroundOpacity", 0.0, 1.0, 0.05, ::percent)
            slide("Sombra", "shadowBlur", 0.0, 30.0, 1.0, ::px)
        }
        Panel("Posição") {
            Segments(listOf("top" to "Em cima", "center" to "No meio", "bottom" to "Embaixo"), style.str("position") ?: "bottom") { set("position" to it) }
            slide("Distância da borda", "marginY", 0.02, 0.45, 0.01, ::percent)
            slide("Letras por linha", "maxCharsPerLine", 8.0, 60.0, 1.0, ::whole)
            slide("Máximo de linhas", "maxLines", 1.0, 4.0, 1.0, ::whole)
            slide("Palavras por vez", "wordsPerCue", 0.0, 12.0, 1.0) { if (it == 0.0) "Automático" else whole(it) }
        }
        Panel("Movimento") {
            Pick("Animação", style.str("animation") ?: "none", listOf("none" to "Nenhuma", "fade" to "Surgir", "pop" to "Pop", "slide-up" to "Subir", "karaoke" to "Karaokê (usa o tempo das palavras)", "active-word" to "Destacar a palavra falada", "word-by-word" to "Uma palavra por vez")) { set("animation" to it) }
            Toggle("Destacar palavras-chave", style.flag("highlightKeywords") == true, "Pinta as palavras fortes na cor de destaque.") { set("highlightKeywords" to it) }
            Toggle("Palavras-chave em maiúscula", style.flag("uppercaseKeywords") == true) { set("uppercaseKeywords" to it) }
        }
    }
}
