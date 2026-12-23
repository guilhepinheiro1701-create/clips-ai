/** A conversation with Lumi. The answer is written on the server, so leaving the screen never loses it. */
package app.clipforge.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import app.clipforge.android.data.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Kept while the app lives, to come back to the same conversation. */
object LumiMemory {
    var chat by mutableStateOf<String?>(null)
    var state by mutableStateOf<LumiState?>(null)
}

@Composable
fun LumiScreen(asked: String?) = Lit(LumiAccent) {
    val api = LocalApi.current
    val app = LocalApp.current
    val nav = LocalNav.current
    val sheets = LocalSheets.current
    val scope = rememberCoroutineScope()
    val keyboard = LocalSoftwareKeyboardController.current
    var chat by rememberSaveable { mutableStateOf(asked ?: LumiMemory.chat) }
    var messages by remember { mutableStateOf<List<LumiMessage>>(emptyList()) }
    var following by remember { mutableStateOf<String?>(null) }
    var text by rememberSaveable { mutableStateOf("") }
    var think by rememberSaveable { mutableStateOf(false) }
    var sending by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    val list = rememberLazyListState()
    val state = LumiMemory.state

    fun put(m: LumiMessage) { messages = messages.map { if (it.id == m.id) m else it } }
    suspend fun load() {
        app.attempt({ problem = it }) { LumiMemory.state = api.lumi(); problem = null }
        val id = chat ?: return
        app.attempt({ problem = it; if (messages.isEmpty()) { chat = null; LumiMemory.chat = null } }) {
            val fresh = api.lumiChat(id)
            // Not over an answer being read live, which is newer.
            if (chat == id && following == null) { messages = fresh; following = fresh.find { it.running }?.id }
        }
    }
    // Claude answers in its own time.
    WhileVisible(chat, 20_000) { if (!sending) load() }
    LaunchedEffect(following) {
        val id = following ?: return@LaunchedEffect
        repeat(40) {
            try { api.lumiFollow(id) { put(it) } } catch (e: CancellationException) { throw e } catch (_: Exception) { }
            if (messages.none { it.id == id && it.running }) { following = null; return@LaunchedEffect }
            delay(1_500)
        }
        following = null
    }
    // Stay at the end while it writes, unless the reader went up.
    val atEnd by remember { derivedStateOf { list.layoutInfo.let { l -> (l.visibleItemsInfo.lastOrNull()?.index ?: 0) >= l.totalItemsCount - 2 } } }
    val last = messages.lastOrNull()
    LaunchedEffect(messages.size) { if (messages.isNotEmpty()) list.scrollToItem(messages.size) }
    LaunchedEffect(last?.text?.length, last?.cards?.size, last?.status) { if (messages.isNotEmpty() && atEnd && !list.isScrollInProgress) list.scrollToItem(messages.size) }

    fun open(id: String?) { chat = id; LumiMemory.chat = id; messages = emptyList(); following = null }
    fun ask(what: String) {
        val say = what.trim()
        if (say.isEmpty() || sending || following != null) return
        keyboard?.hide()
        text = ""
        sending = true
        app.act {
            try {
                val r = api.lumiAsk(say, chat, think)
                messages = messages + r.user + r.answer
                chat = r.chatId; LumiMemory.chat = r.chatId
                following = r.answer.id
            } catch (e: Exception) { text = say; throw e } finally { sending = false }
        }
    }

    Column(Modifier.fillMaxSize().imePadding()) {
        Row(
            Modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal)).padding(horizontal = 16.dp, vertical = 8.dp),
            Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
        ) {
            RoundButton(Icons.Back, "Voltar") { nav.back() }
            Text("Lumi", Modifier.weight(1f).padding(start = 6.dp).semantics { heading() }, style = Type.Title)
            RoundButton(Icons.Star, "O que o Lumi sabe") { sheets.show("O que o Lumi sabe") { Knows(api) } }
            RoundButton(Icons.Clock, "Conversas") { sheets.show("Conversas") { Chats(chat, { sheets.hide(); open(it) }) { id -> app.act { api.lumiForget(id); if (id == chat) open(null); LumiMemory.state = api.lumi() } } } }
            RoundButton(Icons.Plus, "Nova conversa") { open(null) }
        }
        val side = WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal).asPaddingValues()
        LazyColumn(
            Modifier.weight(1f).fillMaxWidth().padding(side), list, PaddingValues(16.dp, 8.dp, 16.dp, 16.dp), verticalArrangement = Arrangement.spacedBy(22.dp), horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            if (messages.isEmpty()) item("hello") {
                if (chat != null && problem == null) Box(Modifier.fillMaxWidth().padding(top = 80.dp), Alignment.Center) { Lumi(96.dp, mood = Mood.Thinking) }
                else Hello(state, problem) { ask(it) }
            }
            items(messages, { it.id }) { m -> Message(m) { card, action, item -> app.act { put(api.lumiTap(m.id, LumiTap(card, action, item))) } } }
            if (messages.isNotEmpty()) item("end") { Spacer(Modifier.height(1.dp)) }
        }
        val off = state != null && !(state.available && state.ready)
        Column(Modifier.widthIn(max = 720.dp).align(Alignment.CenterHorizontally).windowInsetsPadding(WindowInsets.navigationBars.union(WindowInsets.displayCutout).only(WindowInsetsSides.Bottom + WindowInsetsSides.Horizontal)).padding(start = 12.dp, end = 12.dp, top = 6.dp, bottom = 10.dp).glass().padding(8.dp)) {
            val field: @Composable (Modifier) -> Unit = { shape ->
                BasicTextField(
                    text, { text = it.take(4000) }, shape.semantics { contentDescription = "Mensagem para o Lumi" }, enabled = !off, textStyle = Type.Body.copy(color = Ink.Primary), maxLines = if (isWide()) 3 else 6,
                    cursorBrush = SolidColor(LocalAccent.current.color), keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                ) { inner ->
                    Box(Modifier.padding(horizontal = 12.dp, vertical = 10.dp)) {
                        if (text.isEmpty()) Text(if (off) "O Lumi está fora do ar" else "Pergunte ou peça ao Lumi", style = Type.Body, color = Ink.Tertiary)
                        inner()
                    }
                }
            }
            val send: @Composable () -> Unit = {
                val busy = following != null
                val ready = busy || text.isNotBlank() && !sending && !off
                Box(
                    Modifier.pressable(ready, if (busy) "Parar" else "Enviar", sink = 0.9f) { if (busy) following?.let { id -> scope.launch { runCatching { api.lumiStop(id) } } } else ask(text) }
                        .size(48.dp).then(if (ready && !busy) Modifier.solid() else Modifier.clip(Shapes.Pill).background(Color.White.copy(alpha = 0.12f))),
                    Alignment.Center,
                ) {
                    if (sending) Spinner(20.dp)
                    else if (busy) Box(Modifier.size(15.dp).clip(RoundedCornerShape(4.dp)).background(Ink.Primary))
                    else Icon(Icons.Send, null, Modifier.size(20.dp), if (ready) Ink.Night else Ink.Tertiary)
                }
            }
            // On its side height is what is short: one row.
            if (isWide()) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) { field(Modifier.weight(1f)); Chip("Pensar mais", think) { think = !think }; send() }
            else {
                field(Modifier.fillMaxWidth())
                Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) { Chip("Pensar mais", think) { think = !think }; send() }
            }
        }
    }
}

/** What Lumi does while nobody asks anything. */
private val Life = listOf(Mood.Happy, Mood.Idle, Mood.Learning, Mood.Idle, Mood.Thinking)
/** Steps where it reads: its study, or a lesson from the owner. */
private val Learning = setOf("consultar_estudo", "lembrar", "aprender")

@Composable
internal fun Hello(state: LumiState?, problem: String?, onAsk: (String) -> Unit) {
    val off = problem != null || state != null && !(state.available && state.ready)
    var at by remember { mutableIntStateOf(0) }
    LaunchedEffect(Unit) { while (true) { delay(7_200); at = (at + 1) % Life.size } }
    Column(Modifier.widthIn(max = 560.dp).fillMaxWidth().padding(top = if (isWide()) 0.dp else 20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Lumi(if (isWide()) 96.dp else 148.dp, mood = if (off) Mood.Sleeping else Life[at])
        Spacer(Modifier.height(16.dp))
        Text(if (off) "O Lumi está dormindo" else "Oi, eu sou o Lumi", style = Type.Large, textAlign = TextAlign.Center)
        Text(
            problem ?: (if (off) state?.why else null) ?: "Cuido dos seus números, posts e campanhas, e passo trabalho para o Claude quando precisa.",
            Modifier.padding(top = 8.dp, start = 12.dp, end = 12.dp), style = Type.Subhead, color = Ink.Secondary, textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(22.dp))
        if (!off) state?.suggestions?.forEach { q ->
            Text(q, Modifier.fillMaxWidth().padding(bottom = 10.dp).pressable(label = q, sink = 0.98f) { onAsk(q) }.glass(Shapes.Inner).padding(horizontal = 18.dp, vertical = 16.dp), style = Type.Subhead)
        }
    }
}

@Composable
internal fun Message(m: LumiMessage, onTap: (Int, String, Int?) -> Unit) {
    val accent = LocalAccent.current
    if (m.role == "user") return Box(Modifier.widthIn(max = 720.dp).fillMaxWidth(), Alignment.CenterEnd) {
        Text(m.text, Modifier.padding(start = 48.dp).clip(RoundedCornerShape(22.dp, 22.dp, 8.dp, 22.dp)).background(accent.color.copy(alpha = 0.2f)).padding(horizontal = 16.dp, vertical = 11.dp), style = Type.Subhead)
    }
    Column(Modifier.widthIn(max = 720.dp).fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            if (m.role == "claude") Text("Resposta do Claude", style = Type.Subhead, color = accent.light)
            else {
                val step = m.steps.lastOrNull()
                val busy = m.running && m.text.isEmpty()
                Lumi(
                    if (busy) 58.dp else 38.dp, still = !m.running,
                    mood = when { !m.running -> Mood.Idle; !busy -> Mood.Talking; step?.status == "running" && step.tool in Learning -> Mood.Learning; else -> Mood.Thinking },
                )
                when {
                    m.running && m.text.isEmpty() -> Text(if (step?.status == "running") "${step.label}…" else if (step != null) "Juntando tudo…" else "Pensando…", style = Type.Subhead, color = Ink.Secondary)
                    m.steps.isNotEmpty() -> Text(m.steps.map { it.label }.distinct().joinToString(" · "), style = Type.Footnote, color = Ink.Tertiary, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
        }
        m.cards.forEachIndexed { i, c -> LumiCardView(c) { action, item -> onTap(i, action, item) } }
        if (m.text.isNotEmpty()) SelectionContainer { Written(m.text) }
        m.note?.let { Text(it, style = Type.Footnote, color = if (m.status == "failed") Ink.Bad else Ink.Warn) }
    }
}

@Composable
internal fun Written(text: String) {
    val go = openLink()
    val blocks = remember(text) { Words.blocks(text) }
    val link = LocalAccent.current.light
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        blocks.forEach { b ->
            val words = remember(b, link) { styled(b.spans, link, go) }
            if (b.mark == null) Text(words, style = Type.Body)
            else Row(Modifier.padding(start = 4.dp)) { Text(b.mark, Modifier.width(24.dp), style = Type.Body, color = link); Text(words, Modifier.weight(1f), style = Type.Body) }
        }
    }
}

private fun styled(spans: List<Span>, color: Color, go: (String) -> Unit): AnnotatedString = buildAnnotatedString {
    spans.forEach { s ->
        when (s) {
            is Span.Plain -> append(s.text)
            is Span.Bold -> withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(s.text) }
            is Span.Soft -> withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { append(s.text) }
            is Span.Code -> withStyle(SpanStyle(fontFamily = FontFamily.Monospace, background = Color.White.copy(alpha = 0.1f))) { append(s.text) }
            is Span.Link -> withLink(LinkAnnotation.Clickable(s.url, TextLinkStyles(SpanStyle(color = color, textDecoration = TextDecoration.Underline))) { go(s.url) }) { append(s.text) }
        }
    }
}

@Composable
private fun ColumnScope.Chats(open: String?, onPick: (String) -> Unit, onForget: (String) -> Unit) {
    val chats = LumiMemory.state?.chats.orEmpty()
    if (chats.isEmpty()) Text("Nenhuma conversa ainda.", style = Type.Subhead, color = Ink.Secondary)
    chats.forEach { c ->
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f).pressable(label = c.title, sink = 0.985f) { onPick(c.id) }.heightIn(min = 52.dp).padding(horizontal = 6.dp), Arrangement.Center) {
                Text(c.title, style = Type.Subhead, color = if (c.id == open) LocalAccent.current.light else Ink.Primary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                c.updatedAt.toInstant()?.let { Text(it.dayAndTime(), style = Type.Footnote, color = Ink.Tertiary) }
            }
            RoundButton(Icons.Trash, "Apagar ${c.title}", size = 40.dp, tint = Ink.Secondary) { onForget(c.id) }
        }
    }
}

@Composable
private fun ColumnScope.Knows(api: Api) {
    val app = LocalApp.current
    var known by remember { mutableStateOf<LumiKnown?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    var text by remember { mutableStateOf("") }
    LaunchedEffect(Unit) { app.attempt({ problem = it }) { known = api.lumiKnown() } }
    val k = known ?: return Loading(problem) { app.act { known = api.lumiKnown() } }
    Text("Sobre você", style = Type.Headline)
    if (k.facts.isEmpty()) Text("Nada ainda. Diga “lembra que…” na conversa, ou escreva aqui.", style = Type.Subhead, color = Ink.Secondary)
    k.facts.forEach { f ->
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(f.text, Modifier.weight(1f), style = Type.Subhead)
            RoundButton(Icons.Trash, "Esquecer: ${f.text}", size = 40.dp, tint = Ink.Secondary) { app.act { known = api.lumiUnlearn(f.id) } }
        }
    }
    Field(text, "Algo para lembrar", hint = "Ex.: não gosto de legenda amarela") { text = it.take(300) }
    GlassButton("Lembrar", Modifier.fillMaxWidth(), enabled = text.trim().length >= 3) { app.act { known = api.lumiLearn(text.trim()); text = "" } }
    Spacer(Modifier.height(6.dp))
    Text("O que você me corrigiu", style = Type.Headline)
    if (k.taught.isEmpty()) Text("Nada ainda. Quando eu errar, diga o certo na conversa: eu guardo aqui e não repito.", style = Type.Subhead, color = Ink.Secondary)
    k.taught.forEach { f ->
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(f.text, Modifier.weight(1f), style = Type.Subhead)
            RoundButton(Icons.Trash, "Esquecer: ${f.text}", size = 40.dp, tint = Ink.Secondary) { app.act { known = api.lumiUnlearn(f.id) } }
        }
    }
    Spacer(Modifier.height(6.dp))
    Text("Lições do seu canal", style = Type.Headline)
    if (k.lessons.isEmpty()) Text("Ainda faltam vídeos com métricas para eu tirar lições.", style = Type.Subhead, color = Ink.Secondary)
    k.lessons.forEach { Text(it.text, style = Type.Subhead, color = Ink.Secondary) }
}
