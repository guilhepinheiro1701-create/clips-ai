/** Everything that can be done to a clip or a project from the phone, and the sheets that do it. */
package app.clipforge.android.ui

import android.content.Context
import android.content.Intent
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import app.clipforge.android.AppModel
import app.clipforge.android.data.*
import kotlinx.serialization.json.*
import java.time.Instant
import java.time.LocalTime
import java.time.YearMonth
import java.time.ZoneId

private val Capital = KeyboardOptions(KeyboardCapitalization.Sentences)

private fun share(context: Context, uri: android.net.Uri) {
    val send = Intent(Intent.ACTION_SEND).setType("video/mp4").putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    runCatching { context.startActivity(Intent.createChooser(send, "Compartilhar clipe").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
}

@Composable
fun ClipToolsPanel(clip: Clip, onClip: (Clip) -> Unit, pause: () -> Unit) {
    val app = LocalApp.current
    val api = LocalApi.current
    val nav = LocalNav.current
    val sheets = LocalSheets.current
    val context = LocalContext.current
    val file = clip.render?.file
    val rendering = clip.render?.status in setOf("PENDING", "RUNNING")
    fun again() = app.act { onClip(api.clip(clip.id)) }

    Panel("Editar") {
        ActionRow(Icons.Wand, "Editor completo", "Legenda, camadas, efeitos, sons, enquadramento e cortes") { pause(); nav.navigate("editor/${clip.id}") }
        ActionRow(Icons.Scissors, "Ajustar o corte", "${clock(clip.start)} até ${clock(clip.end)} do vídeo") { pause(); sheets.show("Ajustar o corte") { TrimSheet(clip, onClip) } }
        ActionRow(Icons.Edit, "Editar os textos", "Título, descrição, gancho e hashtags. A IA pode reescrever") { sheets.show("Textos do clipe") { ClipTextSheet(clip, onClip) } }
        Segments(listOf("9:16" to "9:16", "1:1" to "1:1", "16:9" to "16:9"), clip.aspectRatio) { ratio ->
            if (ratio != clip.aspectRatio) app.act("Formato $ratio. Renderize para ver") { onClip(api.editClip(clip.id, buildJsonObject { put("aspectRatio", ratio) })) }
        }
    }
    Panel("Vídeo") {
        if (rendering) ActionRow(Icons.Close, "Cancelar o render", "Em ${clip.render!!.progress.toInt()}%") { app.act("Render cancelado") { api.cancelRender(clip.id); onClip(api.clip(clip.id)) } }
        else ActionRow(Icons.Film, if (file == null) "Renderizar" else "Renderizar de novo", if (clip.stale) "O clipe mudou depois do último render" else "Gera o MP4 final", if (clip.stale) Ink.Warn else Ink.Primary) {
            app.act("Render começou") { api.render(clip.id); onClip(api.clip(clip.id)) }
        }
        if (file != null) {
            ActionRow(Icons.Download, "Baixar na galeria") { saveVideo(context, api, api.fileUrl(file), clip.title); app.tell("Baixando para a galeria") }
            ActionRow(Icons.Share, "Compartilhar", "Baixa e manda para o WhatsApp ou outro app") {
                saveVideo(context, api, api.fileUrl(file), clip.title) { share(context.applicationContext, it) }
                app.tell("Baixando para compartilhar")
            }
            ActionRow(Icons.Review, "Mandar para a revisão") { app.act("Na revisão") { api.submitForReview(clip.id) } }
        }
        ActionRow(Icons.Copy, "Duplicar", "Outra versão para testar") { app.act("Duplicado") { val copy = api.duplicateClip(clip.id); nav.navigate("clip/${copy.id}") } }
        ActionRow(Icons.Projects, "Ver o projeto", clip.projectName) { nav.navigate("project/${clip.projectId}") }
        ActionRow(Icons.Trash, "Apagar o clipe", color = Ink.Bad) {
            sheets.confirm("Apagar este clipe?", "O clipe e os vídeos renderizados dele somem do servidor. O que já foi postado continua nas redes.", "Apagar", Look.Danger) {
                app.act("Clipe apagado") { api.deleteClip(clip.id); nav.back() }
            }
        }
    }
    LaunchedEffect(rendering) { if (!rendering) again() }
}

/** Move either end by a tenth or a second. */
@Composable
private fun ColumnScope.TrimSheet(clip: Clip, onClip: (Clip) -> Unit) {
    val app = LocalApp.current
    val api = LocalApi.current
    val sheets = LocalSheets.current
    var start by remember { mutableDoubleStateOf(clip.start) }
    var end by remember { mutableDoubleStateOf(clip.end) }
    var busy by remember { mutableStateOf(false) }
    @Composable fun edge(name: String, value: Double, onMove: (Double) -> Unit) = Column(Modifier.fillMaxWidth().well().padding(14.dp), Arrangement.spacedBy(10.dp)) {
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
            Text(name, style = Type.Subhead, color = Ink.Secondary)
            Text(precise(value), style = Type.Headline)
        }
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(6.dp)) {
            listOf(-1.0 to "−1 s", -0.1 to "−0,1", 0.1 to "+0,1", 1.0 to "+1 s").forEach { (by, label) ->
                Box(Modifier.weight(1f).pressable(label = "$name $label") { onMove(Math.round((value + by) * 10) / 10.0) }.glass(Shapes.Pill).heightIn(min = 46.dp), Alignment.Center) { Text(label, style = Type.Subhead) }
            }
        }
    }
    edge("Começo", start) { start = it.coerceIn(0.0, end - 0.5) }
    edge("Fim", end) { end = it.coerceAtLeast(start + 0.5) }
    Text("Duração: ${precise(end - start)}. Era ${precise(clip.end - clip.start)}. As legendas acompanham o corte novo; depois é só renderizar.", Modifier.padding(horizontal = 4.dp), style = Type.Footnote, color = Ink.Secondary)
    GlassButton("Salvar", Modifier.fillMaxWidth(), Look.Solid, enabled = start != clip.start || end != clip.end, busy = busy) {
        busy = true
        app.act("Corte salvo. Renderize para ver") { try { onClip(api.editClip(clip.id, buildJsonObject { put("start", start); put("end", end) })); sheets.hide() } finally { busy = false } }
    }
}

private fun precise(s: Double) = "%d:%04.1f".format(java.util.Locale.forLanguageTag("pt-BR"), (s / 60).toInt(), s % 60)

@Composable
private fun ColumnScope.ClipTextSheet(clip: Clip, onClip: (Clip) -> Unit) {
    val app = LocalApp.current
    val api = LocalApi.current
    val sheets = LocalSheets.current
    var now by remember { mutableStateOf(clip) }
    var title by remember { mutableStateOf(clip.title) }
    var description by remember { mutableStateOf(clip.description) }
    var hook by remember { mutableStateOf(clip.hook) }
    var tags by remember { mutableStateOf(clip.hashtags.joinToString(" ") { "#${it.trimStart('#')}" }) }
    var tries by remember { mutableIntStateOf(1) }
    var busy by remember { mutableStateOf<String?>(null) }
    Field(title, "Título", keyboard = Capital) { title = it.take(200) }
    Field(description, "Descrição", lines = 3, keyboard = Capital) { description = it.take(3000) }
    Field(hook, "Gancho", lines = 2, keyboard = Capital) { hook = it.take(500) }
    Field(tags, "Hashtags", hint = "#futebol #shorts") { tags = it }
    GlassButton("Reescrever com a IA", Modifier.fillMaxWidth(), icon = Icons.Wand, enabled = busy == null, busy = busy == "ai") {
        busy = "ai"
        app.act {
            try {
                now = api.rewriteTexts(clip.id, tries++)
                title = now.title; description = now.description; hook = now.hook; tags = now.hashtags.joinToString(" ") { "#${it.trimStart('#')}" }
                onClip(now)
            } finally { busy = null }
        }
    }
    GlassButton("Salvar", Modifier.fillMaxWidth(), Look.Solid, enabled = busy == null && title.isNotBlank(), busy = busy == "save") {
        busy = "save"
        app.act("Salvo") {
            try {
                onClip(api.editClip(clip.id, buildJsonObject {
                    put("title", title.trim()); put("description", description.trim()); put("hook", hook.trim())
                    putJsonArray("hashtags") { parseTags(tags).forEach { add(it) } }
                }))
                sheets.hide()
            } finally { busy = null }
        }
    }
}

/** A project's own menu. */
fun SheetHost.projectMenu(app: AppModel, api: Api, project: Project, job: Job?, goTo: (String) -> Unit, gone: () -> Unit, reload: () -> Unit) = show("Projeto") {
    val running = job?.status in setOf("PENDING", "RUNNING")
    ActionRow(Icons.Edit, "Mudar o nome") {
        show("Nome do projeto") {
            var name by remember { mutableStateOf(project.name) }
            Field(name, "Nome", focus = true, keyboard = Capital) { name = it.take(120) }
            GlassButton("Salvar", Modifier.fillMaxWidth(), Look.Solid, enabled = name.isNotBlank()) { hide(); app.act("Salvo") { api.renameProject(project.id, name.trim()); reload() } }
        }
    }
    ActionRow(Icons.Scissors, "Criar um clipe", "Escolha o começo e o fim no vídeo") { show("Novo clipe") { NewClipSheet(project, goTo = goTo) } }
    when {
        running -> ActionRow(Icons.Close, "Cancelar a análise", color = Ink.Warn) { hide(); app.act("Cancelado") { api.cancelJob(job!!.id); reload() } }
        project.status == "FAILED" && job != null -> ActionRow(Icons.Retry, "Tentar de novo", "Continua de onde parou") { hide(); app.act("Tentando de novo") { api.retryJob(job.id); reload() } }
        else -> ActionRow(Icons.Retry, "Analisar de novo", "Procura os melhores momentos outra vez") {
            confirm("Analisar de novo?", "Os clipes que você não mexeu são trocados pelos novos.", "Analisar") { app.act("Análise começou") { api.process(project.id); reload() } }
        }
    }
    ActionRow(Icons.Trash, "Apagar o projeto", color = Ink.Bad) {
        confirm("Apagar este projeto?", "O vídeo, os clipes e os renders dele somem do servidor. Não dá para desfazer.", "Apagar", Look.Danger) {
            app.act("Projeto apagado") { api.deleteProject(project.id); gone() }
        }
    }
}

@Composable
internal fun ColumnScope.NewClipSheet(project: Project, at: Double? = null, goTo: (String) -> Unit) {
    val app = LocalApp.current
    val api = LocalApi.current
    val sheets = LocalSheets.current
    var from by remember { mutableStateOf(at?.let(::clock).orEmpty()) }
    var to by remember { mutableStateOf(at?.let { clock(minOf(it + 45, project.video?.durationSec?.takeIf { d -> d > 0 } ?: Double.MAX_VALUE)) }.orEmpty()) }
    var title by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val start = seconds(from)
    val end = seconds(to)
    val length = project.video?.durationSec ?: 0.0
    if (length > 0) Text("O vídeo tem ${clock(length)}.", Modifier.padding(horizontal = 4.dp), color = Ink.Secondary)
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp)) {
        Field(from, "Começo", Modifier.weight(1f), hint = "1:23") { from = it.take(9) }
        Field(to, "Fim", Modifier.weight(1f), hint = "1:58") { to = it.take(9) }
    }
    Field(title, "Título", hint = "Opcional", keyboard = Capital) { title = it.take(200) }
    val fine = start != null && end != null && end - start >= 0.5 && (length <= 0 || end <= length)
    if (start != null && end != null && !fine) Text("O fim precisa vir depois do começo e caber no vídeo.", Modifier.padding(horizontal = 4.dp), style = Type.Footnote, color = Ink.Warn)
    GlassButton("Criar o clipe", Modifier.fillMaxWidth(), Look.Solid, Icons.Scissors, enabled = fine, busy = busy) {
        busy = true
        app.act("Clipe criado") { try { val clip = api.createClip(project.id, start!!, end!!, title); sheets.hide(); goTo("clip/${clip.id}") } finally { busy = false } }
    }
}

/** "83", "1:23" or "1:02:03,5" in seconds. */
fun seconds(text: String): Double? {
    val parts = text.trim().replace(',', '.').split(':')
    if (parts.size > 3) return null
    return parts.fold(0.0) { sum, part -> sum * 60 + (part.toDoubleOrNull()?.takeIf { it >= 0 } ?: return null) }
}

/** A day and a time still to come. */
fun SheetHost.pickTime(title: String, button: String, now: Instant? = null, onPick: (Instant) -> Unit) = show(title) {
    val start = remember { now?.local() ?: Instant.now().local().plusHours(1) }
    var day by remember { mutableStateOf(start.toLocalDate()) }
    var month by remember { mutableStateOf(YearMonth.from(day)) }
    var time by remember { mutableStateOf(LocalTime.of(start.hour, if (now == null) 0 else start.minute)) }
    MonthHeader(month, earliest = YearMonth.now()) { month = it }
    MonthGrid(month, day, emptyMap(), earliest = Instant.now().local().toLocalDate()) { day = it }
    TimeWheels(time) { time = it }
    val at = day.atTime(time).atZone(ZoneId.systemDefault()).toInstant()
    GlassButton("$button · ${at.dayAndTime()}", Modifier.fillMaxWidth(), Look.Solid, Icons.Clock, enabled = at > Instant.now()) { hide(); onPick(at) }
}
