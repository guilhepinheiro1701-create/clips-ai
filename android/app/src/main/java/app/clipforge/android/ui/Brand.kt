/** Brand Kit: the colours, letter and logo that go into the clips on their own. The site's /brand-kit. */
package app.clipforge.android.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import app.clipforge.android.data.*
import coil3.compose.AsyncImage
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject

private val Fields = listOf("name", "isDefault", "primaryColor", "secondaryColor", "textColor", "fontFamily", "watermarkEnabled", "watermarkPosition", "watermarkOpacity", "watermarkScale", "captionStyleId")
private val Places = listOf("top-left" to "Em cima, à esquerda", "top-right" to "Em cima, à direita", "bottom-left" to "Embaixo, à esquerda", "bottom-right" to "Embaixo, à direita", "center" to "No centro")

@Composable
fun BrandScreen() = Lit(Accent(350f)) {
    val app = LocalApp.current
    val api = LocalApi.current
    val nav = LocalNav.current
    val sheets = LocalSheets.current
    val context = LocalContext.current
    var kits by remember { mutableStateOf<List<JsonObject>?>(null) }
    var book by remember { mutableStateOf(StyleBook.last) }
    var draft by remember { mutableStateOf<JsonObject?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var sending by remember { mutableStateOf(false) }
    suspend fun load(keep: String? = null) {
        app.attempt({ problem = it }) {
            val list = api.read("brand-kits").list("brandKits")
            kits = list
            draft = list.find { it.str("id") == keep } ?: list.find { it.flag("isDefault") == true } ?: list.firstOrNull()
            book = StyleBook.read(api)
            problem = null
        }
    }
    LaunchedEffect(Unit) { load() }
    val d = draft
    val id = d.str("id")
    // The logo is saved on its own: what is being changed in the rest stays.
    fun keepLogo(kit: JsonObject?) { if (kit != null) { kits = kits?.map { if (it.str("id") == id) kit else it }; draft = draft?.let { JsonObject(it + ("logoKey" to (kit["logoKey"] ?: JsonNull)) + ("watermarkEnabled" to kit["watermarkEnabled"]!!)) } } }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri == null || id == null) return@rememberLauncherForActivityResult
        val file = Picked.of(context, uri)
        sending = true
        app.act("Logo enviado") { try { keepLogo(api.sendFile("brand-kits/$id/logo", file, file.body(context) {}).obj("brandKit")) } finally { sending = false } }
    }
    val create: () -> Unit = {
        app.act("Brand Kit criado") {
            val made = api.change("POST", "brand-kits", jsonOf(
                "name" to "Marca ${kits.orEmpty().size + 1}", "primaryColor" to "#7c5cff", "secondaryColor" to "#22d3ee", "textColor" to "#ffffff", "fontFamily" to "Inter",
                "watermarkEnabled" to false, "watermarkPosition" to "bottom-right", "watermarkOpacity" to 0.8, "watermarkScale" to 0.12,
            ))
            load(made.obj("brandKit").str("id"))
        }
    }

    Column(Modifier.fillMaxSize().imePadding().fadeTop(statusBarHeight()).verticalScroll(rememberScrollState()).padding(screenPadding(32.dp)), Arrangement.spacedBy(12.dp)) {
        PageTitle("Brand Kit", { if (kits != null) RoundButton(Icons.Plus, "Novo kit", onClick = create) }) { nav.back() }
        val list = kits
        if (list == null) { Loading(problem) { app.act { load() } }; return@Column }
        if (d == null) { Empty(Icons.Wand, "Nenhum Brand Kit", "Crie um para todos os clipes saírem com a mesma cara.") { GlassButton("Criar", look = Look.Solid, onClick = create) }; return@Column }
        if (list.size > 1) ChipRow { list.forEach { k -> Chip(k.str("name").orEmpty() + if (k.flag("isDefault") == true) " ★" else "", k.str("id") == id, lead = { Box(Modifier.size(12.dp).clip(Shapes.Pill).background(hexColor(k.str("primaryColor")))) }) { draft = k } } }
        fun set(key: String, value: Any?) { draft = JsonObject(draft.orEmpty() + (key to value.asJson())) }
        val logo = d.str("logoKey")
        val shown = d.flag("watermarkEnabled") == true && logo != null
        Board {
            Panel("Prévia") {
                Box(Modifier.align(Alignment.CenterHorizontally).height(if (isWide()) 230.dp else 280.dp).aspectRatio(9f / 16f).clip(Shapes.Small).background(Brush.linearGradient(listOf(Color(0xFF394150), Color(0xFF14161B))))) {
                    Text(
                        buildAnnotatedString { append("ESSA JOGADA "); withStyle(SpanStyle(color = hexColor(d.str("primaryColor")))) { append("MUDOU") }; append(" TUDO") },
                        Modifier.align(Alignment.BottomCenter).padding(horizontal = 12.dp, vertical = 48.dp), hexColor(d.str("textColor")), textAlign = TextAlign.Center,
                        style = Type.Headline.copy(fontFamily = captionFont(context.assets, d.str("fontFamily")), fontWeight = FontWeight.Black),
                    )
                    if (shown) AsyncImage(
                        api.fileUrl(logo!!), "Seu logo",
                        Modifier.align(when (d.str("watermarkPosition")) { "top-left" -> Alignment.TopStart; "top-right" -> Alignment.TopEnd; "bottom-left" -> Alignment.BottomStart; "center" -> Alignment.Center; else -> Alignment.BottomEnd })
                            .padding(6.dp).fillMaxWidth((d.num("watermarkScale") ?: 0.12).toFloat()).graphicsLayer { alpha = (d.num("watermarkOpacity") ?: 0.8).toFloat() }, contentScale = ContentScale.FillWidth,
                    )
                }
            }
            Panel("Identidade") {
                Field(d.str("name").orEmpty(), "Nome", keyboard = Sentences) { set("name", it.take(80)) }
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp)) {
                    Colour("Principal", d.str("primaryColor").orEmpty(), Modifier.weight(1f)) { set("primaryColor", it) }
                    Colour("Secundária", d.str("secondaryColor").orEmpty(), Modifier.weight(1f)) { set("secondaryColor", it) }
                }
                Colour("Texto", d.str("textColor").orEmpty(), Modifier.fillMaxWidth()) { set("textColor", it) }
                Pick("Letra das legendas", d.str("fontFamily") ?: "Inter", book?.fontNames ?: listOf("Inter" to "Inter")) { set("fontFamily", it) }
                Pick("Estilo das legendas", d.str("captionStyleId"), listOf<Pair<String?, String>>(null to "O do projeto") + book?.styles.orEmpty().map { it.str("id") to it.str("name").orEmpty() }) { set("captionStyleId", it) }
                // One kit is always the default: another takes over, this one is not switched off.
                val first = list.find { it.str("id") == id }.flag("isDefault") == true
                Toggle("Kit padrão", d.flag("isDefault") == true, if (first) "Já é o padrão. Para trocar, ligue em outro kit." else "Já vem escolhido em cada projeto novo.", enabled = !first) { set("isDefault", it) }
            }
            Panel("Marca d'água") {
                if (logo != null) Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                    AsyncImage(api.fileUrl(logo), "Seu logo", Modifier.size(56.dp).clip(Shapes.Small).background(Color.White.copy(alpha = 0.08f)).padding(6.dp))
                    Column(Modifier.weight(1f)) { Text("Seu logo", style = Type.Subhead); Say("PNG, JPEG ou WebP, até 5 MB", Ink.Tertiary) }
                    RoundButton(Icons.Trash, "Remover o logo", size = 44.dp) { app.act("Logo removido") { keepLogo(api.change("DELETE", "brand-kits/$id/logo").obj("brandKit")) } }
                }
                GlassButton(if (logo == null) "Enviar o logo" else "Trocar o logo", Modifier.fillMaxWidth(), icon = Icons.Image, busy = sending) { pick.launch("image/*") }
                Toggle("Mostrar nos clipes", d.flag("watermarkEnabled") == true, if (logo == null) "Envie o logo primeiro." else "Entra em todo clipe renderizado.", enabled = logo != null) { set("watermarkEnabled", it) }
                if (shown) {
                    Pick("Lugar", d.str("watermarkPosition") ?: "bottom-right", Places) { set("watermarkPosition", it) }
                    Slide("Opacidade", d.num("watermarkOpacity") ?: 0.8, 0.1..1.0, 0.05, format = { "${Math.round(it * 100)}%" }) { set("watermarkOpacity", it) }
                    Slide("Tamanho", d.num("watermarkScale") ?: 0.12, 0.04..0.4, 0.01, format = { "${Math.round(it * 100)}% da largura" }) { set("watermarkScale", it) }
                }
            }
        }
        GlassButton("Salvar", Modifier.fillMaxWidth(), Look.Solid, Icons.Check, !d.str("name").isNullOrBlank(), busy) {
            busy = true
            app.act("Brand Kit salvo") { try { api.change("PATCH", "brand-kits/$id", JsonObject(d.filterKeys { it in Fields })); load(id) } finally { busy = false } }
        }
        if (list.size > 1) GlassButton("Apagar este kit", Modifier.fillMaxWidth(), Look.Danger, Icons.Trash) {
            sheets.confirm("Apagar “${d.str("name")}”?", "Os projetos que usam este kit passam a usar o padrão. Os clipes já renderizados não mudam.", "Apagar", Look.Danger) { app.act("Brand Kit apagado") { api.change("DELETE", "brand-kits/$id"); load() } }
        }
    }
}
