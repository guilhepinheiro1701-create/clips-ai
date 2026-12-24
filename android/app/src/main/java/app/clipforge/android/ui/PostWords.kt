/** Writing a post as each network's own composer does: # and @ bring suggestions, limits are checked, and it shows as it will look. */
package app.clipforge.android.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import app.clipforge.android.data.*
import coil3.compose.AsyncImage
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonObject
import java.net.URLEncoder

/** A caption. Typing # or @ brings what this network knows, under the field. */
@Composable
internal fun CaptionField(platform: String, value: String, label: String, lines: Int = 4, limit: Int = captionLimit(platform), hint: String = "", onChange: (String) -> Unit) {
    val api = LocalApi.current
    val app = LocalApp.current
    var field by remember { mutableStateOf(TextFieldValue(value, TextRange(value.length))) }
    // Changed from outside: a chip, or another network's words.
    if (field.text != value) field = TextFieldValue(value, TextRange(value.length))
    var focused by remember { mutableStateOf(false) }
    val typing = if (focused && field.selection.collapsed) typingAt(field.text, field.selection.start) else null
    val found = rememberSuggestions(platform, typing)
    Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
        Text(label, Modifier.padding(start = 16.dp), style = Type.Footnote, color = Ink.Secondary)
        BasicTextField(
            field, { field = it; if (it.text != value) onChange(it.text) }, Modifier.fillMaxWidth().onFocusChanged { focused = it.isFocused }.semantics { contentDescription = label },
            textStyle = Type.Body.copy(color = Ink.Primary), minLines = lines, maxLines = 10, cursorBrush = SolidColor(LocalAccent.current.color), keyboardOptions = Sentences,
        ) { inner ->
            Box(Modifier.well().heightIn(min = 52.dp).padding(horizontal = 16.dp, vertical = 14.dp)) {
                if (field.text.isEmpty()) Text(hint, style = Type.Body, color = Ink.Tertiary)
                inner()
            }
        }
        if (typing != null && found.isNotEmpty()) Column(Modifier.fillMaxWidth().well().padding(6.dp)) {
            found.forEach { s ->
                SuggestionRow(platform, s, typing.mention) {
                    val word = if (typing.mention) "@${s.str("handle")}" else "#${s.str("tag")}"
                    val text = "${field.text.take(typing.start)}$word ${field.text.drop(field.selection.start)}"
                    if (text.length <= limit) {
                        field = TextFieldValue(text, TextRange(typing.start + word.length + 1))
                        onChange(text)
                    }
                    // Someone picked from the network joins the @ directory, so the other networks can find them.
                    if (typing.mention && s.str("source") != "history") app.act {
                        app.attempt({}) {
                            api.change("POST", "social/handles", jsonOf("platform" to platform, "handle" to s.str("handle"), "name" to (s.str("name") ?: s.str("handle")), "verified" to (s.flag("verified") ?: false), "used" to true)
                                .with("avatarUrl" to s.str("avatarUrl"), "followers" to s.num("followers")))
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun rememberSuggestions(platform: String, typing: Typing?): List<JsonObject> {
    val api = LocalApi.current
    val app = LocalApp.current
    var found by remember { mutableStateOf<List<JsonObject>>(emptyList()) }
    LaunchedEffect(platform, typing?.mention, typing?.query) {
        if (typing == null) { found = emptyList(); return@LaunchedEffect }
        // Live channel lookups cost quota: wait for a pause in typing.
        delay(if (typing.mention) 400 else 150)
        val kind = if (typing.mention) "mention" else "hashtag"
        app.attempt({ found = emptyList() }) { found = api.read("social/suggest?platform=$platform&kind=$kind&q=${URLEncoder.encode(typing.query, "UTF-8")}").list(kind + "s").take(6) }
    }
    return found
}

@Composable
private fun SuggestionRow(platform: String, s: JsonObject, mention: Boolean, onPick: () -> Unit) {
    val other = platformName(s.str("from") ?: platform)
    val uses = s.num("uses")?.toInt() ?: 0
    val name = if (mention) s.str("name") ?: s.str("handle").orEmpty() else "#${s.str("tag")}"
    val about = if (mention) listOfNotNull(
        "@${s.str("handle")}", s.num("followers")?.let { "${compact(it)} ${if (platform == "youtube") "inscritos" else "seguidores"}" },
        when (s.str("source")) { "history" -> "você já marcou ${uses}x"; "other" -> "@ no $other, confira"; else -> null },
    ).joinToString(" · ") else when (s.str("source")) { "history" -> "você usou ${uses}x"; "other" -> "você usou ${uses}x no $other"; else -> "comum aqui" }
    Row(Modifier.fillMaxWidth().pressable(label = name, sink = 0.98f, onClick = onPick).heightIn(min = 48.dp).padding(horizontal = 10.dp, vertical = 6.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        if (mention) s.str("avatarUrl")?.let { AsyncImage(it, null, Modifier.size(30.dp).clip(CircleShape)) }
        Text(name, Modifier.weight(1f), style = Type.Subhead, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(about, style = Type.Footnote, color = Ink.Tertiary, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** Hashtags as chips: a tap takes one out, typing brings the network's. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun TagsField(platform: String, value: List<String>, onChange: (List<String>) -> Unit) {
    var draft by remember { mutableStateOf("") }
    fun add(text: String) {
        val new = parseTags(text).filter { t -> value.none { it.equals(t, true) } }
        if (new.isNotEmpty()) onChange(value + new)
        draft = ""
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Field(draft, "Hashtags", hint = "Escreva e toque em espaço") { if (it.lastOrNull()?.let { c -> c.isWhitespace() || c == ',' } == true) add(it) else draft = it }
        val found = rememberSuggestions(platform, draft.trimStart('#').takeIf { it.isNotEmpty() }?.let { Typing(false, it, 0) }).mapNotNull { it.str("tag") }.filter { t -> value.none { it.equals(t, true) } }
        if (draft.isNotBlank()) ChipRow { (listOf(draft.trim().trimStart('#')) + found).filter { it.isNotEmpty() }.distinctBy { it.lowercase() }.forEach { t -> Chip("#$t", false, icon = Icons.Plus) { add(t) } } }
        if (value.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            value.forEach { t -> Chip("#$t", true, icon = Icons.Close) { onChange(value - t) } }
        }
    }
}

/** What each network will refuse, and what it will only frown at. */
@Composable
internal fun Faults(list: List<Fault>) = list.forEach { Status(it.text, if (it.stops) Ink.Bad else Ink.Warn, Modifier.padding(horizontal = 6.dp)) }

/** The post as the network shows it, under the video. */
@Composable
internal fun PostPreview(platform: String, w: Draft, account: Account?) {
    val blue = androidx.compose.ui.graphics.Color(0xFF6CB8FF)
    Column(Modifier.fillMaxWidth().well().padding(16.dp), Arrangement.spacedBy(6.dp)) {
        Text(account?.label ?: "sua conta", style = Type.Subhead)
        if (platform == "youtube") Text(w.title.ifBlank { "Sem título" }, style = Type.Headline)
        val body = finalText(platform, w)
        Text(buildAnnotatedString {
            var last = 0
            Regex("[#@][\\p{L}\\p{N}._]+").findAll(body).forEach { m -> append(body.substring(last, m.range.first)); withStyle(SpanStyle(blue)) { append(m.value) }; last = m.range.last + 1 }
            append(body.substring(last))
        }, style = Type.Subhead, color = Ink.Secondary)
    }
}

/** One clip's words on every network, edited together and saved in one go. */
@Composable
internal fun ColumnScope.WordsSheet(item: ReviewItem, first: String, accounts: List<Account>, keep: (ReviewItem) -> Unit) {
    val app = LocalApp.current
    val api = LocalApi.current
    val sheets = LocalSheets.current
    var tab by remember { mutableStateOf(first) }
    var all by remember { mutableStateOf(PLATFORMS.associateWith(item::textFor)) }
    var busy by remember { mutableStateOf(false) }
    var preview by remember { mutableStateOf(false) }
    val now = all.getValue(tab)
    val words = Draft(now.title, now.caption, now.hashtags)
    fun set(p: String, t: PlatformText) { all = all + (p to t) }
    fun set(w: Draft) = set(tab, now.copy(title = w.title, caption = w.caption, hashtags = w.tags))

    Segments(PLATFORMS.map { it to platformName(it) }, tab) { tab = it }
    key(tab) {
        if (tab == "youtube") Field(now.title, "Título, ${now.title.length} de 100", keyboard = Sentences) { set(words.copy(title = it.take(100))) }
        CaptionField(tab, now.caption, "${if (tab == "youtube") "Descrição" else "Legenda"}, ${finalText(tab, words).length} de ${captionLimit(tab)}", hint = "Digite # ou @ para ver sugestões") { set(words.copy(caption = it.take(captionLimit(tab)))) }
        TagsField(tab, now.hashtags) { set(words.copy(tags = it.take(30))) }
        val quick = quickWords(tab, words, item.clip.campaign)
        if (quick.isNotEmpty()) ChipRow { quick.forEach { (label, w) -> Chip(label, false, icon = Icons.Plus) { set(w) } } }
        Faults(faults(tab, words))
        if (tab == "youtube") {
            Segments(YouTubePrivacy, now.privacy ?: "public") { set(tab, now.copy(privacy = it)) }
            Pick("Categoria", now.categoryId ?: "20", YouTubeCategories) { set(tab, now.copy(categoryId = it)) }
        }
        if (tab == "tiktok") accounts.find { it.platform == "tiktok" }?.let { TikTokPrivacy(it, now.privacy) { p -> set(tab, now.copy(privacy = p)) } }
        Toggle("Mostrar como fica", preview) { preview = it }
        if (preview) PostPreview(tab, words, accounts.find { it.platform == tab })
    }
    ActionRow(Icons.Copy, "Usar nas outras redes", "Cada @ vira o @ do mesmo canal lá") {
        app.act {
            val directory = api.read("social/handles").list("handles")
            val missing = linkedSetOf<String>()
            PLATFORMS.filter { it != tab }.forEach { to ->
                val (w, unknown) = carry(tab, to, words, directory)
                unknown.forEach { missing += "@$it (${platformName(to)})" }
                all = all + (to to all.getValue(to).copy(title = w.title, caption = w.caption, hashtags = w.tags))
            }
            if (missing.isEmpty()) app.tell("Copiado. Falta salvar") else app.tell("Copiado. Sem o @ de lá, ficou igual: ${missing.joinToString(", ")}", bad = true)
        }
    }
    GlassButton("Salvar", Modifier.fillMaxWidth(), Look.Solid, enabled = all.any { (p, t) -> t != item.textFor(p) }, busy = busy) {
        busy = true
        app.act("Salvo") {
            try {
                val changed = all.filter { (p, t) -> t != item.textFor(p) }.mapValues { (_, t) -> t.copy(title = t.title.trim(), caption = t.caption.trim()) }
                keep(api.saveTexts(item.id, changed))
                sheets.hide()
            } finally { busy = false }
        }
    }
}

/** Each creator's @ on every network: the same channel has a different one on each. */
@Composable
internal fun ColumnScope.HandlesSheet() {
    val app = LocalApp.current
    val api = LocalApi.current
    val sheets = LocalSheets.current
    var rows by remember { mutableStateOf<List<JsonObject>?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    suspend fun load() { app.attempt({ problem = it }) { rows = api.read("social/handles").list("handles") } }
    LaunchedEffect(Unit) { load() }
    Say("O @ de um canal muda de rede para rede. Ao copiar um texto para outra rede, cada @ vira o do mesmo canal lá.")
    val all = rows
    if (all == null) { Loading(problem) { app.act { load() } }; return }
    val again: () -> Unit = { sheets.show("Canais e seus @") { HandlesSheet() } }
    all.groupBy { it.str("name").orEmpty().lowercase() }.values.forEach { creator ->
        val name = creator.first().str("name").orEmpty()
        ActionRow(Icons.Mine, name, creator.joinToString(" · ") { "${platformName(it.str("platform").orEmpty())} @${it.str("handle")}" }) { sheets.show(name) { HandleSheet(name, creator, again) } }
    }
    GlassButton("Novo canal", Modifier.fillMaxWidth(), icon = Icons.Plus) { sheets.show("Novo canal") { HandleSheet("", emptyList(), again) } }
}

@Composable
private fun ColumnScope.HandleSheet(name: String, old: List<JsonObject>, onDone: () -> Unit) {
    val app = LocalApp.current
    val api = LocalApi.current
    var who by remember { mutableStateOf(name) }
    var handles by remember { mutableStateOf(PLATFORMS.associateWith { p -> old.find { it.str("platform") == p }.str("handle").orEmpty() }) }
    var busy by remember { mutableStateOf(false) }
    if (name.isEmpty()) Field(who, "Nome do canal", focus = true, keyboard = Sentences) { who = it.take(100) }
    PLATFORMS.forEach { p -> Field(handles.getValue(p), "@ no ${platformName(p)}", hint = "Sem @ nessa rede", keyboard = Exact) { handles = handles + (p to it.trim().trimStart('@').take(60)) } }
    GlassButton("Salvar", Modifier.fillMaxWidth(), Look.Solid, enabled = who.isNotBlank() && (old.isNotEmpty() || handles.values.any { it.isNotEmpty() }), busy = busy) {
        busy = true
        app.act("Salvo") {
            try {
                PLATFORMS.forEach { p ->
                    val before = old.find { it.str("platform") == p }
                    val now = handles.getValue(p)
                    if (now == before.str("handle").orEmpty()) return@forEach
                    // The new one first: a refused handle must not cost the old one.
                    if (now.isNotEmpty()) api.change("POST", "social/handles", jsonOf("platform" to p, "handle" to now, "name" to who.trim()))
                    if (before != null) api.change("DELETE", "social/handles/${before.str("id")}")
                }
                onDone()
            } finally { busy = false }
        }
    }
}
