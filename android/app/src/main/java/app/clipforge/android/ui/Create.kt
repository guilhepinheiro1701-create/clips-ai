/** A new project from the phone: a link or a file, and the choices the site offers. */
package app.clipforge.android.ui

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.clipforge.android.data.*
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import kotlinx.serialization.json.JsonObject

private val Focus = listOf("auto" to "Automático", "podcast" to "Podcast", "gameplay" to "Gameplay", "vlog" to "Vlog", "interview" to "Entrevista", "education" to "Educação", "motivation" to "Motivação", "entertainment" to "Entretenimento", "product" to "Produto")

@Composable
fun NewProjectScreen() = Lit(Accent(165f)) {
    val app = LocalApp.current
    val api = LocalApi.current
    val nav = LocalNav.current
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    val sheets = LocalSheets.current
    var link by rememberSaveable { mutableStateOf("") }
    var uri by rememberSaveable { mutableStateOf<String?>(null) }
    var fromFile by rememberSaveable { mutableStateOf(false) }
    var name by rememberSaveable { mutableStateOf("") }
    val file = remember(uri) { uri?.let { Picked.of(context, Uri.parse(it)) } }

    var more by rememberSaveable { mutableStateOf(false) }
    var language by rememberSaveable { mutableStateOf("auto") }
    var count by rememberSaveable { mutableStateOf("auto") }
    var duration by rememberSaveable { mutableStateOf("15-45") }
    var aspect by rememberSaveable { mutableStateOf("9:16") }
    var intensity by rememberSaveable { mutableStateOf("balanced") }
    var focus by rememberSaveable { mutableStateOf("auto") }
    var caption by rememberSaveable { mutableStateOf("viral") }
    var captions by rememberSaveable { mutableStateOf(true) }
    var zoom by rememberSaveable { mutableStateOf(true) }
    var pauses by rememberSaveable { mutableStateOf(true) }
    var music by rememberSaveable { mutableStateOf(true) }
    var watch by rememberSaveable { mutableStateOf(true) }
    var headline by rememberSaveable { mutableStateOf(true) }
    var brand by rememberSaveable { mutableStateOf(true) }
    var instructions by rememberSaveable { mutableStateOf("") }
    var vocabulary by rememberSaveable { mutableStateOf("") }
    var learning by rememberSaveable { mutableStateOf<String?>(null) }
    var kit by rememberSaveable { mutableStateOf<String?>(null) }
    var vod by rememberSaveable { mutableStateOf("shorts") }
    var long by rememberSaveable { mutableStateOf("10-30") }

    var presets by remember { mutableStateOf<List<CaptionPreset>>(emptyList()) }
    var lessons by remember { mutableStateOf<List<LearningPreset>>(emptyList()) }
    var kits by remember { mutableStateOf<List<BrandKit>>(emptyList()) }
    var about by rememberSaveable { mutableStateOf("") }
    var from by rememberSaveable { mutableStateOf("") }
    var to by rememberSaveable { mutableStateOf("") }
    var action by rememberSaveable { mutableStateOf<Double?>(null) }
    var weights by remember { mutableStateOf(emptyMap<String, Double>()) }
    var factors by remember { mutableStateOf<List<JsonObject>>(emptyList()) }
    var asked by rememberSaveable { mutableStateOf(false) }

    // What another app shared.
    LaunchedEffect(app.incoming) {
        app.incoming?.let { what ->
            if (what is Source.Link) { link = what.url; fromFile = false }
            if (what is Source.FromFile) { uri = what.file.uri.toString(); fromFile = true }
            app.incoming = null
        }
    }
    LaunchedEffect(api) {
        app.attempt(onError = {}) {
            coroutineScope {
                val d = async { api.defaults() }
                val c = async { api.captionPresets() }
                val l = async { api.learningPresets() }
                val k = async { api.brandKits() }
                val f = async { api.read("settings").list("scoreFactors") }
                if (!asked) d.await().let { language = it.defaultLanguage; aspect = it.defaultAspect; count = it.defaultClipCount; duration = it.defaultDuration; brand = it.autoApplyBrandKit; asked = true }
                factors = f.await()
                presets = c.await(); lessons = l.await(); kits = k.await()
            }
        }
    }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { picked ->
        if (picked != null) {
            // The upload may outlive this screen.
            runCatching { context.contentResolver.takePersistableUriPermission(picked, Intent.FLAG_GRANT_READ_URI_PERMISSION) }
            uri = picked.toString()
        }
    }

    val url = firstLink(link)
    val stream = !fromFile && url != null && isStream(url)
    val longVideos = stream && vod == "long"
    val rangeStart = seconds(from)
    val rangeEnd = seconds(to)
    val rangeFits = (from.isBlank() || rangeStart != null) && (to.isBlank() || rangeEnd != null) && (rangeEnd == null || rangeEnd > (rangeStart ?: 0.0) + 5)

    Column(Modifier.fillMaxSize().imePadding().fadeTop(statusBarHeight()).verticalScroll(rememberScrollState()).padding(screenPadding(32.dp)), Arrangement.spacedBy(12.dp)) {
        PageTitle("Novo projeto") { nav.back() }
        Board { Group {
        Segments(listOf(false to "Link", true to "Arquivo"), fromFile) { fromFile = it }
        if (fromFile) {
            Row(Modifier.fillMaxWidth().pressable(label = "Escolher vídeo") { pick.launch(arrayOf("video/*")) }.glass().padding(20.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
                Gem(Icons.Film, 44.dp)
                Column(Modifier.weight(1f)) {
                    Text(file?.name ?: "Escolher um vídeo", style = Type.Headline, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Text(if (file == null) "MP4, MOV, MKV, WebM ou AVI" else if (file.size > 0) megabytes(file.size) else "Toque para trocar", style = Type.Footnote, color = Ink.Secondary)
                }
                Icon(Icons.Forward, null, Modifier.size(18.dp), Ink.Tertiary)
            }
        } else {
            Field(link, "Link do vídeo", hint = "YouTube, TikTok, Twitch, Kick ou .mp4", keyboard = KeyboardOptions(KeyboardCapitalization.None, false, KeyboardType.Uri, ImeAction.Done)) { link = it }
            if (link.isBlank()) GlassButton("Colar", Modifier.fillMaxWidth(), icon = Icons.Copy) { clipboard.getText()?.text?.let { link = firstLink(it) ?: it.take(500) } }
        }
        if (stream) {
            FieldLabel("É uma live. O que fazer com ela?")
            Segments(listOf("shorts" to "Cortes curtos", "long" to "Vídeos longos"), vod) { vod = it; aspect = if (it == "long") "16:9" else "9:16" }
        }
        Field(name, "Nome do projeto", hint = "Vazio, usa o título do vídeo", keyboard = KeyboardOptions(KeyboardCapitalization.Sentences)) { name = it.take(120) }

        }; Group {
        if (longVideos) { FieldLabel("Duração de cada vídeo"); Segments(listOf("5-15" to "5–15 min", "10-30" to "10–30 min", "20-60" to "20–60 min"), long) { long = it } }
        else { FieldLabel("Duração dos clipes"); Segments(listOf("15-30" to "15–30 s", "15-45" to "15–45 s", "30-60" to "30–60 s", "60-90" to "60–90 s"), duration) { duration = it } }
        FieldLabel("Quantos clipes")
        Segments(listOf("auto" to "Auto", "3" to "3", "5" to "5", "10" to "10"), count) { count = it }
        FieldLabel("Formato")
        Segments(listOf("9:16" to "9:16", "1:1" to "1:1", "16:9" to "16:9"), aspect) { aspect = it }
        if (lessons.isNotEmpty()) {
            FieldLabel("Aprendizado")
            ChipRow { Chip("Nenhum", learning == null) { learning = null }; lessons.forEach { l -> Chip(l.name, learning == l.id) { learning = l.id } } }
        }
        Field(instructions, "O que procurar, se quiser", hint = if (stream) "Os clutchs e toda vez que o chat enlouquece" else "As partes em que ele fala do pai", lines = 2, keyboard = KeyboardOptions(KeyboardCapitalization.Sentences)) { instructions = it.take(400) }

        if (!stream) {
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp)) {
                Field(from, "Só uma parte: de", Modifier.weight(1f), hint = "0:00") { from = it.take(9) }
                Field(to, "até", Modifier.weight(1f), hint = "o fim") { to = it.take(9) }
            }
            if (!rangeFits) Text("Use minutos e segundos, como 1:30. O fim precisa vir pelo menos 5 segundos depois do começo.", Modifier.padding(horizontal = 16.dp), style = Type.Footnote, color = Ink.Warn)
        }

        }; Group {
        GlassButton(if (more) "Menos opções" else "Mais opções", Modifier.fillMaxWidth(), icon = Icons.Settings) { more = !more }
        if (more) {
            FieldLabel("Idioma da fala")
            ChipRow { Languages.forEach { (id, label) -> Chip(label, language == id) { language = id } } }
            FieldLabel("Tipo de conteúdo")
            ChipRow { Focus.forEach { (id, label) -> Chip(label, focus == id) { focus = id } } }
            FieldLabel("Seleção")
            Segments(listOf("strict" to "Rigorosa", "balanced" to "Normal", "broad" to "Ampla"), intensity) { intensity = it }
            if (presets.isNotEmpty()) {
                FieldLabel("Estilo da legenda")
                ChipRow { presets.forEach { c -> Chip(c.name, caption == c.key) { caption = c.key } } }
            }
            Column(Modifier.fillMaxWidth().glass().padding(20.dp), Arrangement.spacedBy(12.dp)) {
                Toggle("Legendas", captions) { captions = it }
                Toggle("Zoom automático", zoom) { zoom = it }
                Toggle("Cortar pausas", pauses) { pauses = it }
                Toggle("Música de fundo", music, "Baixinha, escolhida pelo clima do momento") { music = it }
                Toggle("Título na tela o clipe todo", headline) { headline = it }
                if (stream) Toggle("IA assiste à live", watch, "Um modelo que enxerga percorre a live e marca o que vê na tela") { watch = it }
                Toggle("Usar o Brand Kit", brand) { brand = it }
                if (brand && kits.size > 1) ChipRow { kits.forEach { b -> Chip(b.name, (kit ?: kits.find { it.isDefault }?.id) == b.id) { kit = b.id } } }
            }
            Field(vocabulary, "Nomes e gírias", hint = "Gaules, CBLOL, Valorant") { vocabulary = it.take(400) }
            Field(about, "Descrição do projeto", hint = "Algo que ajude a achar depois", lines = 2, keyboard = Sentences) { about = it.take(1000) }
            if (!stream) Panel("Fala e ação") {
                Toggle("Escolher o equilíbrio", action != null, when (val b = action) { null -> "Automático: jogo pende para ação, podcast para fala"; in 0.0..0.149 -> "Os clipes saem do que é dito"; in 0.55001..1.0 -> "Momento barulhento vira clipe mesmo sem fala"; else -> "Mais fala, com espaço para picos no áudio" }) { action = if (it) 0.35 else null }
                action?.let { b -> Slide("Fala ou ação", b, 0.0..1.0, 0.05, format = { "${Math.round(it * 100)}% ação" }) { action = it } }
            }
            if (factors.isNotEmpty()) GlassButton(if (weights.isEmpty()) "Peso de cada critério na nota" else "Peso de cada critério, ${count(weights.size, "mudado")}", Modifier.fillMaxWidth(), icon = Icons.Chart) {
                sheets.show("Peso na nota") { FactorsSheet(factors, weights) { weights = it } }
            }
        }

        }; Group {
        val source = if (fromFile) file?.let { Source.FromFile(it) } else url?.let { Source.Link(it, if (stream) vod else null) }
        GlassButton(if (source == null) (if (fromFile) "Escolha um vídeo" else "Cole um link") else "Criar e analisar", Modifier.fillMaxWidth().padding(top = 8.dp), Look.Solid, Icons.Wand, enabled = source != null && (stream || rangeFits)) {
            startProject(context, api, name, source!!, buildJsonObject {
                put("language", language); put("clipCount", count); put("durationPreset", duration); put("aspectRatio", aspect)
                put("captionPreset", caption); put("intensity", intensity); put("focus", focus); put("applyBrandKit", brand)
                put("captions", captions); put("autoZoom", zoom); put("cutPauses", pauses); put("music", music); put("aiWatch", watch); put("headline", headline)
                if (instructions.isNotBlank()) put("instructions", instructions.trim())
                if (vocabulary.isNotBlank()) put("vocabulary", vocabulary.trim())
                if (longVideos) put("longDurationPreset", long)
                learning?.let { put("learningPreset", it) }
                if (!stream) { rangeStart?.let { put("rangeStartSec", it) }; rangeEnd?.let { put("rangeEndSec", it) }; action?.let { put("speechActionBalance", it) } }
                if (weights.isNotEmpty()) putJsonObject("weights") { factors.forEach { f -> val key = f.str("key")!!; put(key, weights[key] ?: f.num("weight") ?: 1.0) } }
            }, kit.takeIf { brand }, about)
            app.tell("Começou. Você pode sair desta tela")
            nav.popBackStack()
            nav.navigate("projects") { launchSingleTop = true }
        }
        Text("O envio continua em segundo plano. Você acompanha em Projetos.", Modifier.padding(horizontal = 16.dp), style = Type.Footnote, color = Ink.Tertiary)
        } }
    }
}

@Composable
private fun ColumnScope.FactorsSheet(factors: List<JsonObject>, first: Map<String, Double>, onChange: (Map<String, Double>) -> Unit) {
    var now by remember { mutableStateOf(first) }
    fun set(next: Map<String, Double>) { now = next; onChange(next) }
    Say("O padrão serve para quase tudo. Zero ignora o critério.")
    factors.forEach { f ->
        val key = f.str("key").orEmpty()
        val usual = f.num("weight") ?: 1.0
        Slide(f.str("word").orEmpty(), now[key] ?: usual, 0.0..3.0, 0.1) { v -> set(if (kotlin.math.abs(v - usual) < 0.05) now - key else now + (key to v)) }
    }
    GlassButton("Voltar ao padrão", Modifier.fillMaxWidth(), icon = Icons.Retry, enabled = now.isNotEmpty()) { set(emptyMap()) }
}

fun megabytes(bytes: Long) = if (bytes >= 1L shl 30) "%.1f GB".format(bytes / (1L shl 30).toDouble()) else "%.0f MB".format((bytes / (1L shl 20).toDouble()).coerceAtLeast(1.0))

/** What is being sent or saved right now, and how the last ones ended. */
@Composable
fun TransfersPanel(modifier: Modifier = Modifier) {
    val nav = LocalNav.current
    val list = Transfers.list
    if (list.isEmpty()) return
    Column(modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
        list.reversed().forEach { t ->
            Row(
                Modifier.fillMaxWidth().then(if (t.done && t.route != null) Modifier.pressable(label = "Abrir ${t.name}") { nav.navigate(t.route); Transfers.dismiss(t.id) } else Modifier).glass().padding(16.dp),
                Arrangement.spacedBy(14.dp), Alignment.CenterVertically,
            ) {
                Box(Modifier.size(40.dp), Alignment.Center) {
                    when {
                        t.error != null -> Icon(Icons.Alert, "Falhou", Modifier.size(24.dp), Ink.Bad)
                        t.done -> Icon(Icons.Check, "Pronto", Modifier.size(24.dp), Ink.Good)
                        t.fraction != null -> Ring(t.fraction, 40.dp, 4.dp) { Text("${(t.fraction * 100).toInt()}", style = Type.Caption) }
                        else -> Spinner(24.dp)
                    }
                }
                Column(Modifier.weight(1f)) {
                    Text(t.name, style = Type.Subhead, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(t.error ?: t.step, style = Type.Footnote, color = if (t.error != null) Ink.Bad else Ink.Secondary)
                }
                RoundButton(Icons.Close, if (t.active) "Cancelar" else "Dispensar", size = 40.dp) { if (t.active) Transfers.cancel(t.id) else Transfers.dismiss(t.id) }
            }
        }
    }
}
