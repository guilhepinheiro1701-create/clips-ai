/**
 * Ajustes: the site's /settings on the phone, one screen a part. A key, token or file goes to the server and is
 * never shown back; a new MCP token is on screen only while this page is open.
 */
package app.clipforge.android.ui

import android.content.ClipboardManager
import android.content.Context
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.clipforge.android.Overview
import app.clipforge.android.data.*
import app.clipforge.android.live.Face
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import okio.buffer
import okio.source
import java.time.ZoneId

private class Part(val id: String, val name: String, val detail: String, val icon: ImageVector, val hue: Float)

private val Parts by lazy {
    listOf(
        Part("account", "Sua conta", "Nome e e-mail", Icons.People, 285f), Part("projects", "Novos projetos", "O que já vem escolhido", Icons.Wand, 165f),
        Part("social", "Redes sociais", "Contas para postar", Icons.Send, 252f), Part("likes", "Curtidas", "Quem curte seus posts", Icons.Heart, 0f),
        Part("ai", "IA", "Quem escolhe os clipes", Icons.Cpu, 345f),
        Part("mcp", "Claude", "Conectar pelo MCP e pedidos do Lumi", Icons.Tools, 28f), Part("push", "Avisos no celular", "Push do Google e ntfy", Icons.Bell, 78f),
        Part("taste", "Seu gosto", "O que as edições ensinaram", Icons.Star, 130f), Part("cookies", "Cookies do YouTube", "Quando o link é recusado", Icons.Inbox, 50f),
        Part("server", "Servidor", "O que está funcionando", Icons.Server, 210f),
    )
}

@Composable
fun SettingsScreen(overview: Overview) = Lit(Accent(210f)) {
    val nav = LocalNav.current
    Column(Modifier.fillMaxSize().fadeTop(statusBarHeight()).verticalScroll(rememberScrollState()).padding(screenPadding(32.dp)), Arrangement.spacedBy(12.dp)) {
        PageTitle("Ajustes") { nav.back() }
        Board {
            Group { Parts.forEach { p -> PartRow(p.icon, p.hue, p.name, if (p.id == "social") overview.accounts.size.let { if (it == 0) "Nenhuma conta ainda" else count(it, "conta conectada", "contas conectadas") } else p.detail) { nav.navigate("settings/${p.id}") } } }
            Group {
                PartRow(Icons.FastForward, 20f, "Modos de postagem", "Manual, Regrado ou Sem leis") { nav.navigate("modes") }
                PartRow(Icons.Bell, 28f, "Notificações do app", "O que avisar, como juntar, silêncio") { nav.navigate("notify-settings") }
                PartRow(Icons.Overview, 190f, "Widgets", "${Face.entries.size + 1} cards para a tela inicial") { nav.navigate("widgets") }
                PartRow(Icons.Clock, 225f, "Ao vivo e Now Bar", "Contagem e números na barra do celular") { nav.navigate("live-settings") }
                PartRow(Icons.Wand, 150f, "Rotinas da Samsung", "O ClipForge no “Se” e no “Então” do app Rotinas") { nav.navigate("routines") }
                PartRow(Icons.Moon, 300f, "Modo descanso", "Celular deitado passando os números") { nav.navigate("rest-settings") }
                PartRow(Icons.Trophy, 85f, "Viewx", "Conta, intervalo e custos") { nav.openTab(Tab.Ranking) }
            }
        }
    }
}

@Composable
private fun PartRow(icon: ImageVector, hue: Float, name: String, detail: String, onClick: () -> Unit) = Row(
    Modifier.fillMaxWidth().pressable(label = name, sink = 0.98f, onClick = onClick).padding(vertical = 9.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically,
) {
    Gem(icon, 42.dp, Accent(hue))
    Column(Modifier.weight(1f)) { Text(name, style = Type.Headline); Text(detail, style = Type.Footnote, color = Ink.Secondary) }
    Icon(Icons.Forward, null, Modifier.size(18.dp), Ink.Tertiary)
}

@Composable
fun SettingsPart(id: String) {
    val part = Parts.find { it.id == id } ?: Parts.first()
    Lit(Accent(part.hue)) {
        val nav = LocalNav.current
        Column(Modifier.fillMaxSize().imePadding().fadeTop(statusBarHeight()).verticalScroll(rememberScrollState()).padding(screenPadding(32.dp)), Arrangement.spacedBy(12.dp)) {
            PageTitle(part.name) { nav.back() }
            when (part.id) {
                "projects" -> NewProjects(); "social" -> Social(); "likes" -> Likes(); "ai" -> Engine(); "mcp" -> Mcp(); "push" -> PushSettings(); "taste" -> Taste(); "cookies" -> Cookies(); "server" -> ServerState()
                else -> Account()
            }
        }
    }
}

/** One answer of the server, read on arrival, and the calls that change it. */
class Setting(private val app: app.clipforge.android.AppModel, val api: Api, private val path: String) {
    var data by mutableStateOf<JsonObject?>(null)
    var problem by mutableStateOf<String?>(null)
    var busy by mutableStateOf(false)
        private set

    suspend fun load() = app.attempt({ problem = it }) { data = api.read(path); problem = null }
    fun retry() = app.act { load() }

    /** [work] may answer the new state; without one it is read again. */
    fun run(done: String? = null, work: suspend Api.() -> JsonObject?) {
        if (busy) return
        busy = true
        app.act(done) { try { val next = api.work(); if (next != null) data = next else load() } finally { busy = false } }
    }
}

@Composable
private fun setting(path: String): Setting {
    val app = LocalApp.current
    val api = LocalApi.current
    val s = remember(path) { Setting(app, api, path) }
    LaunchedEffect(s) { s.load() }
    return s
}

@Composable
private fun Setting.Ready(content: @Composable (JsonObject) -> Unit) { data?.let { content(it) } ?: Loading(problem) { retry() } }

private fun date(iso: String?, pattern: String) = iso.toInstant()?.atZone(ZoneId.systemDefault())?.format(ptBr(pattern))

// --- Account and new projects ------------------------------------------------

@Composable
private fun Account() {
    val s = setting("settings")
    s.Ready { d ->
        val a = d.obj("account")
        var name by remember(a) { mutableStateOf(a.str("name").orEmpty()) }
        Panel("Quem é você") {
            Column { Text(a.str("email").orEmpty(), style = Type.Headline); date(a.str("createdAt"), "MMMM 'de' yyyy")?.let { Say("Desde $it", Ink.Tertiary) } }
            Field(name, "Seu nome", keyboard = Sentences) { name = it.take(80) }
            if (name.trim() != a.str("name")) GlassButton("Salvar", Modifier.fillMaxWidth(), Look.Solid, enabled = name.isNotBlank(), busy = s.busy) { s.run("Nome salvo") { change("PATCH", "settings", jsonOf("name" to name.trim())) } }
        }
    }
}

val Languages = listOf(
    "auto" to "Detectar sozinho", "pt" to "Português", "en" to "Inglês", "es" to "Espanhol", "fr" to "Francês", "de" to "Alemão", "it" to "Italiano", "nl" to "Holandês", "ja" to "Japonês", "ko" to "Coreano", "zh" to "Chinês", "hi" to "Hindi",
)

@Composable
private fun NewProjects() {
    val s = setting("settings")
    s.Ready { d ->
        val v = d.obj("settings")
        // Shown at once; a refusal puts the old answer back.
        fun set(key: String, value: Any) { val before = d; s.data = d.with("settings" to v.with(key to value)); s.run { try { change("PATCH", "settings", jsonOf(key to value)) } catch (e: Exception) { s.data = before; throw e } } }
        Board {
            Panel("O que já vem escolhido") {
                FieldLabel("Formato"); Segments(listOf("9:16" to "9:16", "1:1" to "1:1", "16:9" to "16:9"), v.str("defaultAspect").orEmpty()) { set("defaultAspect", it) }
                FieldLabel("Clipes por vídeo"); Segments(listOf("auto" to "Auto", "3" to "3", "5" to "5", "10" to "10"), v.str("defaultClipCount").orEmpty()) { set("defaultClipCount", it) }
                FieldLabel("Duração"); Segments(listOf("15-30" to "15–30 s", "15-45" to "15–45 s", "30-60" to "30–60 s", "60-90" to "60–90 s"), v.str("defaultDuration").orEmpty()) { set("defaultDuration", it) }
                Pick("Idioma falado", v.str("defaultLanguage") ?: "auto", Languages) { set("defaultLanguage", it) }
            }
            Panel("Sozinho") {
                Toggle("Usar minha marca", v.flag("autoApplyBrandKit") == true, "Cores e marca d'água já ligadas nos novos projetos") { set("autoApplyBrandKit", it) }
                Toggle("Zoom automático", v.flag("autoZoom") == true, "Aproxima quando a voz sobe. Desligar vale para todos os clipes, até os prontos; o zoom do editor continua") { set("autoZoom", it) }
                Toggle("E-mail quando terminar", v.flag("emailNotifications") == true, "Os avisos no sino aparecem sempre") { set("emailNotifications", it) }
            }
        }
    }
}

// --- Networks ----------------------------------------------------------------

private val Opens = mapOf(
    "yt-analytics.readonly" to "tempo assistido, curva de retenção, origem das views, público e inscritos por vídeo", "yt-analytics-monetary.readonly" to "receita e CPM, se o canal for monetizado",
    "video.list" to "views, curtidas, comentários e envios de cada vídeo", "user.info.stats" to "seguidores e total de curtidas",
    "instagram_manage_insights" to "views, alcance, tempo assistido, envios e salvamentos de cada Reel, e o público", "instagram_manage_comments" to "o texto dos comentários",
    "read_insights" to "views, tempo assistido, retenção e seguidores ganhos por Reel, e os números da Página", "pages_read_user_content" to "o texto dos comentários",
)

private class Console(val url: String, val name: String, val id: String, val secret: String)
private fun console(platform: String) = when (platform) {
    "youtube" -> Console("https://console.cloud.google.com/apis/credentials", "Google Cloud", "Client ID", "Client secret")
    "tiktok" -> Console("https://developers.tiktok.com/apps", "TikTok for Developers", "Client key", "Client secret")
    else -> Console("https://developers.facebook.com/apps", "Meta for Developers", "App ID", "App secret")
}
private fun accountName(a: JsonObject) = a.str("handle")?.let { "@" + it.trimStart('@') } ?: a.str("name").orEmpty()

/** Networks that would tell more if the owner let them, and the way there. */
@Composable
fun MoreNumbers() {
    val nav = LocalNav.current
    val closed = setting("analytics/access").data.list("accounts").filter { a -> a.list("permissions").any { it.flag("granted") == false } }.mapNotNull { it.str("platform") }
    if (closed.isEmpty()) return
    Column(Modifier.fillMaxWidth().glass().padding(18.dp), Arrangement.spacedBy(12.dp)) {
        Say("Dá para ler mais números de ${closed.map(::platformName).let { if (it.size > 1) it.dropLast(1).joinToString(", ") + " e " + it.last() else it[0] }}: retenção, alcance, público.")
        GlassButton("Liberar métricas", Modifier.fillMaxWidth(), icon = Icons.Chart) { nav.navigate("settings/social") }
    }
}

@Composable
private fun Social() {
    val app = LocalApp.current
    val s = setting("social")
    // Asks the platforms themselves, so it comes after the page.
    val access = setting("analytics/access")
    s.Ready { d ->
        Board {
            d.list("platforms").forEach { p ->
                val id = p.str("id")!!
                key(id) {
                    Network(p, d.list("accounts").filter { it.str("platform") == id }, access.data.list("accounts").find { it.str("platform") == id }, s) {
                        app.act { s.load(); access.load(); app.refresh() }
                    }
                }
            }
        }
        Say("Pelas APIs oficiais, com os seus próprios apps de desenvolvedor. Segredos e logins ficam criptografados no seu servidor.", Ink.Tertiary)
    }
}

/**
 * Signing in on the network's site, in the browser: it stops at an address that does not load, which the owner
 * pastes in [Form]. It survives the trip there and back.
 */
private class SignIn(private val id: String, private val s: Setting, private val app: app.clipforge.android.AppModel, private val open: (String) -> Unit, pending: MutableState<String?>, pasted: MutableState<String>, private val onDone: () -> Unit) {
    var pending by pending
    var pasted by pasted

    /** [ask] is what the server wants to know: `metrics`, or `fan` for an account that only likes (its id to sign in again). */
    fun start(vararg ask: Pair<String, Any>) = s.run {
        val r = change("POST", "social/oauth/start", jsonOf("platform" to id, *ask))
        pending = r.str("redirectUri"); pasted = ""
        r.str("authorizeUrl")?.let(open)
        null
    }

    fun finish() = s.run { val a = change("POST", "social/oauth/finish", jsonOf("url" to pasted)).obj("account"); pending = null; app.tell("${a?.let(::accountName) ?: "Conta"} conectada"); onDone(); null }

    @Composable
    fun Form() {
        val context = LocalContext.current
        val to = pending ?: return
        Column(Modifier.fillMaxWidth().well().padding(16.dp), Arrangement.spacedBy(10.dp)) {
            Say("Aprove na página que abriu. Ela vai parar em $to, que não carrega: é assim mesmo. Copie o endereço inteiro da barra do navegador e cole aqui.")
            Field(pasted, "Endereço copiado", hint = "$to?code=…", keyboard = Exact) { pasted = it.trim() }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                GlassButton("Colar", Modifier.weight(1f), icon = Icons.Copy) { pasted = context.pasted().orEmpty().trim() }
                GlassButton("Concluir", Modifier.weight(1f), Look.Solid, enabled = pasted.isNotBlank(), busy = s.busy) { finish() }
            }
        }
    }
}

@Composable
private fun signIn(id: String, s: Setting, onDone: () -> Unit): SignIn {
    val app = LocalApp.current
    val links = LocalUriHandler.current
    val pending = rememberSaveable { mutableStateOf<String?>(null) }
    val pasted = rememberSaveable { mutableStateOf("") }
    return SignIn(id, s, app, { url -> runCatching { links.openUri(url) }.onFailure { app.tell("Nenhum navegador abriu o link.", true) } }, pending, pasted, onDone)
}

/** On each network, the account that posts and the owner's other ones, each with a switch to like every new post. */
@Composable
private fun Likes() {
    val s = setting("social/likes")
    s.Ready { d ->
        Say("As contas ligadas curtem cada vídeo novo 2 minutos depois de postar.")
        Board { d.list("likes").forEach { n -> key(n.str("platform")) { LikesOf(n, s) } } }
        Say("Use só contas suas. São até $MOST_LIKERS por rede além da que posta, porque muitas contas curtindo os mesmos vídeos pode contar como engajamento falso. O TikTok não deixa apps curtirem.", Ink.Tertiary)
    }
}

private const val MOST_LIKERS = 3

@Composable
private fun LikesOf(n: JsonObject, s: Setting) {
    val sheets = LocalSheets.current
    val nav = LocalNav.current
    val id = n.str("platform")!!
    val accounts = n.list("accounts")
    val fans = n.list("fans")
    val sign = signIn(id, s) {}
    val missing = if (id == "youtube") "Falta sua permissão no Google. Conecte de novo e aceite a parte de gerenciar o YouTube." else "Falta a permissão ${n.str("permission")}. Confira se ela está no seu app da Meta e conecte de novo."
    Panel(platformName(id)) {
        n.obj("guide")?.let { Guide(it) }
        if (accounts.isEmpty()) {
            Say("Nenhuma conta posta aqui ainda.")
            GlassButton("Conectar em Redes sociais", Modifier.fillMaxWidth(), icon = Icons.Send) { nav.navigate("settings/social") }
            return@Panel
        }
        Liker(id, accounts.first(), accounts.joinToString { accountName(it) }, "Posta e curte os próprios vídeos", n, null, missing, s) { sign.start() }
        fans.forEach { f ->
            val fan = f.str("id")!!
            key(fan) {
                Liker(id, f, accountName(f), "Só curte. Nada é postado nela", f, fan, missing, s, {
                    sheets.confirm("Remover ${accountName(f)}?", "O login dela é apagado e ela para de curtir.", "Remover", Look.Danger) { s.run("Conta removida") { change("DELETE", "social/likes?platform=$id&fan=${android.net.Uri.encode(fan)}") } }
                }) { sign.start("fan" to fan) }
            }
        }
        sign.Form()
        if (fans.size < MOST_LIKERS) {
            GlassButton("Adicionar outra conta", Modifier.fillMaxWidth(), icon = Icons.Plus, busy = s.busy) { sign.start("fan" to true) }
            Say(when (id) {
                "youtube" -> "Na página do Google, escolha a outra conta."
                "instagram" -> "Ela precisa ser Business ou Creator, ligada a uma Página sua. Se a Meta abrir com a conta antiga, toque em editar as configurações e marque a nova."
                else -> "A Meta só deixa Páginas curtirem. Se ela abrir com a Página antiga, toque em editar as configurações e marque a nova."
            }, Ink.Tertiary)
        }
    }
}

/** The network's whole path, from nothing to the first like, as the server tells it (src/social/like-guides.ts). */
@Composable
private fun Guide(guide: JsonObject) {
    val links = LocalUriHandler.current
    var open by rememberSaveable { mutableStateOf(false) }
    ActionRow(Icons.Note, "Como fazer, passo a passo", if (open) "Fechar" else "Da permissão até a primeira curtida") { open = !open }
    if (!open) return
    Column(Modifier.fillMaxWidth().well().padding(16.dp), Arrangement.spacedBy(20.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) { Text("Você precisa de", style = Type.Headline); Say(guide.str("needs").orEmpty()) }
        guide.list("parts").forEachIndexed { i, part ->
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("${i + 1}. ${part.str("title")}", style = Type.Headline)
                part.words("steps").forEachIndexed { at, step ->
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) { Text("${at + 1}", Modifier.width(16.dp), style = Type.Footnote, color = Ink.Tertiary); Box(Modifier.weight(1f)) { Say(step) } }
                }
                part.obj("link")?.let { l -> GlassButton(l.str("label").orEmpty(), Modifier.fillMaxWidth(), icon = Icons.External) { runCatching { links.openUri(l.str("href").orEmpty()) } } }
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("Se der errado", style = Type.Headline)
            guide.list("trouble").forEach { t -> Column { Text(t.str("when").orEmpty(), style = Type.Body); Say(t.str("do").orEmpty(), Ink.Tertiary) } }
        }
        Say("Escrito em dezembro de 2026. As redes às vezes trocam o nome de um menu.", Ink.Tertiary)
    }
}

/** One account that likes. [fan] is its id when it is not the one that posts. */
@Composable
private fun Liker(platform: String, who: JsonObject, name: String, role: String, like: JsonObject, fan: String?, missing: String, s: Setting, onRemove: (() -> Unit)? = null, onConnect: () -> Unit) {
    val app = LocalApp.current
    val on = like.flag("on") == true
    fun ask(vararg more: Pair<String, Any>) = jsonOf("platform" to platform, *more).let { if (fan == null) it else it.with("fan" to fan) }
    Column(Modifier.fillMaxWidth().well().padding(14.dp), Arrangement.spacedBy(10.dp)) {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Avatar(who.str("avatarUrl"), who.str("name").orEmpty(), size = 38.dp)
            Column(Modifier.weight(1f)) { Text(name, style = Type.Headline); Say(role, Ink.Tertiary) }
            onRemove?.let { RoundButton(Icons.Close, "Remover $name", size = 38.dp, onClick = it) }
        }
        Toggle("Curtir os posts novos", on, enabled = !s.busy) { to -> s.run { change("PUT", "social/likes", ask("on" to to)) } }
        if (like.flag("granted") == false) {
            Say(missing, Ink.Warn)
            GlassButton("Conectar de novo", Modifier.fillMaxWidth(), icon = Icons.External, busy = s.busy, onClick = onConnect)
        } else if (on) {
            (like.num("liked") ?: 0.0).toInt().takeIf { it > 0 }?.let { Say(if (it == 1) "1 vídeo curtido" else "$it vídeos curtidos", Ink.Tertiary) }
            like.str("problem")?.let { Say("A última curtida falhou: $it", Ink.Warn) }
            GlassButton("Testar no último post", Modifier.fillMaxWidth(), icon = Icons.Heart, busy = s.busy) {
                s.run {
                    val answer = change("POST", "social/likes", ask())
                    val r = answer.obj("result")
                    if (r.flag("done") == true) app.tell("Curtiu: ${r.str("title").orEmpty()}") else app.tell("Não curtiu: ${r.str("error").orEmpty()}", true)
                    answer
                }
            }
        }
    }
}

@Composable
private fun Network(p: JsonObject, accounts: List<JsonObject>, access: JsonObject?, s: Setting, onChange: () -> Unit) {
    val app = LocalApp.current
    val sheets = LocalSheets.current
    val links = LocalUriHandler.current
    val context = LocalContext.current
    val id = p.str("id")!!
    val config = p.obj("config")
    val ready = config.flag("ready") == true
    val site = console(id)
    var form by rememberSaveable { mutableStateOf(!ready) }
    val sign = signIn(id, s, onChange)
    val locked = access.list("permissions").filter { it.flag("granted") == false }
    Panel(platformName(id), {
        Status(
            if (accounts.isNotEmpty()) count(accounts.size, "conta") else if (ready) "Nenhuma conta" else "Falta o app",
            if (accounts.any { it.str("lastError") != null }) Ink.Bad else if (accounts.isNotEmpty()) Ink.Good else Ink.Tertiary, Modifier.padding(end = 8.dp),
        )
    }) {
        accounts.forEach { a ->
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) { Text(accountName(a), style = Type.Headline); a.str("lastError")?.let { Say(it, Ink.Bad) } }
                RoundButton(Icons.Close, "Desconectar ${accountName(a)}", size = 42.dp) {
                    sheets.confirm("Desconectar ${accountName(a)}?", "O login é apagado. O histórico de posts fica.", "Desconectar", Look.Danger) { app.act("Conta desconectada") { s.api.change("DELETE", "social/accounts/${a.str("id")}"); onChange() } }
                }
            }
        }
        if (ready) GlassButton(if (accounts.isEmpty()) "Conectar" else "Conectar de novo ou outra", Modifier.fillMaxWidth(), if (accounts.isEmpty()) Look.Solid else Look.Glass, Icons.External, busy = s.busy) { sign.start() }
        sign.Form()
        if (accounts.isNotEmpty() && locked.isNotEmpty()) Column(Modifier.fillMaxWidth().well().padding(16.dp), Arrangement.spacedBy(10.dp)) {
            Say("Dá para ler mais números desta rede: ${locked.joinToString("; ") { l -> l.str("permission").orEmpty().let { Opens[it.substringAfterLast('/')] ?: it } }}.")
            Steps(*access.words("how").toTypedArray())
            GlassButton("Abrir ${site.name}", Modifier.fillMaxWidth(), icon = Icons.External) { runCatching { links.openUri(site.url) } }
            GlassButton("Liberar métricas", Modifier.fillMaxWidth(), Look.Solid, Icons.Chart, busy = s.busy) { sign.start("metrics" to true) }
        }
        if (accounts.isNotEmpty()) access.str("problem")?.let { Say("Métricas: " + if ("can no longer be read" in it) "o login salvo não abre mais. Conecte a conta de novo." else it, Ink.Warn) }
        ActionRow(Icons.Tools, "App de desenvolvedor", if (form) "Fechar" else if (ready) "Pronto. Toque para mudar" else "Preencha para conectar") { form = !form }
        if (form) {
            var client by remember(config) { mutableStateOf(config.str("clientId").orEmpty()) }
            var secret by remember(config) { mutableStateOf("") }
            var redirect by remember(config) { mutableStateOf(config.str("redirectUri").orEmpty()) }
            if (config.str("sharedApp") == "instagram") Say("Usando o app da Meta do Instagram. Preencha abaixo só para usar outro app no Facebook.")
            p.words("notes").forEach { Say(it) }
            Field(client, site.id, keyboard = Exact) { client = it.trim() }
            Field(secret, site.secret, hint = if (config.flag("hasSecret") == true) "Salvo. Digite para trocar" else "", secret = true) { secret = it.trim() }
            Field(redirect, "Redirect URI", keyboard = Exact) { redirect = it.trim() }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Cadastre exatamente este endereço no app.", Modifier.weight(1f), style = Type.Caption, color = Ink.Tertiary)
                RoundButton(Icons.Copy, "Copiar o endereço", size = 38.dp) { copyText(context, redirect); app.tell("Copiado") }
            }
            GlassButton("Salvar app", Modifier.fillMaxWidth(), Look.Solid, enabled = client.isNotBlank(), busy = s.busy) {
                s.run("App do ${platformName(id)} salvo") {
                    change("PATCH", "social/config", jsonOf("platform" to id, "clientId" to client, "redirectUri" to if (redirect == config.str("defaultRedirectUri")) "" else redirect).with("clientSecret" to secret.ifEmpty { null }))
                    form = false; onChange(); null
                }
            }
            GlassButton("Abrir ${site.name}", Modifier.fillMaxWidth(), icon = Icons.External) { runCatching { links.openUri(site.url) } }
        }
    }
}

private fun Context.pasted() = getSystemService(ClipboardManager::class.java)?.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(this)?.toString()

// --- The AI, Claude and taste ------------------------------------------------

@Composable
private fun Engine() {
    val s = setting("settings/engine")
    s.Ready { d ->
        val free = d.flag("canChange") == true && !s.busy
        Board {
            Panel("Quem escolhe os clipes") {
                d.list("options").forEach { o ->
                    val id = o.str("id").orEmpty()
                    val ready = o.flag("ready") == true
                    Choice(o.str("label").orEmpty(), if (ready) o.str("model").orEmpty() else "Falta a chave", d.str("engine") == id) { if (free && ready && d.str("engine") != id) s.run("O próximo vídeo usa esta IA") { change("PATCH", "settings/engine", jsonOf("engine" to id)) } }
                }
                val models = (listOf(d.str("defaultModel").orEmpty()) + d.words("models")).filter { it.isNotEmpty() }.distinct()
                if (d.words("models").isNotEmpty()) Pick("Modelo do Ollama", d.str("model").orEmpty(), models.map { it to if (it == d.str("defaultModel")) "$it (padrão)" else it }, enabled = free) { m -> s.run("O próximo vídeo usa este modelo") { change("PATCH", "settings/engine", jsonOf("model" to m)) } }
                if (d.flag("canChange") != true) Say("Só um administrador pode mudar isto.", Ink.Tertiary)
            }
            d.list("options").filter { it.str("id") == "anthropic" || it.str("id") == "openai" }.forEach { o -> key(o.str("id")) { HostedAi(o, s, free) } }
        }
        Say("Com Claude ou ChatGPT por chave, a transcrição e alguns quadros vão para a Anthropic ou a OpenAI, e o uso é cobrado nessa chave.", Ink.Tertiary)
    }
}

@Composable
private fun HostedAi(o: JsonObject, s: Setting, free: Boolean) {
    val id = o.str("id")!!
    val from = o.str("keyFrom")
    var secret by remember { mutableStateOf("") }
    var model by remember(o.str("model")) { mutableStateOf(o.str("model").orEmpty()) }
    fun save(vararg what: Pair<String, Any?>) = s.run("Salvo") { change("PATCH", "settings/engine", jsonOf(id to jsonOf(*what))) }
    Panel(o.str("label").orEmpty()) {
        Field(secret, "Chave", hint = when { from == "settings" -> "Chave salva. Digite outra para trocar"; from == "environment" -> "Usando a chave do servidor"; id == "anthropic" -> "sk-ant-…"; else -> "sk-…" }, secret = true) { secret = it.trim() }
        if (secret.isNotEmpty()) GlassButton("Salvar a chave", Modifier.fillMaxWidth(), Look.Solid, enabled = free, busy = s.busy) { save("key" to secret); secret = "" }
        Field(model, "Modelo", keyboard = Exact) { model = it.trim() }
        if (model.isNotBlank() && model != o.str("model")) GlassButton("Usar este modelo", Modifier.fillMaxWidth(), enabled = free) { save("model" to model) }
        if (from == "settings") GlassButton("Remover a chave", Modifier.fillMaxWidth(), Look.Danger, Icons.Trash, free) { save("key" to "") }
    }
}

@Composable
private fun Mcp() {
    val sheets = LocalSheets.current
    val s = setting("settings/mcp")
    var token by remember { mutableStateOf<String?>(null) }
    s.Ready { d ->
        if (d.flag("available") != true) { Panel("Claude no ClipForge") { Say("O MCP não está disponível neste servidor.") }; return@Ready }
        val on = d.flag("enabled") == true
        val url = "${s.api.base.toString().trimEnd('/')}/api/mcp"
        val shown = token ?: "<seu token>"
        fun fresh() = s.run { token = change("POST", "settings/mcp").str("token"); null }
        Board {
            Panel("Claude no ClipForge") {
                Status(if (on) "Ligado, ${count(d.words("tools").size, "ferramenta")}" else "Desligado", if (on) Ink.Good else Ink.Tertiary)
                Say("O Claude importa links, lê a transcrição, edita, renderiza, manda para a sua revisão e agenda. Peça por exemplo: “importe este vídeo e escolha os 5 melhores clipes”.")
                GlassButton(if (on) "Novo token" else "Ligar", Modifier.fillMaxWidth(), if (on) Look.Glass else Look.Solid, if (on) Icons.Retry else Icons.Check, busy = s.busy) {
                    if (on) sheets.confirm("Gerar outro token?", "O token de agora para de funcionar em todo lugar onde você o usa.", "Gerar") { fresh() } else fresh()
                }
                if (on) GlassButton("Desligar", Modifier.fillMaxWidth(), Look.Danger, busy = s.busy) { sheets.confirm("Desligar o conector?", "O token para de funcionar e o Claude perde o acesso.", "Desligar", Look.Danger) { s.run("O token não funciona mais") { change("DELETE", "settings/mcp"); token = null; null } } }
            }
            token?.let { Panel("Seu token") { Status("Copie agora: ele só aparece esta vez", Ink.Warn, lines = 2); CopyBox("Token", it, secret = true) } }
            if (on) Panel("Como conectar") {
                CopyBox("Endereço", url)
                if (!url.startsWith("https://")) Say("Este endereço só serve para programas na sua rede, como o Claude Code. Para adicionar como conector no site ou no app do Claude, ele precisa começar com https:// e abrir de fora de casa: use o mesmo que já está lá.", Ink.Tertiary)
                CopyBox("Claude Code", "claude mcp add --transport http clipforge $url --header \"Authorization: Bearer $shown\"", secret = token != null)
                CopyBox("Claude Desktop, em Settings, Developer, Edit config", """{
  "mcpServers": {
    "clipforge": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "$url", "--allow-http", "--header", "Authorization:${'$'}{CLIPFORGE_AUTH}"],
      "env": { "CLIPFORGE_AUTH": "Bearer $shown" }
    }
  }
}""", secret = token != null)
                Say("O Claude Desktop precisa do Node.js no computador.", Ink.Tertiary)
            }
            LumiToClaude()
        }
    }
}

@Composable
private fun LumiToClaude() {
    val links = LocalUriHandler.current
    val s = setting("agent/claude")
    var url by remember { mutableStateOf("") }
    var token by remember { mutableStateOf("") }
    Panel("Pedidos do Lumi para o Claude") {
        s.Ready { d ->
            val on = d.flag("connected") == true
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Status(if (on) "O Claude começa na hora" else "O Claude vê quando você abrir uma conversa", if (on) Ink.Good else Ink.Tertiary, lines = 2)
                Say(if (on) "Cada pedido que você confirma no Lumi abre uma sessão no Claude Code, usando a sua assinatura." else "Os pedidos ficam na fila do MCP: diga ao Claude “veja os pedidos do Lumi”. Para ele começar sozinho, crie uma rotina:")
                if (on) GlassButton("Desligar", Modifier.fillMaxWidth(), Look.Danger, busy = s.busy) { s.run("Rotina desligada") { change("DELETE", "agent/claude") } }
                else {
                    Steps("Abra claude.ai/code/routines e crie uma rotina com o texto abaixo.", "Nas opções avançadas, ligue o conector do ClipForge.", "Em Trigger, escolha API, copie o endereço e gere o token.")
                    GlassButton("Abrir as rotinas", Modifier.fillMaxWidth(), icon = Icons.External) { runCatching { links.openUri("https://claude.ai/code/routines") } }
                    CopyBox("Texto da rotina", d.str("prompt").orEmpty())
                    Field(url, "Endereço da rotina", hint = "https://api.anthropic.com/v1/…/fire", keyboard = Exact) { url = it.trim() }
                    Field(token, "Token da rotina", hint = "sk-ant-oat01-…", secret = true) { token = it.trim() }
                    GlassButton("Salvar", Modifier.fillMaxWidth(), Look.Solid, enabled = url.isNotEmpty() && token.isNotEmpty(), busy = s.busy) { s.run("Rotina ligada") { change("PUT", "agent/claude", jsonOf("url" to url, "token" to token)).also { url = ""; token = "" } } }
                }
            }
        }
    }
}

@Composable
private fun Taste() {
    val sheets = LocalSheets.current
    val s = setting("settings/learning")
    fun edge(name: String, sec: Double?) = sec?.takeIf { kotlin.math.abs(it) >= 0.4 }?.let { "$name ${"%.1f".format(kotlin.math.abs(it)).replace('.', ',')} s ${if (it < 0) "antes" else "depois"}" }
    s.Ready { d ->
        val families = d.list("families")
        val min = d.obj("minimums")
        Say("Renderizar, apagar ou ajustar o corte de um clipe ensina o seu gosto. Os próximos projetos puxam um pouco para esse lado.")
        Board {
            families.forEach { f ->
                val c = f.obj("counts")
                val taste = f.obj("taste")
                val edges = f.obj("edges")
                val used = taste != null || edges != null
                Panel(when (f.str("family")) { "shorts" -> "Clipes de live"; "long" -> "Vídeos longos de live"; else -> "Vídeos" }) {
                    Status(if (used) "Em uso" else "Ainda aprendendo", if (used) Ink.Good else Ink.Tertiary)
                    Text("${whole(c.num("kept") ?: 0.0)} renderizados, ${whole(c.num("rejected") ?: 0.0)} apagados, ${whole(c.num("trimmed") ?: 0.0)} com corte ajustado", style = Type.Subhead)
                    Say(when {
                        taste == null -> "O gosto entra depois de ${whole(min.num("eachSide") ?: 0.0)} renderizados e ${whole(min.num("eachSide") ?: 0.0)} apagados."
                        taste.list("drivers").isEmpty() -> "As notas puxam para o perfil do que você renderiza."
                        else -> "Prefere clipes com ${taste.list("drivers").joinToString { "${if ((it.num("direction") ?: 0.0) > 0) "mais" else "menos"} ${it.str("label").orEmpty().lowercase()}" }}."
                    })
                    Say(if (edges == null) "O corte se adapta depois de ${whole(min.num("trims") ?: 0.0)} ajustes." else "O corte segue o seu: ${listOfNotNull(edge("começa", edges.num("startOffset")), edge("termina", edges.num("endOffset"))).joinToString().ifEmpty { "quase igual ao padrão" }}.")
                }
            }
        }
        if (families.any { f -> listOf("kept", "rejected", "trimmed").any { (f.obj("counts").num(it) ?: 0.0) > 0 } }) GlassButton("Esquecer o que aprendeu", Modifier.fillMaxWidth(), Look.Danger, Icons.Retry, busy = s.busy) {
            sheets.confirm("Esquecer o que aprendeu?", "O registro dos clipes renderizados, apagados e ajustados é zerado. Seus clipes não mudam.", "Esquecer", Look.Danger) { s.run("Tudo zerado") { change("DELETE", "settings/learning"); null } }
        }
    }
}

// --- Push, cookies and the server ---------------------------------------------

/** Read small text files the owner picks. Larger ones are not what these pages ask for. */
@Composable
private fun filePicker(onText: (List<String>) -> Unit): () -> Unit {
    val app = LocalApp.current
    val context = LocalContext.current
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris ->
        if (uris.isEmpty()) return@rememberLauncherForActivityResult
        app.act {
            onText(withContext(Dispatchers.IO) {
                uris.take(2).map { uri -> context.contentResolver.openInputStream(uri)?.source()?.buffer()?.use { it.request(2_000_000); it.buffer.readUtf8() } ?: throw java.io.IOException("O arquivo não abriu. Escolha de novo.") }
            })
        }
    }
    return { launcher.launch("*/*") }
}

@Composable
private fun PushSettings() {
    val links = LocalUriHandler.current
    val f = setting("settings/fcm")
    val n = setting("settings/push")
    Board {
        Panel("App do ClipForge, pelo push do Google") {
            f.Ready { d ->
                val project = d.str("project") != null
                val ready = d.flag("hasApp") == true && d.flag("hasKey") == true
                val devices = d.list("devices").mapNotNull { it.str("name") }
                val send = filePicker { files -> f.run("Salvo") { change("PUT", "settings/fcm", jsonOf("files" to files)) } }
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Status(
                        when { !project -> "Desligado"; d.flag("hasApp") != true -> "Falta o google-services.json"; !ready -> "Falta a chave da conta de serviço"; devices.isEmpty() -> "Pronto. Feche e abra o app para ele se cadastrar"; else -> "Ligado em ${devices.joinToString()}" },
                        if (ready && devices.isNotEmpty()) Ink.Good else if (project) Ink.Warn else Ink.Tertiary, lines = 3,
                    )
                    Say("Os avisos chegam na hora, com o app fechado, sem aviso fixo e fora de casa também. Vão criptografados: o Google entrega, mas não lê.")
                    if (!ready) {
                        Steps(
                            "Entre em console.firebase.google.com e crie um projeto. É grátis. O Google Analytics pode ficar desligado.", "Adicione um app Android com o nome de pacote abaixo.",
                            "Baixe o google-services.json e pule o resto do assistente.", "Na engrenagem, abra Configurações do projeto, Contas de serviço, e toque em Gerar nova chave privada. Baixa outro arquivo .json.",
                            "Envie os dois arquivos aqui. A chave é secreta: não mande para mais ninguém.",
                        )
                        CopyBox("Nome do pacote", d.str("package").orEmpty())
                        GlassButton("Abrir o Firebase", Modifier.fillMaxWidth(), icon = Icons.External) { runCatching { links.openUri("https://console.firebase.google.com") } }
                    } else GlassButton("Mandar um teste", Modifier.fillMaxWidth(), Look.Solid, Icons.Send, busy = f.busy) { f.run("Teste enviado") { change("POST", "settings/fcm"); null } }
                    GlassButton(if (ready) "Trocar os arquivos" else "Enviar os arquivos", Modifier.fillMaxWidth(), if (ready) Look.Glass else Look.Solid, Icons.Up, busy = f.busy, onClick = send)
                    if (project) GlassButton("Desligar", Modifier.fillMaxWidth(), Look.Danger, busy = f.busy) { f.run("Push desligado") { change("DELETE", "settings/fcm") } }
                }
            }
        }
        Panel("Pelo ntfy, para iPhone ou outro aparelho") {
            n.Ready { d ->
                val saved = d.str("url").orEmpty()
                var url by remember(saved) { mutableStateOf(saved) }
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Status(if (saved.isNotEmpty()) "Ligado" else "Desligado", if (saved.isNotEmpty()) Ink.Good else Ink.Tertiary)
                    Say("Avisa quando um clipe é postado ou falha, quando uma meta é batida, e manda o resumo do dia às 21:30. Instale o app grátis ntfy, toque em + e assine o endereço abaixo.")
                    Field(url, "Endereço do tópico", hint = "https://ntfy.sh/seu-topico", keyboard = Exact) { url = it.trim() }
                    Say("Funciona como uma senha: quem souber o endereço lê os avisos.", Ink.Tertiary)
                    if (url.isEmpty()) GlassButton("Criar um endereço", Modifier.fillMaxWidth()) { url = newTopic() }
                    else if (url != saved) GlassButton("Salvar", Modifier.fillMaxWidth(), Look.Solid, busy = n.busy) { n.run("Salvo. Mande um teste para conferir.") { change("PUT", "settings/push", jsonOf("url" to url)); null } }
                    else GlassButton("Mandar um teste", Modifier.fillMaxWidth(), icon = Icons.Send, busy = n.busy) { n.run("Teste enviado") { change("POST", "settings/push"); null } }
                    if (saved.isNotEmpty()) GlassButton("Desligar", Modifier.fillMaxWidth(), Look.Danger, busy = n.busy) { n.run("Avisos desligados") { change("PUT", "settings/push", jsonOf("url" to null)); null } }
                }
            }
        }
    }
}

/** An address nobody can guess: whoever knows it reads the notices. */
private fun newTopic(): String {
    val letters = "abcdefghijklmnopqrstuvwxyz0123456789"
    val random = java.security.SecureRandom()
    return "https://ntfy.sh/clipforge-" + (1..16).map { letters[random.nextInt(letters.length)] }.joinToString("")
}

@Composable
private fun Cookies() {
    val s = setting("settings/cookies")
    s.Ready { d ->
        if (d.flag("enabled") != true) { Panel("Cookies do YouTube") { Say("Este servidor não tem onde guardar cookies.") }; return@Ready }
        val present = d.flag("present") == true
        val good = "youtube.com" in d.words("domains")
        val send = filePicker { files -> s.run("Cookies salvos. Cole o link de novo.") { change("PUT", "settings/cookies", jsonOf("text" to files.first())) } }
        Panel("Cookies do YouTube") {
            Status(if (!present) "Nenhum arquivo" else if (good) "Em uso" + (date(d.str("updatedAt"), "d 'de' MMMM")?.let { ", de $it" } ?: "") else "Este arquivo não tem cookies do YouTube", if (!present) Ink.Tertiary else if (good) Ink.Good else Ink.Bad, lines = 2)
            Say("Às vezes o YouTube pede para confirmar que você não é um robô. Entre no YouTube num navegador, exporte o cookies.txt (a extensão “Get cookies.txt LOCALLY” faz isso) e envie aqui. Use uma conta Google secundária.")
            Say("O arquivo fica no seu servidor e só vai para os sites a que pertence.", Ink.Tertiary)
            GlassButton(if (present) "Trocar o arquivo" else "Enviar cookies.txt", Modifier.fillMaxWidth(), if (present) Look.Glass else Look.Solid, Icons.Up, busy = s.busy, onClick = send)
            if (present) GlassButton("Remover", Modifier.fillMaxWidth(), Look.Danger, Icons.Trash, busy = s.busy) { s.run("Cookies removidos") { change("DELETE", "settings/cookies") } }
        }
    }
}

private class Service(val icon: ImageVector, val name: String, val color: androidx.compose.ui.graphics.Color, val state: String, val detail: String)

@Composable
private fun ServerState() {
    val s = setting("capabilities")
    s.Ready { d -> Panel("O que este servidor faz") { services(d.obj("capabilities")).forEach { r ->
        Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
            Gem(r.icon, 42.dp)
            Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) { Text(r.name, style = Type.Subhead.copy(fontWeight = FontWeight.SemiBold)); Status(r.state, r.color); Say(r.detail, Ink.Tertiary) }
        }
    }; Say("Mude os serviços no arquivo .env do servidor.", Ink.Tertiary) } }
}

private fun services(c: JsonObject?): List<Service> {
    val yt = c.obj("ytdlp")
    val links = yt.str("version")
    val kick = yt.flag("impersonate")
    val encoder = c.str("videoEncoder")
    val voice = c.flag("transcriptionConfigured") == true
    val ai = c.flag("aiConfigured") == true
    return listOf(
        if (c.flag("ffmpeg") == true) Service(Icons.Film, "Vídeo", Ink.Good, if (encoder != null && encoder != "libx264") "Na placa de vídeo" else "No processador", "ffmpeg ${c.str("ffmpegVersion").orEmpty().removePrefix("ffmpeg version ").substringBefore(' ')}, ${encoder ?: "libx264"}")
        else Service(Icons.Film, "Vídeo", Ink.Bad, "Falta o ffmpeg", "Sem ele nenhum vídeo é processado."),
        Service(Icons.Download, "Links", if (links != null) Ink.Good else Ink.Bad, if (links != null) "Funcionando" else "Falta o yt-dlp", links?.let { "yt-dlp $it" } ?: "Instale o yt-dlp ou defina YTDLP_PATH com o caminho completo."),
        Service(
            Icons.Play, "Lives", if (links == null) Ink.Bad else if (kick == false) Ink.Warn else Ink.Good, if (links == null) "Precisa do yt-dlp" else if (kick == false) "Só Twitch" else if (kick == true) "Twitch e Kick" else "Twitch",
            if (kick == false) "Para a Kick, instale o yt-dlp com o extra curl-cffi." else "Lê o chat e baixa só os momentos bons em alta qualidade.",
        ),
        Service(Icons.Sound, "Transcrição", if (voice) Ink.Good else Ink.Warn, if (voice) "Funcionando" else "Demonstração", if (voice) c.str("transcriptionProvider").orEmpty() else "Nenhum serviço de voz configurado: o texto é de exemplo."),
        Service(Icons.Cpu, "Escolha dos clipes", if (ai) Ink.Good else Ink.Warn, if (ai) "Com IA" else "Sem IA", if (ai) c.str("aiHealth") ?: c.str("aiProvider").orEmpty() else "As notas vêm só dos sinais medidos no vídeo."),
        Service(Icons.Inbox, "Arquivos", Ink.Good, if (c.str("storage") == "local") "Neste servidor" else "No seu bucket S3", c.str("storage").orEmpty()),
        Service(Icons.Server, "Banco de dados", Ink.Good, "Conectado", "PostgreSQL"),
    )
}
