/** The clip editor: the picture on top, its timeline under it, one tool at a time below. On its side, tools go to the right. */
package app.clipforge.android.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.clipforge.android.data.*
import kotlinx.coroutines.delay

private enum class EditTool(val label: String, val icon: ImageVector) {
    Lines("Falas", Icons.Note), Captions("Legenda", Icons.Edit), Frame("Quadro", Icons.Scan), Layers("Camadas", Icons.Overview),
    Sound("Som", Icons.Sound), Text("Texto", Icons.Send), Score("Nota", Icons.Star),
}

@Composable
fun EditorScreen(id: String) {
    val app = LocalApp.current
    val api = LocalApi.current
    val nav = LocalNav.current
    val sheets = LocalSheets.current
    val focus = LocalFocusManager.current
    val scope = rememberCoroutineScope()
    val edit = remember(id) { Editing(id, api, scope) { text, bad -> app.tell(text, bad) } }
    var problem by remember { mutableStateOf<String?>(null) }
    suspend fun load() { app.attempt({ problem = it }) { edit.load(); problem = null } }
    LaunchedEffect(edit) { load() }
    val leave: () -> Unit = {
        if (!edit.dirty) nav.back()
        else sheets.show("Sair sem salvar?") {
            Text("As mudanças deste clipe serão perdidas.", Modifier.padding(horizontal = 4.dp), color = Ink.Secondary)
            GlassButton("Salvar e sair", Modifier.fillMaxWidth(), Look.Solid) { sheets.hide(); edit.work("Salvando", "Salvo") { edit.save(); nav.back() } }
            GlassButton("Sair sem salvar", Modifier.fillMaxWidth(), Look.Danger) { sheets.hide(); nav.back() }
            GlassButton("Continuar editando", Modifier.fillMaxWidth()) { sheets.hide() }
        }
    }
    BackHandler(edit.dirty && !sheets.open, leave)
    val clip = edit.open.obj("clip")
    Lit(Accent.of(clip.str("projectId") ?: id)) {
        if (clip == null) { Column(Modifier.fillMaxSize().padding(screenPadding(0.dp))) { PageTitle("Editor") { nav.back() }; Loading(problem) { app.act { load() } } }; return@Lit }
        val reel = rememberReel(edit)
        val render = clip.obj("render")
        val rendering = render.str("status") in setOf("PENDING", "RUNNING")
        if (rendering) WhileVisible(id, 2_500) {
            app.attempt {
                edit.reloadClip()
                val now = edit.open.obj("clip")
                if (now.obj("render").str("status") == "COMPLETED") app.tell("Vídeo pronto") else if (now.obj("render").str("status") == "FAILED") app.tell(now.str("errorMessage") ?: "O vídeo falhou", true)
            }
        }
        var tool by rememberSaveable { mutableStateOf(EditTool.Lines) }
        LaunchedEffect(edit.layer) { if (edit.layer != null) tool = EditTool.Layers }
        val wide = isWide()
        val stage: @Composable (Modifier) -> Unit = { m ->
            Box(m) {
                EditorStage(edit, reel, Modifier.fillMaxSize())
                // What is being waited for, where the eyes are.
                val doing = edit.busy ?: if (rendering) "Renderizando ${(render.num("progress") ?: 0.0).toInt()}%" else null
                AnimatedVisibility(doing != null, Modifier.align(Alignment.BottomCenter).padding(10.dp), enter = fadeIn(), exit = fadeOut()) {
                    var text by remember { mutableStateOf("") }
                    if (doing != null) text = doing
                    Row(Modifier.clip(Shapes.Pill).background(Ink.Night.copy(alpha = 0.82f)).padding(horizontal = 14.dp, vertical = 9.dp), Arrangement.spacedBy(9.dp), Alignment.CenterVertically) { Spinner(15.dp); Text(text, style = Type.Footnote) }
                }
            }
        }
        val bar: @Composable () -> Unit = {
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                RoundButton(Icons.Back, "Voltar", size = 44.dp, onClick = leave)
                Text(if (wide) "${clock(edit.time)} / ${clock(edit.length)}" else edit.draft.str("title").orEmpty(), Modifier.weight(1f).padding(horizontal = 6.dp), style = Type.Subhead, color = Ink.Secondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Box(Modifier.graphicsLayer { alpha = if (edit.canUndo) 1f else 0.4f }) { RoundButton(Icons.Undo, "Desfazer", size = 44.dp) { focus.clearFocus(); edit.undo() } }
                Box(Modifier.graphicsLayer { alpha = if (edit.canRedo) 1f else 0.4f }) { RoundButton(Icons.Redo, "Refazer", size = 44.dp) { focus.clearFocus(); edit.redo() } }
                GlassButton("Salvar", look = Look.Solid, enabled = edit.dirty && edit.busy == null, busy = edit.busy == "Salvando") { focus.clearFocus(); edit.work("Salvando", "Salvo") { edit.save() } }
                RoundButton(Icons.More, "Mais ações", size = 44.dp) { edit.playing = false; sheets.show("Clipe") { ClipMenu(edit, rendering) } }
            }
        }
        val body: @Composable (Modifier) -> Unit = { m ->
            CompositionLocalProvider(LocalFontRatios provides (StyleBook.last?.ratios?.takeIf { it.isNotEmpty() } ?: LocalFontRatios.current)) {
                val pad = PaddingValues(top = 12.dp, bottom = 24.dp + WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding())
                Box(m) {
                    if (tool == EditTool.Lines) LinesTool(edit, pad)
                    else key(tool) {
                        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(pad), Arrangement.spacedBy(14.dp)) {
                            when (tool) {
                                EditTool.Captions -> CaptionTool(edit); EditTool.Frame -> FrameTool(edit, reel); EditTool.Layers -> LayersTool(edit)
                                EditTool.Sound -> SoundTool(edit); EditTool.Text -> TextTool(edit); EditTool.Score -> ScoreTool(edit); EditTool.Lines -> {}
                            }
                        }
                    }
                }
            }
        }
        val pick: (EditTool) -> Unit = { focus.clearFocus(); tool = it; if (it != EditTool.Layers) edit.layer = null }
        edit.problem?.let { p -> LaunchedEffect(p) { app.tell(p, true) } }

        if (wide) Row(Modifier.fillMaxSize().safeDrawingPadding().imePadding().padding(horizontal = 12.dp, vertical = 8.dp), Arrangement.spacedBy(14.dp)) {
            Column(Modifier.weight(1f).fillMaxHeight(), Arrangement.spacedBy(6.dp)) {
                bar()
                Row(Modifier.weight(1f).fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                    stage(Modifier.weight(1f).fillMaxHeight())
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) { Buttons(edit, reel, false) }
                }
                Timeline(edit, height = 84.dp)
            }
            Column(Modifier.weight(0.9f).fillMaxHeight()) { Tools(tool, pick); body(Modifier.weight(1f)) }
        } else {
            // The keyboard needs the room more than the picture does.
            val typing = WindowInsets.ime.asPaddingValues().calculateBottomPadding() > 80.dp
            Column(Modifier.fillMaxSize().statusBarsPadding().imePadding().padding(horizontal = 12.dp), Arrangement.spacedBy(6.dp)) {
                Spacer(Modifier.height(2.dp))
                bar()
                stage(Modifier.fillMaxWidth().height((LocalConfiguration.current.screenHeightDp * if (typing) 0.2f else 0.4f).coerceAtMost(460f).dp))
                if (!typing) { Transport(edit, reel); Timeline(edit) }
                Tools(tool, pick)
                body(Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun Transport(edit: Editing, reel: Reel?) = Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
    Text("${clock(edit.time)} / ${clock(edit.length)}", Modifier.weight(1f).padding(start = 6.dp), style = Type.Footnote, color = Ink.Secondary, maxLines = 1)
    Buttons(edit, reel)
}

@Composable
private fun Buttons(edit: Editing, reel: Reel?, play: Boolean = true) {
    val app = LocalApp.current
    fun hop(by: Int) {
        edit.playing = false
        val starts = edit.cues.map { it.num("start") ?: 0.0 }
        val next = if (by > 0) starts.firstOrNull { it > edit.time + 0.02 } else starts.lastOrNull { it < edit.time - 0.3 }
        edit.time = (next?.plus(0.01) ?: if (by > 0) edit.length else 0.0).coerceIn(0.0, edit.length)
    }
    RoundButton(Icons.Rewind, "Fala anterior", size = 42.dp) { hop(-1) }
    if (play) RoundButton(if (edit.playing) Icons.Pause else Icons.Play, if (edit.playing) "Pausar" else "Reproduzir", size = 42.dp) { edit.playing = !edit.playing }
    RoundButton(Icons.FastForward, "Próxima fala", size = 42.dp) { hop(1) }
    RoundButton(Icons.Scissors, "Dividir a fala na agulha", size = 42.dp) {
        val i = edit.cues.indexOfFirst { edit.time > (it.num("start") ?: 0.0) + 0.1 && edit.time < (it.num("end") ?: 0.0) - 0.1 }
        if (i >= 0) edit.op("type" to "split", "index" to i, "time" to edit.time) else app.tell("Leve a agulha para o meio de uma fala")
    }
    if (reel != null) RoundButton(if (reel.muted) Icons.Mute else Icons.Sound, if (reel.muted) "Ligar o som" else "Silenciar", size = 42.dp) { reel.muted = !reel.muted }
}

@Composable
private fun Tools(now: EditTool, onPick: (EditTool) -> Unit) = Row(Modifier.fillMaxWidth().glass(Shapes.Inner).padding(4.dp).horizontalScroll(rememberScrollState()), Arrangement.spacedBy(2.dp)) {
    val accent = LocalAccent.current
    EditTool.entries.forEach { t ->
        val on = t == now
        val here = remember { BringIntoViewRequester() }
        LaunchedEffect(on) { if (on) here.bringIntoView() }
        Column(
            Modifier.bringIntoViewRequester(here).pressable(role = Role.Tab, label = t.label, sink = 0.94f) { onPick(t) }.semantics { selected = on }.clip(Shapes.Small).background(if (on) accent.soft else androidx.compose.ui.graphics.Color.Transparent).widthIn(min = 62.dp).padding(vertical = 7.dp, horizontal = 6.dp),
            Arrangement.spacedBy(3.dp), Alignment.CenterHorizontally,
        ) {
            Icon(t.icon, null, Modifier.size(19.dp), if (on) accent.light else Ink.Tertiary)
            Text(t.label, style = Type.Caption, color = if (on) accent.light else Ink.Tertiary, maxLines = 1, softWrap = false)
        }
    }
}

@Composable
private fun ColumnScope.ClipMenu(edit: Editing, rendering: Boolean) {
    val app = LocalApp.current
    val api = LocalApi.current
    val nav = LocalNav.current
    val sheets = LocalSheets.current
    val context = LocalContext.current
    val clip = edit.open.obj("clip")
    val file = clip.obj("render").str("file")
    val fresh = clip.str("status") == "RENDERED" && !edit.dirty
    if (rendering) ActionRow(Icons.Close, "Cancelar o render", color = Ink.Warn) { sheets.hide(); app.act("Render cancelado") { api.cancelRender(edit.clipId); edit.reloadClip() } }
    else ActionRow(Icons.Film, if (fresh) "Renderizar de novo" else "Renderizar", if (edit.dirty) "Salva suas mudanças e gera o MP4 final" else "Gera o MP4 final", enabled = edit.busy == null) {
        sheets.hide()
        edit.work("Mandando renderizar", "Render começou") { if (edit.dirty) edit.save(); api.change("POST", "clips/${edit.clipId}/render", jsonOf("aspectRatio" to edit.aspect)); edit.reloadClip() }
    }
    if (file != null) ActionRow(Icons.Download, "Baixar na galeria", if (fresh) "" else "O último render, sem as mudanças de agora") { sheets.hide(); saveVideo(context, api, api.fileUrl(file), edit.draft.str("title").orEmpty()); app.tell("Baixando para a galeria") }
    ActionRow(Icons.Projects, "Ver o projeto", clip.str("projectName").orEmpty()) { sheets.hide(); if (edit.dirty) app.tell("Salve ou desfaça as mudanças antes de sair") else nav.navigate("project/${clip.str("projectId")}") }
    Reach(edit)
}

/** Seconds more before or after. Past what was downloaded of a stream, the server fetches that part and the editor opens again on it. */
@Composable
private fun ColumnScope.Reach(edit: Editing) {
    val app = LocalApp.current
    val api = LocalApi.current
    val sheets = LocalSheets.current
    val stream = edit.open.obj("stream")
    val bounds = edit.open.obj("bounds")
    val least = bounds.num("min") ?: 0.0
    val most = bounds.num("max") ?: edit.end
    val offset = stream.num("offset") ?: 0.0
    val whole = stream.num("durationSec")
    fun extend(before: Double, after: Double) {
        val start = edit.start - before
        val end = edit.end + after
        sheets.hide()
        if (stream == null || (start >= least - 0.01 && end <= most + 0.01)) return edit.op("type" to "trim", "start" to start.coerceAtLeast(least), "end" to end.coerceAtMost(most))
        edit.work("Buscando essa parte da live", "Clipe esticado") {
            // The server moves the clip as it is saved.
            if (edit.dirty) edit.save()
            val job = api.change("POST", "clips/${edit.clipId}/extend", jsonOf("before" to minOf(before, edit.start + offset), "after" to minOf(after, whole!! - edit.end - offset))).str("jobId")!!
            api.follow(job)
            edit.load()
        }
    }
    Panel("Esticar o clipe") {
        if (stream != null) Say("Na live, de ${clock(edit.start + offset)} a ${clock(edit.end + offset)}. O que ainda não foi baixado o servidor busca.")
        val early = if (stream != null) edit.start + offset > 0.5 else edit.start > least + 0.05
        val late = if (stream != null) edit.end + offset < whole!! - 0.5 else edit.end < most - 0.05
        FieldLabel("Começar antes")
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) { listOf(5, 15, 30, 60).forEach { s -> GlassButton("$s s", Modifier.weight(1f), enabled = early && edit.busy == null) { extend(s.toDouble(), 0.0) } } }
        FieldLabel("Terminar depois")
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) { listOf(5, 15, 30, 60).forEach { s -> GlassButton("$s s", Modifier.weight(1f), enabled = late && edit.busy == null) { extend(0.0, s.toDouble()) } } }
    }
}

/** Wait for a job to end; what it made, or why it failed. */
suspend fun Api.follow(id: String, onStep: (Double) -> Unit = {}): kotlinx.serialization.json.JsonObject? {
    while (true) {
        val job = read("jobs/$id").obj("job")
        when (job.str("status")) {
            "COMPLETED" -> return job.obj("result")
            "FAILED" -> throw ApiError(job.str("errorMessage") ?: "Não deu certo no servidor.")
            "CANCELED", "CANCELLED" -> throw ApiError("Foi cancelado.")
        }
        onStep((job.num("progress") ?: 0.0) / 100)
        delay(1_500)
    }
}
