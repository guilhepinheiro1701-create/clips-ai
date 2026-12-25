/** The full tools: ClipForge's own site inside the app, already signed in, for what needs its big editor. */
package app.clipforge.android.ui

import android.webkit.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import app.clipforge.android.data.*

private class Tool(val icon: ImageVector, val name: String, val detail: String, val route: String)
private class ToolGroup(val name: String, val tools: List<Tool>)

private val Groups by lazy {
    listOf(
        ToolGroup("Criar", listOf(
            Tool(Icons.Plus, "Novo projeto", "Link, live ou arquivo do celular", "new"),
            Tool(Icons.Inbox, "Biblioteca", "Vídeos, fotos e áudios para usar nos clipes", "library"),
            Tool(Icons.Image, "Capas", "O melhor quadro de cada clipe", "covers"),
        )),
        ToolGroup("Organizar", listOf(
            Tool(Icons.Projects, "Projetos", "Todos os vídeos e seus clipes", "projects"),
            Tool(Icons.Film, "Todos os clipes", "De todos os projetos", "clips?favorites=false"),
            Tool(Icons.Star, "Favoritos", "Os clipes com estrela", "clips?favorites=true"),
        )),
        ToolGroup("Postar e crescer", listOf(
            Tool(Icons.Calendar, "Agenda", "O que saiu e o que vai sair", "calendar"),
            Tool(Icons.FastForward, "Modos de postagem", "Manual, Regrado ou Sem leis", "modes"),
            Tool(Icons.Send, "Postar", "Escrever e agendar com sugestões", "post"),
            Tool(Icons.Trend, "Plano", "Campeonatos, cotas e metas de views", "plan"),
            Tool(Icons.People, "Concorrentes", "O que emplacou nos canais que você segue", "rivals?rival="),
            Tool(Icons.Chart, "Métricas e produção", "Views, melhores vídeos e o que o ClipForge fez", "metrics"),
        )),
        ToolGroup("Estilo e IA", listOf(
            Tool(Icons.Note, "Legendas", "Modelos, fontes, cores e animação", "styles"),
            Tool(Icons.Wand, "Brand Kit", "Logo, cores e marca d'água", "brand"),
            Tool(Icons.Cpu, "Aprendizado", "Ensine a IA com exemplos", "learning"),
        )),
        ToolGroup("Ajustes", listOf(
            Tool(Icons.Bell, "Notificações", "O que avisar, como juntar, silêncio", "notify-settings"),
            Tool(Icons.Settings, "Ajustes do ClipForge", "Contas, IA, Claude, cookies do YouTube, servidor", "settings"),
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
