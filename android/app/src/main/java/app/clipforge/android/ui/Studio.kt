/** The full tools: ClipForge's own site inside the app, already signed in, for what needs its big editor. */
package app.clipforge.android.ui

import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.*
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import app.clipforge.android.BuildConfig
import app.clipforge.android.data.*
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

private class Tool(val icon: ImageVector, val name: String, val detail: String, val route: String)
private class ToolGroup(val name: String, val tools: List<Tool>)

private val Groups by lazy {
    fun web(icon: ImageVector, name: String, detail: String, path: String) = Tool(icon, name, detail, studioRoute(path, name))
    listOf(
        ToolGroup("Criar", listOf(
            Tool(Icons.Plus, "Novo projeto", "Link, live ou arquivo do celular", "new"),
            Tool(Icons.Inbox, "Biblioteca", "Vídeos, fotos e áudios para usar nos clipes", "library"),
            web(Icons.Image, "Thumbnails", "A capa de cada clipe", "/thumbnails"),
        )),
        ToolGroup("Organizar", listOf(
            Tool(Icons.Projects, "Projetos", "Todos os vídeos e seus clipes", "projects"),
            Tool(Icons.Film, "Todos os clipes", "De todos os projetos", "clips?favorites=false"),
            Tool(Icons.Star, "Favoritos", "Os clipes com estrela", "clips?favorites=true"),
        )),
        ToolGroup("Postar e crescer", listOf(
            Tool(Icons.Calendar, "Agenda", "O que saiu e o que vai sair", "calendar"),
            Tool(Icons.FastForward, "Modos de postagem", "Manual, Regrado ou Sem leis", "modes"),
            web(Icons.Send, "Postar", "Escrever e agendar com sugestões", "/post"),
            web(Icons.Trend, "Plano", "Campeonatos, cotas e metas de views", "/plano"),
            web(Icons.Chart, "Analytics", "Uso do ClipForge e resultados", "/analytics"),
        )),
        ToolGroup("Estilo e IA", listOf(
            Tool(Icons.Note, "Lumi", "Pergunte sobre números, posts e campanhas", "lumi"),
            web(Icons.Note, "Modelos de legenda", "Fontes, cores e animação", "/templates"),
            web(Icons.Wand, "Brand Kit", "Logo, cores e marca d'água", "/brand-kit"),
            web(Icons.Cpu, "Aprendizado", "Ensine a IA com exemplos", "/learning"),
        )),
        ToolGroup("Ajustes", listOf(
            Tool(Icons.Bell, "Notificações", "O que avisar, como juntar, silêncio", "notify-settings"),
            web(Icons.Settings, "Configurações do ClipForge", "Contas, IA, cookies do YouTube, conector", "/settings"),
        )),
    )
}

@Composable
fun ToolsScreen() = Lit(Accent(210f)) {
    val nav = LocalNav.current
    var search by rememberSaveable { mutableStateOf("") }
    val words = search.trim()
    Column(Modifier.fillMaxSize().fadeTop(statusBarHeight()).verticalScroll(rememberScrollState()).padding(screenPadding(32.dp)), Arrangement.spacedBy(10.dp)) {
        PageTitle("Ferramentas") { nav.back() }
        Field(search, "Buscar", hint = "Legenda, capa, contas…") { search = it }
        Board(gap = 10.dp) {
            Groups.forEach { group ->
                val tools = group.tools.filter { it.name.contains(words, true) || it.detail.contains(words, true) }
                if (tools.isNotEmpty()) Panel(group.name) { tools.forEach { t -> ActionRow(t.icon, t.name, t.detail) { nav.navigate(t.route) { launchSingleTop = true } } } }
            }
        }
    }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun StudioScreen(path: String, title: String) = Lit(Accent(210f)) {
    val app = LocalApp.current
    val api = LocalApi.current
    val nav = LocalNav.current
    val context = LocalContext.current
    var web by remember { mutableStateOf<WebView?>(null) }
    var covered by remember { mutableStateOf(true) }
    var deep by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf(false) }
    var files by remember { mutableStateOf<ValueCallback<Array<Uri>>?>(null) }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        files?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(r.resultCode, r.data))
        files = null
    }
    fun leave() { app.act { app.refresh() }; nav.back() }
    BackHandler(deep) { web?.goBack() }

    Column(Modifier.fillMaxSize().background(Ink.Night).displayCutoutPadding()) {
        Row(Modifier.statusBarsPadding().fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            RoundButton(Icons.Back, "Voltar", size = 44.dp) { if (deep) web?.goBack() else leave() }
            Text(title.ifBlank { "ClipForge" }, Modifier.weight(1f), style = Type.Headline, maxLines = 1, overflow = TextOverflow.Ellipsis)
            RoundButton(Icons.Retry, "Recarregar", size = 44.dp) { problem = false; covered = true; web?.reload() }
            RoundButton(Icons.Close, "Fechar", size = 44.dp) { leave() }
        }
        Box(Modifier.weight(1f).navigationBarsPadding().imePadding()) {
            AndroidView(
                { c ->
                    WebView(c).apply {
                        layoutParams = ViewGroup.LayoutParams(MATCH_PARENT, MATCH_PARENT)
                        setBackgroundColor(0xFF0B0B0C.toInt())
                        settings.javaScriptEnabled = true
                        settings.domStorageEnabled = true
                        settings.allowFileAccess = false
                        settings.mediaPlaybackRequiresUserGesture = false
                        settings.javaScriptCanOpenWindowsAutomatically = true
                        // The site leaves its own bar and menu out for this (src/app/(app)/layout.tsx).
                        settings.userAgentString = "${settings.userAgentString} ClipForgeApp/${BuildConfig.VERSION_NAME}"
                        CookieManager.getInstance().setAcceptThirdPartyCookies(this, false)
                        webViewClient = object : WebViewClient() {
                            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                                if (!request.isForMainFrame || request.url.host == api.base.host) return false
                                // A platform's login refuses to run inside another app: the browser takes it.
                                runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, request.url)) }
                                return true
                            }

                            override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) { deep = view.canGoBack() }

                            override fun onPageFinished(view: WebView, url: String) {
                                covered = false
                                deep = view.canGoBack()
                                // Umbrel's login page is on another port: let the app ask for it its own way.
                                val at = url.toHttpUrlOrNull()
                                if (at != null && at.host == api.base.host && at.port != api.base.port) app.act { app.refresh() }
                            }

                            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                                if (request.isForMainFrame) { problem = true; covered = false }
                            }
                        }
                        webChromeClient = object : WebChromeClient() {
                            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                                files?.onReceiveValue(null)
                                files = callback
                                return runCatching { pick.launch(params.createIntent()) }.onFailure { files = null }.isSuccess
                            }
                        }
                        setDownloadListener { url, _, disposition, mime, _ ->
                            when {
                                url.toHttpUrlOrNull()?.host != api.base.host -> app.tell("Este arquivo só baixa pelo computador", bad = true)
                                mime.startsWith("video/") || url.substringBefore('?').endsWith(".mp4") -> {
                                    saveVideo(context, api, url, URLUtil.guessFileName(url, disposition, mime).substringBeforeLast('.'))
                                    app.tell("Baixando para a galeria")
                                }
                                else -> app.tell("Este arquivo só baixa pelo computador", bad = true)
                            }
                        }
                        loadUrl(api.absolute(path))
                        web = this
                    }
                },
                Modifier.fillMaxSize(),
                onRelease = { it.destroy() },
            )
            this@Column.AnimatedVisibility(covered || problem, enter = fadeIn(), exit = fadeOut()) {
                Box(Modifier.fillMaxSize().background(Ink.Night), Alignment.Center) {
                    if (problem) Loading("Não foi possível abrir esta página. Confira a conexão com o Umbrel.") { problem = false; covered = true; web?.reload() } else Spinner(28.dp)
                }
            }
        }
    }
}
