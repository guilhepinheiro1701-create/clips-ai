/**
 * One clip being edited. The draft is the PATCH that saves it (src/services/clip-draft.ts): plain fields change here at
 * once and the server answers how they look; cuts, splits and anything that needs its rules are asked for as operations.
 */
package app.clipforge.android.ui

import android.graphics.BitmapFactory
import android.util.Base64
import androidx.compose.runtime.*
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import app.clipforge.android.data.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.*

private const val STEPS = 60

@Stable
class Editing(val clipId: String, private val api: Api, private val scope: CoroutineScope, private val tell: (String, Boolean) -> Unit) {
    var open by mutableStateOf<JsonObject?>(null); private set
    var draft by mutableStateOf(JsonObject(emptyMap())); private set
    private var saved by mutableStateOf(JsonObject(emptyMap()))
    var scene by mutableStateOf<Scene?>(null); private set
    /** Clip seconds: 0 is the clip's first frame. */
    var time by mutableDoubleStateOf(0.0)
    var playing by mutableStateOf(false)
    /** What the server is doing for us right now, by name, or null. */
    var busy by mutableStateOf<String?>(null); private set
    var problem by mutableStateOf<String?>(null)
    /** The caption and the layer picked, by index and by id. */
    var cue by mutableStateOf<Int?>(null)
    var layer by mutableStateOf<String?>(null)
    /** Pictures of texts and drawings, by what they show. */
    val art = mutableStateMapOf<String, ImageBitmap>()
    private val undone = mutableStateListOf<JsonObject>()
    private val done = mutableStateListOf<JsonObject>()
    private var lastTag: String? = null
    private var lastAt = 0L
    private var asking = false
    private var askAgain = false

    val canUndo get() = done.isNotEmpty()
    val canRedo get() = undone.isNotEmpty()
    val dirty get() = draft != saved
    val start get() = draft.num("start") ?: 0.0
    val end get() = draft.num("end") ?: 0.0
    val length get() = (end - start).coerceAtLeast(0.01)
    val cues get() = draft.list("captions")
    val state get() = draft.obj("editorState") ?: JsonObject(emptyMap())
    val design get() = state.obj("design") ?: JsonObject(emptyMap())
    val aspect get() = draft.str("aspectRatio") ?: "9:16"
    val source get() = open.obj("source")
    val choices get() = open.obj("choices")
    val media get() = open.list("media")
    fun choice(key: String) = choices.list(key).map { it.str("value").orEmpty() to it.str("label").orEmpty() }

    suspend fun load() {
        val answer = api.read("clips/$clipId/editor")
        val fresh = answer.obj("draft") ?: throw ApiError("Este clipe não abriu.")
        open = answer
        draft = fresh
        saved = fresh
        done.clear(); undone.clear()
        time = time.coerceIn(0.0, length)
        cue = null
        problem = null
        look()
    }

    /** The clip's own row again: its render moves on by itself. */
    suspend fun reloadClip() {
        val c = api.read("clips/$clipId").obj("clip") ?: return
        open = open.with("clip" to open.obj("clip").with("status" to c.str("status"), "render" to c["render"], "errorMessage" to c["errorMessage"], "thumbnailKey" to c["thumbnailKey"]))
    }
    suspend fun reloadMedia() { open = open.with("media" to (api.read("media")["media"] ?: JsonArray(emptyList()))) }
    suspend fun reloadMusic() { open = open.with("music" to (api.read("music")["tracks"] ?: JsonArray(emptyList()))) }

    // --- Changing ---------------------------------------------------------------

    private fun remember(tag: String?) {
        val now = System.currentTimeMillis()
        // A slider being dragged, or a line being typed, is one step back.
        if (tag == null || tag != lastTag || now - lastAt > 700 || done.isEmpty()) {
            done += draft
            if (done.size > STEPS) done.removeAt(0)
        }
        undone.clear()
        lastTag = tag
        lastAt = now
    }

    fun change(tag: String? = null, how: (JsonObject) -> JsonObject) {
        val next = how(draft)
        if (next == draft) return
        remember(tag)
        draft = next
        ask()
    }
    fun set(vararg fields: Pair<String, Any?>, tag: String? = null) = change(tag) { it.with(*fields) }
    fun setState(vararg fields: Pair<String, Any?>, tag: String? = null) = change(tag) { it.with("editorState" to it.obj("editorState").with(*fields)) }
    fun setDesign(tag: String? = null, how: (JsonObject) -> JsonObject) = change(tag) { d ->
        val state = d.obj("editorState")
        d.with("editorState" to state.with("design" to how(state.obj("design") ?: JsonObject(emptyMap()))))
    }
    /** Change one item of a design's list ("layers", "broll"…). */
    fun setItem(list: String, id: String, vararg fields: Pair<String, Any?>, tag: String? = null) = setDesign(tag?.let { "$id-$it" }) { d ->
        d.with(list to d.list(list).map { if (it.str("id") == id) it.with(*fields) else it })
    }
    fun addItem(list: String, item: JsonObject) = setDesign { it.with(list to it.list(list) + item) }
    fun dropItem(list: String, id: String) = setDesign { d -> d.with(list to d.list(list).filter { it.str("id") != id }) }

    fun undo() { val back = done.removeLastOrNull() ?: return; undone += draft; restore(back) }
    fun redo() { val next = undone.removeLastOrNull() ?: return; done += draft; restore(next) }
    private fun restore(to: JsonObject) {
        lastTag = null
        // Undoing a cut keeps the needle on the same second of the video.
        val at = start + time
        draft = to
        time = (at - start).coerceIn(0.0, length)
        cue = null
        ask()
    }

    /** Ask the server to change the draft by its own rules. [name] is what the screen says while it works. */
    fun op(vararg fields: Pair<String, Any?>, name: String? = null, tag: String? = null, failed: () -> Unit = {}, then: () -> Unit = {}) {
        if (name != null) { if (busy != null) return; busy = name }
        scope.launch {
            try {
                var tries = 0
                while (true) {
                    val before = draft
                    val answer = post(before, jsonOf(*fields))
                    // Something was typed meanwhile: do it again over that.
                    if (draft !== before && tries++ < 3) continue
                    val at = start + time
                    remember(tag)
                    draft = answer.obj("draft") ?: before
                    if (fields.any { it.second == "trim" }) time = (at - start).coerceIn(0.0, length)
                    show(answer)
                    problem = null
                    break
                }
                then()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                failed()
                tell(e.message ?: "Não deu certo.", true)
            } finally {
                if (name != null) busy = null
            }
        }
    }

    /** How the draft looks now, asked for a moment after it rests and never twice at once. */
    private fun ask() {
        if (asking) { askAgain = true; return }
        asking = true
        scope.launch {
            try {
                do {
                    askAgain = false
                    delay(160)
                    look()
                } while (askAgain)
                problem = null
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                problem = e.message
            } finally {
                asking = false
            }
        }
    }

    private suspend fun look() {
        val sent = draft
        val answer = post(sent, null)
        // The server fills in what a new layer leaves out.
        if (draft === sent) answer.obj("draft")?.let { full -> draft = full; if (saved === sent) saved = full }
        show(answer)
    }

    private suspend fun post(d: JsonObject, op: JsonObject?) = api.slowly("POST", "clips/$clipId/editor", jsonOf("draft" to d, "have" to art.keys.toList()).with("op" to op))

    private suspend fun show(answer: JsonObject) {
        val (next, pictures) = withContext(Dispatchers.Default) {
            val s = json.decodeFromJsonElement<Scene>(answer.obj("scene") ?: throw ApiError("O servidor não montou a prévia."))
            s to s.layers.mapNotNull { l -> val key = l.artKey; val data = l.art; if (key != null && data != null) picture(data)?.let { key to it } else null }
        }
        pictures.forEach { (key, image) -> art[key] = image }
        if (art.size > 80) { val used = next.layers.mapNotNull { it.artKey }.toSet(); art.keys.toList().filter { it !in used }.forEach(art::remove) }
        scene = next
    }

    // --- Saving -----------------------------------------------------------------

    suspend fun save() {
        val sent = draft
        val title = sent.str("title")?.trim().orEmpty().ifEmpty { "Clipe sem título" }
        api.change("PATCH", "clips/$clipId", sent.with("title" to title, "thumbnailTime" to (sent.num("thumbnailTime") ?: start).coerceIn(start, end)))
        saved = sent
        reloadClip()
    }

    /** Run something slow with its name on screen. */
    fun work(name: String, doneText: String? = null, block: suspend () -> Unit) {
        if (busy != null) return
        busy = name
        scope.launch {
            try { block(); doneText?.let { tell(it, false) } } catch (e: CancellationException) { throw e } catch (e: Exception) { tell(e.message ?: "Não deu certo.", true) } finally { busy = null }
        }
    }

    /** The frame at [at] as the export would draw it. */
    suspend fun frame(at: Double, width: Int): ImageBitmap? {
        val bytes = api.picture("clips/$clipId/editor/frame", jsonOf("draft" to draft, "time" to at.coerceIn(0.0, (length - 0.05).coerceAtLeast(0.0)), "width" to width))
        return withContext(Dispatchers.Default) { BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap() }
    }
}

fun picture(base64: String): ImageBitmap? = runCatching { Base64.decode(base64, Base64.DEFAULT).let { BitmapFactory.decodeByteArray(it, 0, it.size) }?.asImageBitmap() }.getOrNull()

/** An id no other item has. */
fun freshId(kind: String) = "$kind-${System.currentTimeMillis().toString(36)}${(0..999).random().toString(36)}"
