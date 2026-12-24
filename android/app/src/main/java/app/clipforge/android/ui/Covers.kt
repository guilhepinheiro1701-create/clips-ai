/** Capas: the best frame of each clip as its cover. The site's /thumbnails. */
package app.clipforge.android.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.clipforge.android.data.*
import kotlinx.serialization.json.decodeFromJsonElement

@Composable
fun CoversScreen() = Lit(Accent(330f)) {
    val app = LocalApp.current
    val api = LocalApi.current
    val nav = LocalNav.current
    val sheets = LocalSheets.current
    var project by rememberSaveable { mutableStateOf("") }
    var page by rememberSaveable { mutableIntStateOf(1) }
    var clips by remember { mutableStateOf<List<Clip>?>(null) }
    var more by remember { mutableStateOf(false) }
    var projects by remember { mutableStateOf<List<Project>>(emptyList()) }
    var problem by remember { mutableStateOf<String?>(null) }
    suspend fun load() {
        app.attempt({ problem = it }) {
            val got = json.decodeFromJsonElement<Page<Clip>>(api.read("clips?sort=recent&pageSize=30&page=$page" + if (project.isEmpty()) "" else "&projectId=$project"))
            clips = if (page == 1) got.items else (clips.orEmpty() + got.items).distinctBy { it.id }
            more = got.pagination.hasMore
            problem = null
        }
    }
    LaunchedEffect(project, page) { load() }
    LaunchedEffect(Unit) { app.attempt({}) { projects = api.projects().items } }

    LazyVerticalGrid(
        GridCells.Adaptive(if (isWide()) 124.dp else 104.dp), Modifier.fillMaxSize().fadeTop(statusBarHeight()), contentPadding = screenPadding(32.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        fun wide(key: String, content: @Composable () -> Unit) = item(key, { GridItemSpan(maxLineSpan) }) { content() }
        wide("head") { PageTitle("Capas") { nav.back() } }
        wide("say") { Text("Escolha o melhor quadro de cada clipe.", Modifier.padding(horizontal = 6.dp), style = Type.Subhead, color = Ink.Secondary) }
        if (projects.isNotEmpty()) wide("project") { Pick("Projeto", project, listOf("" to "Todos os projetos") + projects.map { it.id to it.name }) { if (it != project) { clips = null; page = 1; project = it } } }
        val list = clips
        when {
            list == null -> wide("load") { Loading(problem) { app.act { load() } } }
            list.isEmpty() -> wide("none") { Empty(Icons.Image, "Nenhum clipe ainda", "As capas aparecem quando um projeto gera clipes.") }
            else -> items(list, { it.id }) { c ->
                Column(
                    Modifier.pressable(label = "Trocar a capa de ${c.title}") {
                        sheets.show("Trocar a capa") { CoverPicker(c) { new -> clips = clips?.map { if (it.id == new.id) it.copy(thumbnailKey = new.thumbnailKey) else it } } }
                    }, Arrangement.spacedBy(6.dp),
                ) {
                    Poster(c.thumbnailKey, Modifier.fillMaxWidth().aspectRatio(9f / 14f))
                    Text(c.title.ifBlank { "Clipe sem título" }, style = Type.Footnote, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Text(listOf(clock(c.durationSec), c.projectName).filter { it.isNotBlank() }.joinToString(" · "), style = Type.Caption, color = Ink.Tertiary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
        if (more && list != null) wide("more") { GlassButton("Mostrar mais", Modifier.fillMaxWidth()) { page++ } }
    }
}

/** Slide to a moment of the source video; the server takes the photo with the clip's own framing. */
@Composable
fun ColumnScope.CoverPicker(clip: Clip, onDone: (Clip) -> Unit) {
    val app = LocalApp.current
    val api = LocalApi.current
    val sheets = LocalSheets.current
    val length = clip.durationSec.coerceAtLeast(0.1)
    var time by remember { mutableDoubleStateOf(((clip.thumbnailTime ?: clip.start) - clip.start).coerceIn(0.0, length)) }
    var busy by remember { mutableStateOf(false) }
    val player = rememberClipPlayer(remember { Footage(api.sourceUrl(clip.projectId), clip.start, clip.end) })
    LaunchedEffect(player) { player?.mute(); player?.seekSec(time) }
    fun go(to: Double) { time = to; player?.exo?.pause(); player?.seekSec(to) }
    Say("Deslize até o quadro que você quer. A foto sai com o mesmo enquadramento do clipe.")
    PlayerPane(player, clip.thumbnailKey, Modifier.fillMaxWidth().height(if (isWide()) 170.dp else 240.dp))
    LaunchedEffect(player?.playing, player?.position) { if (player?.playing == true) time = player.seconds.coerceIn(0.0, length) }
    Slide("Momento", time, 0.0..length, 0.05, enabled = !busy, format = { "%d:%05.2f".format(java.util.Locale.US, (it / 60).toInt(), it % 60).replace('.', ',') }) { go(it) }
    ChipRow { listOf(0.0 to "Início", 0.25 to "25%", 0.5 to "50%", 0.75 to "75%").forEach { (f, name) -> Chip(name, false, enabled = !busy) { go(length * f) } } }
    GlassButton("Usar este quadro", Modifier.fillMaxWidth(), Look.Solid, Icons.Image, busy = busy) {
        busy = true
        player?.exo?.pause()
        app.act("Capa trocada") {
            try {
                onDone(json.decodeFromJsonElement<ClipAnswer>(api.slowly("POST", "clips/${clip.id}/thumbnail", jsonOf("time" to time))).clip)
                sheets.hide()
            } finally { busy = false }
        }
    }
}
