/** Getting in: which server, then Umbrel's own login page. */
package app.clipforge.android.ui

import android.annotation.SuppressLint
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import app.clipforge.android.data.Api
import app.clipforge.android.data.DEFAULT_HOST
import app.clipforge.android.data.parseAddress
import kotlinx.coroutines.launch
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

@Composable
fun Connect() {
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    var address by remember { mutableStateOf(app.lastAddress?.toHttpUrlOrNull()?.let { "${it.host}:${it.port}" }.orEmpty()) }
    var trying by remember { mutableStateOf<String?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }

    fun connect(url: HttpUrl?, what: String) {
        if (trying != null) return
        if (url == null) { problem = "Isso não é um endereço. Parece com umbrel.local, ou quatro números com pontos."; return }
        trying = what
        problem = null
        scope.launch { problem = app.connect(url); trying = null }
    }
    val go = { connect(parseAddress(address), "typed") }

    Column(
        Modifier.fillMaxSize().safeDrawingPadding().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp, vertical = 32.dp),
        Arrangement.Center, Alignment.CenterHorizontally,
    ) {
        Pip(124.dp)
        Spacer(Modifier.height(18.dp))
        Text("ClipForge", Modifier.semantics { heading() }, style = Type.Large)
        Spacer(Modifier.height(8.dp))
        Text("Conecte ao ClipForge do seu Umbrel.", style = Type.Body, color = Ink.Secondary, textAlign = TextAlign.Center)
        Spacer(Modifier.height(36.dp))
        Column(Modifier.widthIn(max = 480.dp).fillMaxWidth().glass().padding(20.dp), Arrangement.spacedBy(14.dp)) {
            Field(
                address, "Endereço do servidor", hint = DEFAULT_HOST,
                keyboard = KeyboardOptions(KeyboardCapitalization.None, false, KeyboardType.Uri, ImeAction.Go),
                actions = KeyboardActions(onGo = { go() }),
            ) { address = it; problem = null }
            AnimatedContent(problem, label = "problem") { text ->
                if (text != null) Row(
                    Modifier.fillMaxWidth().padding(horizontal = 4.dp).semantics { liveRegion = LiveRegionMode.Polite }, Arrangement.spacedBy(10.dp),
                ) {
                    Icon(Icons.Alert, null, Modifier.padding(top = 1.dp).size(18.dp), Ink.Bad)
                    Text(text, style = Type.Footnote, color = Ink.Secondary)
                } else Spacer(Modifier.fillMaxWidth())
            }
            GlassButton("Conectar", Modifier.fillMaxWidth(), Look.Solid, enabled = address.isNotBlank() && trying != "search", busy = trying == "typed", onClick = go)
            GlassButton("Achar meu Umbrel", Modifier.fillMaxWidth(), icon = Icons.Scan, enabled = trying != "typed", busy = trying == "search") {
                connect(parseAddress(DEFAULT_HOST), "search")
            }
        }
        Spacer(Modifier.height(20.dp))
        Text(
            "O celular precisa estar na rede de casa, ou no Tailscale se o seu Umbrel usa.",
            Modifier.padding(horizontal = 16.dp), style = Type.Footnote, color = Ink.Tertiary, textAlign = TextAlign.Center,
        )
    }
}

/**
 * Umbrel's own page, so its password, its two-factor code and the phone's password manager all work, and the
 * password never passes through this app. Once Umbrel sends the page on to ClipForge, its cookie is the key.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun SignIn(api: Api) {
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    var covered by remember { mutableStateOf(true) }
    BackHandler { app.changeServer() }

    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier.statusBarsPadding().padding(horizontal = 16.dp, vertical = 10.dp).fillMaxWidth(),
            Arrangement.spacedBy(14.dp), Alignment.CenterVertically,
        ) {
            RoundButton(Icons.Back, "Voltar") { app.changeServer() }
            Column {
                Text("Entrar no Umbrel", Modifier.semantics { heading() }, style = Type.Headline)
                Text(api.base.host, style = Type.Footnote, color = Ink.Secondary)
            }
        }
        Box(Modifier.weight(1f).navigationBarsPadding().imePadding().padding(12.dp).glass()) {
            AndroidView(
                { context ->
                    WebView(context).apply {
                        // Without a size of its own the page's 100vh is zero.
                        layoutParams = ViewGroup.LayoutParams(MATCH_PARENT, MATCH_PARENT)
                        setBackgroundColor(android.graphics.Color.TRANSPARENT)
                        settings.javaScriptEnabled = true
                        settings.domStorageEnabled = true
                        settings.allowFileAccess = false
                        settings.allowContentAccess = false
                        CookieManager.getInstance().setAcceptThirdPartyCookies(this, false)
                        webViewClient = object : WebViewClient() {
                            // Umbrel and its apps share one host; a login has no reason to leave it.
                            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
                                request.isForMainFrame && request.url.host != api.base.host

                            override fun onPageFinished(view: WebView, url: String) {
                                val at = url.toHttpUrlOrNull()
                                val back = at?.host == api.base.host && at.port == api.base.port
                                covered = back
                                if (back) scope.launch { if (!app.signedIn(api)) covered = false }
                            }
                        }
                        loadUrl(api.base.toString())
                    }
                },
                Modifier.fillMaxSize(),
                onRelease = { it.destroy() },
            )
            this@Column.AnimatedVisibility(covered, enter = fadeIn(), exit = fadeOut()) {
                Box(Modifier.fillMaxSize().background(Ink.Night), Alignment.Center) { Spinner(28.dp) }
            }
        }
    }
}
