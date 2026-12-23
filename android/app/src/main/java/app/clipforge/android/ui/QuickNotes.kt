/**
 * Respostas rápidas: the owner's ready-made fix notes. Made in Ajustes (title for the balloon, the note it sends);
 * shown as balloons where a fix is asked for (NoteSheet). One tap adds the note and sends the clip back to Claude.
 * The list lives on the server (/api/review/quick-notes), so the web and Claude see the same one.
 */
package app.clipforge.android.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import app.clipforge.android.data.QuickNote
import app.clipforge.android.data.Store
import kotlinx.serialization.builtins.ListSerializer

/** The list as last seen, so the balloons show at once; refreshed from the server each time they are drawn. */
object QuickNotesMemory { var notes by mutableStateOf<List<QuickNote>?>(null) }

private val Serializer = ListSerializer(QuickNote.serializer())

/** Keeps [QuickNotesMemory] fresh while shown: the disk copy first, then the server. */
@Composable
fun rememberQuickNotes(): List<QuickNote> {
    val app = LocalApp.current
    val api = LocalApi.current
    val context = LocalContext.current
    LaunchedEffect(api) {
        if (QuickNotesMemory.notes == null) Store.read(context, api.base.toString(), "quick-notes", Serializer)?.let { QuickNotesMemory.notes = it }
        app.attempt(onError = {}) { api.quickNotes() }?.let {
            QuickNotesMemory.notes = it
            Store.write(context, api.base.toString(), "quick-notes", Serializer, it)
        }
    }
    return QuickNotesMemory.notes.orEmpty()
}

/** The balloons above the note field. Tapping one sends it as the note and asks Claude for the fix. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun QuickNoteBalloons(notes: List<QuickNote>, enabled: Boolean, onPick: (QuickNote) -> Unit) {
    if (notes.isEmpty()) return
    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
        Text("Respostas rápidas: toque para enviar ao Claude", Modifier.padding(start = 4.dp), style = Type.Footnote, color = Ink.Secondary)
        FlowRow(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp)) {
            notes.forEach { n -> Chip(n.title, false, enabled = enabled) { onPick(n) } }
        }
    }
}

/** The same corrections as buttons that fill their column, for the desk. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun QuickGrid(notes: List<QuickNote>, enabled: Boolean, onPick: (QuickNote) -> Unit) {
    FlowRow(Modifier.fillMaxWidth(), Arrangement.spacedBy(6.dp), Arrangement.spacedBy(6.dp)) {
        notes.forEach { n ->
            Box(
                Modifier.weight(1f).widthIn(min = 80.dp).pressable(enabled, n.title) { onPick(n) }.glass(Shapes.Small).heightIn(min = 46.dp).padding(horizontal = 10.dp, vertical = 6.dp),
                Alignment.Center,
            ) { Text(n.title, style = Type.Footnote, textAlign = androidx.compose.ui.text.style.TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis) }
        }
    }
}

/** Ajustes › Respostas rápidas: add, edit, reorder and delete. Each change is saved on the server at once. */
@Composable
fun QuickNotesCard() {
    val app = LocalApp.current
    val api = LocalApi.current
    val context = LocalContext.current
    val notes = rememberQuickNotes()
    var editing by remember { mutableStateOf<Int?>(null) } // index, or -1 for a new one
    var title by remember { mutableStateOf("") }
    var text by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }

    fun save(list: List<QuickNote>, done: String? = null, after: () -> Unit = {}) {
        busy = true
        app.act(done) {
            try {
                val saved = api.setQuickNotes(list)
                QuickNotesMemory.notes = saved
                Store.write(context, api.base.toString(), "quick-notes", Serializer, saved)
                after()
            } finally { busy = false }
        }
    }
    fun open(i: Int) { editing = i; title = notes.getOrNull(i)?.title.orEmpty(); text = notes.getOrNull(i)?.text.orEmpty() }

    Column(Modifier.fillMaxWidth().well().padding(18.dp), Arrangement.spacedBy(12.dp)) {
        Text("Respostas rápidas", style = Type.Footnote, color = Ink.Secondary)
        Text(
            "Correções que você pede sempre. Elas aparecem como balões quando você adiciona uma nota: um toque manda o clipe de volta ao Claude.",
            style = Type.Footnote, color = Ink.Tertiary,
        )
        notes.forEachIndexed { i, n ->
            if (editing == i) Editor(title, text, busy, { title = it }, { text = it },
                onSave = { save(notes.toMutableList().also { it[i] = n.copy(title = title.trim(), text = text.trim()) }, "Resposta salva") { editing = null } },
                onCancel = { editing = null },
            ) else Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
                Column(Modifier.weight(1f).pressable(label = "Editar ${n.title}") { open(i) }.padding(vertical = 6.dp)) {
                    Text(n.title, style = Type.Subhead, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Text(n.text, style = Type.Caption, color = Ink.Tertiary, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
                if (i > 0) RoundButton(Icons.Up, "Subir ${n.title}", size = 40.dp) {
                    save(notes.toMutableList().also { it.add(i - 1, it.removeAt(i)) })
                }
                RoundButton(Icons.Trash, "Apagar ${n.title}", size = 40.dp) { save(notes.filterIndexed { j, _ -> j != i }, "Resposta apagada") }
            }
        }
        if (editing == -1) Editor(title, text, busy, { title = it }, { text = it },
            onSave = { save(notes + QuickNote(title = title.trim(), text = text.trim()), "Resposta criada") { editing = null } },
            onCancel = { editing = null },
        ) else if (editing == null && notes.size < 40) GlassButton("Nova resposta rápida", Modifier.fillMaxWidth(), icon = Icons.Note) { open(-1) }
    }
}

@Composable
private fun Editor(
    title: String, text: String, busy: Boolean, onTitle: (String) -> Unit, onText: (String) -> Unit, onSave: () -> Unit, onCancel: () -> Unit,
) {
    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
        Field(title, "Título do balão", hint = "Corta o silêncio", focus = true, keyboard = KeyboardOptions(KeyboardCapitalization.Sentences)) { onTitle(it.take(40)) }
        Field(text, "O que o Claude deve fazer", hint = "Corte o silêncio antes da piada e comece no gancho", lines = 3, keyboard = KeyboardOptions(KeyboardCapitalization.Sentences)) { onText(it.take(2000)) }
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp)) {
            GlassButton("Cancelar", Modifier.weight(1f), enabled = !busy) { onCancel() }
            GlassButton("Salvar", Modifier.weight(1f), Look.Solid, enabled = title.isNotBlank() && text.isNotBlank(), busy = busy) { onSave() }
        }
    }
}
