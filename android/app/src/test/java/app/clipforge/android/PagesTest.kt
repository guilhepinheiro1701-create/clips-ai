package app.clipforge.android

import android.app.Application
import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import androidx.navigation.compose.rememberNavController
import app.clipforge.android.data.*
import app.clipforge.android.ui.*
import app.clipforge.android.live.LiveNote
import app.clipforge.android.live.Cause
import app.clipforge.android.live.LivePrefs
import app.clipforge.android.live.Wish
import dev.chrisbanes.haze.HazeState
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File
import java.time.Instant

/** Whole pages, upright (360 dp) and on their side (800 x 360 dp). Off by default, like [ScreensTest]. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w360dp-h800dp-xhdpi")
class PagesTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    private val now = Instant.now()
    private fun post(id: String, platform: String, status: String, hours: Long, url: String? = null) = Post(
        id, "c1", "Neymar provoca a torcida e o estádio inteiro responde na mesma hora", "p1", platform, "GR7", "Neymar provoca a torcida", "Legenda", status = status,
        scheduledAt = now.plusSeconds(hours * 3600).toString(), url = url, error = "O Instagram recusou o vídeo".takeIf { status == "failed" },
    )
    private val render = Render("r", "COMPLETED", 100.0, "a.mp4")
    private fun review(id: String, title: String, status: String = "pending") = ReviewItem(
        id, status, "Cortei o silêncio do começo e aumentei a legenda. O gancho agora entra no primeiro segundo, com o zoom no rosto.",
        clip = ReviewClip("c$id", title, "Descrição do clipe com uma chamada para comentar", listOf("futebol", "neymar"), durationSec = 38.0, projectId = "p$id", projectName = "Charla Podcast"), render = render,
        notes = if (id == "2") listOf(ReviewNote("n", atSec = 12.0, text = "Legenda maior aqui")) else emptyList(),
    )
    private val o = Overview(
        Dashboard(Stats(12, 1, 80, 40), listOf(ActiveJob("j", "p1", "RUNNING", "TRANSCRIBING", 42.0, project = NameOnly("Live do Casimiro com participação especial")))),
        listOf(review("1", "Neymar provoca a torcida e o estádio inteiro responde na hora"), review("2", "O Messi é melhor?"), review("3", "Aprovado", "approved")),
        listOf(post("a", "youtube", "published", -3, "https://youtu.be/x"), post("b", "tiktok", "scheduled", 2), post("c", "instagram", "failed", -5), post("d", "facebook", "scheduled", 26)),
        listOf(Project("p1", "Live do Casimiro com participação especial", clipCount = 8, createdAt = now.toString()), Project("p2", "Charla Podcast", status = "FAILED", createdAt = now.toString())),
        listOf(Clip("c1", "p1", title = "Um clipe recente com um título comprido"), Clip("c2", "p1", title = "Outro")),
        listOf(Account("1", "youtube", "GR7 Cortes")), unread = 3,
    )

    private fun shoot(name: String, tab: Boolean = false, content: @Composable () -> Unit) {
        assumeTrue(System.getProperty("screens") == "on")
        val app = AppModel(RuntimeEnvironment.getApplication() as Application)
        QuickNotesMemory.notes = listOf("Corta o silêncio", "Legenda maior", "Zoom no rosto", "Começa no gancho", "Tira a música alta", "Mais curto", "Troca o título").map { QuickNote(it, it, it) }
        MetricsMemory.last = Metrics(
            30, "2026-11-23", "2026-12-22", 1_284_530.0, 980_000.0, 42_817.0, 61, 21_058.0,
            byChannel = listOf(MxChannel("tiktok", 812_000.0, 0.632, 30), MxChannel("instagram", 301_000.0, 0.234, 19), MxChannel("youtube", 150_530.0, 0.117, 9)),
            top = (1..6).map { MxVideo("tiktok", "O dia em que o streamer perdeu tudo no último segundo $it", null, 412_000.0 / it, "2026-12-20T10:00:00Z") },
        )
        compose.setContent {
            ClipForgeTheme {
                CompositionLocalProvider(
                    LocalApp provides app, LocalApi provides Api("http://127.0.0.1:9/".toHttpUrl()), LocalSheets provides remember { SheetHost() },
                    LocalNav provides rememberNavController(), LocalBackdrop provides HazeState(), LocalLight provides remember { mutableStateOf(Accent.Home) },
                    LocalRail provides if (tab && isWide()) RailWidth else 0.dp,
                ) {
                    Box(Modifier.fillMaxSize()) {
                        Wallpaper()
                        content()
                        if (tab) { if (isWide()) Box(Modifier.align(Alignment.CenterStart)) { Rail(Tab.Home, 3) {} } else Box(Modifier.align(Alignment.BottomCenter)) { Dock(Tab.Home, 3) {} } }
                    }
                }
            }
        }
        compose.waitForIdle()
        val view = compose.activity.window.decorView.findViewById<android.view.ViewGroup>(android.R.id.content).getChildAt(0)
        // No GPU here to draw a video surface with.
        fun hide(v: android.view.View) { if (v is android.view.TextureView) v.visibility = android.view.View.INVISIBLE; if (v is android.view.ViewGroup) (0 until v.childCount).forEach { hide(v.getChildAt(it)) } }
        hide(view)
        val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        view.draw(android.graphics.Canvas(bitmap))
        val dir = File(System.getProperty("screens.dir") ?: "build/screens").apply { mkdirs() }
        File(dir, "page-$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun home() = shoot("home", true) { Home(o) }
    private fun rest(name: String, at: Int, face: String = "") = shoot(name) { Rest(Sample.pulse, RestPrefs(), emptyMap(), still = true, first = at) {} }
    @Test @Config(qualifiers = "w891dp-h411dp-land-xhdpi") fun rest0() = rest("rest-0", 0)
    @Test @Config(qualifiers = "w891dp-h411dp-land-xhdpi") fun rest1() = rest("rest-1", 2)
    @Test @Config(qualifiers = "w891dp-h411dp-land-xhdpi") fun rest2() = rest("rest-2", 5)
    @Test @Config(qualifiers = "w891dp-h411dp-land-xhdpi") fun rest3() = rest("rest-3", 11)
    private fun pulse() = RuntimeEnvironment.getApplication().let { c ->
        c.getSharedPreferences("server", 0).edit().putString("address", "http://127.0.0.1:1/").commit()
        Store.clear(c); kotlinx.coroutines.runBlocking { Store.write(c, "http://127.0.0.1:1/", "pulse", app.clipforge.android.live.Pulse.serializer(), Sample.pulse) }
    }
    @Test @Config(qualifiers = "w384dp-h3000dp-xhdpi") fun widgetsPage() { pulse(); shoot("widgets") { WidgetsScreen() } }
    @Test @Config(qualifiers = "w384dp-h2300dp-xhdpi") fun livePage() { pulse(); shoot("live") { LiveSettingsScreen() } }
    @Test @Config(qualifiers = "w384dp-h2700dp-xhdpi") fun livePageSamsung() {
        org.robolectric.shadows.ShadowBuild.setManufacturer("samsung"); LiveNote.setPrefs(RuntimeEnvironment.getApplication(), LivePrefs(on = true))
        pulse(); shoot("live-samsung") { LiveSettingsScreen() }
    }
    @Test @Config(qualifiers = "w384dp-h2300dp-xhdpi") fun routinesPage() { pulse(); shoot("routines") { RoutinesScreen() } }
    @Test fun routineWish() = shoot("routine-wish") { WishScreen(Wish(Cause.DayViews, 1000), {}) {} }
    @Test fun postText() = shoot("post-text") { Column(Modifier.padding(20.dp), Arrangement.spacedBy(12.dp)) { PostText(o.posts!!.first()) } }
    @Test @Config(qualifiers = "w384dp-h2600dp-xhdpi") fun restPage() { pulse(); shoot("rest-settings") { RestSettingsScreen() } }

    @Test @Config(qualifiers = LAND) fun homeWide() = shoot("home-wide", true) { Home(o) }
    private val talk = listOf(
        LumiMessage("1", role = "user", text = "Como foram as minhas views este mês, e o que faço agora?"),
        LumiMessage("2", text = "Foram **1,28 milhão de views**, 31% a mais que no mês passado. O TikTok puxou.\n\n- Poste às **18h**, seu melhor horário\n- Repita o formato de pergunta curta\n1. Abra a [Agenda](/plano)", note = "Confira este número: 4.200. Não achei nos dados que li.",
            steps = listOf(LumiStep("get_metrics", "Lendo as views", "done"), LumiStep("x", "Lendo os números dos vídeos", "done")),
            cards = json.decodeFromString<List<LumiCard>>("""[
              {"type":"figures","title":"Últimos 30 dias","items":[{"label":"Views","value":"1.284.530","note":"+31%"},{"label":"Por dia","value":"42.817"},{"label":"Posts","value":"61"}]},
              {"type":"line","title":"Views por dia","unit":"whole","points":[{"date":"2026-12-01","value":20000},{"date":"2026-12-08","value":52000},{"date":"2026-12-15","value":38000},{"date":"2026-12-22","value":61000}]},
              {"type":"bars","title":"Por rede","unit":"whole","items":[{"name":"TikTok","value":812000,"note":"63%"},{"name":"Instagram","value":301000,"note":"23%"}]}]""")),
        LumiMessage("3", role = "user", text = "Posta de novo o que falhou, amanhã às 18h"),
        LumiMessage("4", text = "Deixei pronto. Confira o cartão e toque em **Confirmar**.", cards = json.decodeFromString<List<LumiCard>>("""[
              {"type":"confirm","title":"Postar de novo","status":"waiting","lines":[{"label":"Post","value":"Yamal é o melhor do mundo? (Instagram)"},{"label":"Quando","value":"24/12 18:00"}],"tool":"retry_post","args":{"a":1}},
              {"type":"claude","title":"5 clipes do podcast do Rick","body":"Faça 5 clipes verticais do podcast do Rick para a Viewx.","status":"waiting","requestId":"r"},
              {"type":"plan","title":"Plano da semana","items":[{"text":"Postar o clipe do Yamal no TikTok","when":"qui, 18h","done":true},{"text":"Revisar dois clipes","done":false}]},
              {"type":"table","title":"Campanhas","columns":["Campanha","Views","Prêmio"],"rows":[["Campeonato de Cortes","120 mil","R$ 1.500"],["Lumo","80 mil","R$ 900"]]},
              {"type":"list","title":"Posts","items":[{"title":"O lance que calou o Maracanã inteiro em dez segundos","detail":"Instagram · falhou","value":"1,49x","href":"/post"}]},
              {"type":"future","title":"x"}]""")),
        LumiMessage("5", status = "running", steps = listOf(LumiStep("x", "Avaliando as campanhas", "running"))),
    )
    @Composable private fun Talk() = Lit(LumiAccent) {
        androidx.compose.foundation.layout.Column(Modifier.fillMaxSize().padding(16.dp), androidx.compose.foundation.layout.Arrangement.spacedBy(22.dp)) { talk.forEach { Message(it) { _, _, _ -> } } }
    }
    @Test @Config(qualifiers = "w360dp-h2900dp-xhdpi") fun lumiTalk() = shoot("lumi-talk") { Talk() }
    @Test @Config(qualifiers = "w360dp-h3900dp-xhdpi") fun lumiCards() = shoot("lumi-cards") {
        Lit(LumiAccent) {
            androidx.compose.foundation.layout.Column(Modifier.fillMaxSize().padding(16.dp), androidx.compose.foundation.layout.Arrangement.spacedBy(14.dp)) {
                json.decodeFromString<List<LumiCard>>("""[{"type":"lesson","title":"Aprendi com você","text":"Nunca mais use emoji nas respostas.","status":"kept"},
{"type":"heat","title":"Quando os posts rendem mais (1 é o normal)","columns":["0h às 6h","6h às 9h","9h às 12h","12h às 15h","15h às 18h","18h às 21h","21h às 24h"],"items":[{"name":"segunda","values":[null,0.6,0.8,1.2,1.0,1.6,1.1]},{"name":"terça","values":[null,null,0.7,1.1,0.9,1.4,null]}],"note":"31 vídeos medidos."},
{"type":"gallery","title":"Mais vistos","items":[{"title":"Yamal é o melhor do mundo?","detail":"Instagram · 21/12","value":"1,6x"},{"title":"Segundo clipe","value":"1,5x"},{"title":"O lance que calou o Maracanã","value":"1,4x"}]},
{"type":"people","title":"Ranking: Lumo","items":[{"place":1,"name":"rick","value":"60 mil","note":"12 posts"},{"place":2,"name":"Você","value":"50 mil","mine":true}]},
{"type":"texts","title":"Ganchos para copiar","items":[{"text":"Ele perdeu [número] milhões em uma noite e ainda agradeceu","note":"Contraste logo no começo"},{"text":"Ninguém acreditou quando ele falou isso ao vivo"}]},
{"type":"versus","title":"TikTok e Instagram","sides":["TikTok","Instagram"],"items":[{"label":"Views por post","a":"12 mil","b":"8,1 mil","better":"a"},{"label":"Engajamento","a":"4,2%","b":"6,8%","better":"b"},{"label":"Posts no mês","a":"41","b":"39"}]},
{"type":"verdict","title":"Entrar na campanha Lumo?","good":["Paga os 20 primeiros e você ficaria em 11º","Faltam 12 dias"],"bad":["O líder ganha 200 mil views por dia"]},
{"type":"share","title":"Views por rede","unit":"whole","items":[{"name":"YouTube","value":120000},{"name":"TikTok","value":340000},{"name":"Instagram","value":88000},{"name":"Facebook","value":21000}]},
{"type":"calendar","title":"Agendados","items":[{"date":"2026-12-25","posts":[{"time":"12:30","title":"Havana e o Banco Master","platform":"instagram,facebook"},{"time":"20:00","title":"Aquarela","platform":"instagram"}]},{"date":"2026-12-26","posts":[{"time":"10:00","title":"Banco Master","platform":"tiktok"}]}]}]""").forEach { LumiCardView(it) { _, _ -> } }
            }
        }
    }
    @Test @Config(qualifiers = "w360dp-h4700dp-xhdpi") fun lumiNew() = shoot("lumi-new") {
        Lit(LumiAccent) {
            androidx.compose.foundation.layout.Column(Modifier.padding(16.dp), androidx.compose.foundation.layout.Arrangement.spacedBy(14.dp)) {
                Written("## Resumo do mês\n\nVocê fez **473 mil views**, com o ==TikTok na frente== e ~~sem~~ `queda`.\n\n| Rede | Views | Tendência |\n|---|---|---|\n| TikTok | 261.000 | subindo |\n| Instagram | 174.000 | parado |\n\n1. Poste às **18h**\n2. Repita o formato\n   - gancho em 2 segundos\n- [x] Agendar o corte\n- [ ] Responder comentários\n\n> 💡 *Dica:* Se não tem clipes com esse gancho, **faça um novo**.\n\n> [!cuidado] Não repita o vídeo.\n\n> Quem segura 3 segundos, segura o vídeo.\n\n---\n\n```\nO lance que calou o Maracanã\n#futebol\n```\n[cartão: Título: \"Por que o meu pai só paga com dinheiro?\"]")
                json.decodeFromString<List<LumiCard>>("""[{"type":"lines","title":"Views por dia, por rede","columns":["TikTok","Instagram","YouTube"],"items":[{"name":"01/12","values":[9000,6000,3500]},{"name":"02/12","values":[9900,6700,null]},{"name":"03/12","values":[12000,6100,3100]},{"name":"04/12","values":[11200,7200,2900]}]},
{"type":"columns","title":"Por dia da semana","items":[{"name":"Seg","value":12000},{"name":"Ter","value":9000},{"name":"Qua","value":15000},{"name":"Qui","value":11000},{"name":"Sex","value":21000},{"name":"Sáb","value":18000},{"name":"Dom","value":14000}]},
{"type":"funnel","title":"Do alcance ao seguidor","items":[{"name":"Alcance","value":473000},{"name":"Assistiram tudo","value":120000},{"name":"Seguiram","value":900}]},
{"type":"gauge","title":"Metas do mês","items":[{"name":"Views na Viewx","value":710000,"max":1000000},{"name":"Posts","value":18,"max":30}]},
{"type":"change","title":"Antes e agora","items":[{"name":"Views","before":361000,"now":473000},{"name":"Seguidores novos","before":1200,"now":900}]},
{"type":"timeline","title":"Sua semana","items":[{"when":"Segunda","text":"Gravar dois cortes","note":"Do podcast de domingo"},{"when":"Quarta","text":"Postar o melhor às 18h"}]},
{"type":"steps","title":"Como melhorar o gancho","items":[{"text":"Comece no lance","note":"Sem vinheta."},{"text":"Escreva a pergunta na tela"}]},
{"type":"script","title":"Roteiro de 30 segundos","items":[{"when":"0-3s","text":"Ninguém esperava isso do Neymar.","note":"close no rosto"},{"when":"3-20s","text":"Mostra a jogada inteira."}]},
{"type":"post","title":"Post pronto","platform":"tiktok","text":"O lance que calou o Maracanã","body":"Ninguém acreditou no que ele fez aos 43.","tags":["#futebol","#neymar","#maracana","#gol"]},
{"type":"choices","title":"Por onde começamos?","items":[{"text":"Melhorar os ganchos","note":"Efeito mais rápido"},{"text":"Escolher campanha da Viewx"}]},
{"type":"matrix","title":"O que vale fazer primeiro","items":[{"name":"Texto no primeiro segundo","gain":5,"effort":1},{"name":"Série semanal","gain":4,"effort":4},{"name":"Trocar a capa","gain":2,"effort":1},{"name":"Gravar em estúdio","gain":2,"effort":5}]}]""").forEach { LumiCardView(it, {}) { _, _ -> } }
            }
        }
    }
    @Test @Config(qualifiers = "w360dp-h560dp-xhdpi") fun lumiMoods() = shoot("lumi-moods") {
        Lit(LumiAccent) {
            androidx.compose.foundation.layout.Column(Modifier.fillMaxSize().padding(16.dp), androidx.compose.foundation.layout.Arrangement.spacedBy(20.dp)) {
                Mood.entries.chunked(2).forEach { row -> androidx.compose.foundation.layout.Row(horizontalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(20.dp)) { row.forEach { Lumi(150.dp, mood = it) } } }
            }
        }
    }
    @Test fun lumiHello() = shoot("lumi-hello") {
        Lit(LumiAccent) { Box(Modifier.fillMaxSize().padding(16.dp)) { Hello(LumiState(true, true, null, emptyList(), listOf("Como foram as minhas views este mês?", "O que os meus melhores vídeos têm em comum?", "Vale a pena entrar em qual campanha da Viewx?")), null) {} } }
    }
    @Test fun lumi() { LumiMemory.state = LumiState(true, true, null, emptyList(), listOf("Como foram as minhas views este mês?", "O que os meus melhores vídeos têm em comum?", "Vale a pena entrar em qual campanha da Viewx?")); shoot("lumi", tab = true) { LumiScreen() } }
    @Test @Config(qualifiers = LAND) fun lumiWide() { LumiMemory.state = LumiState(true, true, null, emptyList(), listOf("Como foram as minhas views este mês?")); shoot("lumi-wide", tab = true) { LumiScreen() } }

    @Test fun review() = shoot("review") { ReviewFlow("1", o) }
    @Test fun quick() = shoot("quick") { ReviewFlow(null, o) }
    @Test @Config(qualifiers = LAND) fun reviewWide() = shoot("review-wide") { ReviewFlow("1", o) }
    @Test @Config(qualifiers = LAND) fun reviewNotesWide() = shoot("review-notes-wide") { ReviewFlow("2", o) }
    @Test @Config(qualifiers = LAND) fun listWide() = shoot("list-wide", true) { ReviewScreen(o) }
    @Test @Config(qualifiers = LAND) fun metricsWide() = shoot("metrics-wide", true) { MetricsScreen() }
    @Test @Config(qualifiers = LAND) fun calendarWide() = shoot("calendar-wide", true) { CalendarScreen(o) }
    @Test @Config(qualifiers = LAND) fun clipWide() = shoot("clip-wide") { ClipScreen("c1", o) }
    @Test @Config(qualifiers = LAND) fun projectsWide() = shoot("projects-wide") { ProjectsScreen(o) }
    @Test @Config(qualifiers = LAND) fun toolsWide() = shoot("tools-wide") { ToolsScreen() }
    private val modes = ModeState(ModeSettings("free", PLATFORMS, listOf("12:00", "18:00", "21:00")), PLATFORMS, 0, listOf(ModePost("c", "O lance que calou o Maracanã inteiro", "youtube", "2026-12-24T15:00:00Z"), ModePost("c", "Yamal é o melhor do mundo?", "instagram", "2026-12-24T21:00:00Z")))
    private fun viewx(name: String, part: @Composable androidx.compose.foundation.layout.ColumnScope.(VxReport, VxCompare) -> Unit) {
        val demo = json.parseToJsonElement(javaClass.getResource("/viewx-demo.json")!!.readText()) as kotlinx.serialization.json.JsonObject
        val report = json.decodeFromJsonElement(VxReport.serializer(), demo["report"]!!)
        val clipper = json.decodeFromJsonElement(VxCompare.serializer(), demo["clipper"]!!)
        shoot(name) { Lit(Accent(85f)) { androidx.compose.foundation.layout.Column(Modifier.fillMaxSize().padding(16.dp), androidx.compose.foundation.layout.Arrangement.spacedBy(12.dp)) { ViewxTabs(name) {}; part(report, clipper) } } }
    }
    @Test @Config(qualifiers = TALL) fun viewxRankings() = viewx("rankings") { r, _ -> RankingsPart(r.data!!, r.insights, 7, "", {}) {} }
    @Test @Config(qualifiers = TALL) fun viewxPosts() = viewx("posts") { r, _ -> PostsPart(r.data!!) }
    @Test @Config(qualifiers = TALL) fun viewxMoney() = viewx("money") { r, _ -> MoneyPart(r.data!!, r.insights!!.money) }
    @Test @Config(qualifiers = TALL) fun viewxPeople() = viewx("people") { r, c -> SplitCard(r.insights!!.split, r.data!!); Following(r.insights!!.clippers, 7, {}) {}; ClipperBody(c, 7, r.data!!) }

    @Test fun modes() { ModeMemory.state = modes; shoot("modes") { ModesScreen() } }
    @Test @Config(qualifiers = LAND) fun modesWide() { ModeMemory.state = modes; shoot("modes-wide") { ModesScreen() } }
    @Test fun tools() = shoot("tools") { ToolsScreen() }
    @Test @Config(qualifiers = LAND) fun createWide() = shoot("new-wide") { NewProjectScreen() }
    @Test @Config(qualifiers = "w360dp-h1900dp-xhdpi") fun create() = shoot("new") { NewProjectScreen() }
    @Test @Config(qualifiers = "w360dp-h2900dp-xhdpi") fun notifications() {
        org.robolectric.Shadows.shadowOf(RuntimeEnvironment.getApplication() as Application).grantPermissions(android.Manifest.permission.POST_NOTIFICATIONS)
        RuntimeEnvironment.getApplication().getSharedPreferences("notes", 0).edit().putString("prefs", """{"on":true,"quiet":true}""").commit()
        shoot("notify") { NotifySettingsScreen() }
    }
    @Test @Config(qualifiers = "w360dp-h1100dp-xhdpi") fun clipTools() = shoot("clip-tools") {
        androidx.compose.foundation.layout.Column { ClipToolsPanel(Clip("c1", "p1", "Live do Casimiro", "READY", 12.0, 50.0, 38.0, "Gol", render = render), {}, {}) }
    }
    private fun swiping(name: String) = shoot(name) {
        val deck = remember { Deck().also { it.at = -0.34f } }
        val scope = rememberCoroutineScope()
        DeckView(deck, listOf("1", "2")) { i, _ ->
            val d = Decide(LocalApp.current, LocalApi.current, LocalSheets.current, deck, scope, o.review!![i], null)
            ReviewDesk(d, emptyList(), "${i + 1} de 2", i > 0, i == 0)
        }
    }
    @Test @Config(qualifiers = LAND) fun swipeWide() = swiping("swipe-wide")

    private companion object { const val LAND = "w800dp-h360dp-land-xhdpi"; const val TALL = "w360dp-h1700dp-xhdpi" }

    private val rivals = RvReport(
        rivals = listOf(
            RvCard("a", "youtube", "cortesfortes", "Cortes Fortes", followers = 812_000.0, totalViews = 5.4e7, followersGained = 6100.0, viewsGained = 4e6, postsPerWeek = 8.4, usualViews = 49_700.0),
            RvCard("b", "tiktok", "podcortes", "PodCortes Brasil e Companhia Limitada", error = "O TikTok não mostrou esse perfil agora.", usualViews = 142_000.0),
        ),
        videos = (1..6).map { RvVideo("$it", "https://youtu.be/x", "O segredo que a família escondeu durante 30 anos na igreja", publishedAt = now.minusSeconds(it * 90_000L).toString(), views = 744_000.0, rival = "PodCortes Brasil e Companhia", platform = if (it % 2 == 0) "tiktok" else "youtube", outlier = 6.2 / it, viewsPerHour = 3100.0) },
        insights = RvInsights(20, hours = listOf(RvInsight("18h", 8, 3.2), RvInsight("09h", 3, 0.7, true)), words = listOf(RvInsight("padre", 6, 2.4))), gaps = listOf(RvInsight("exorcismo", 4, 3.1, true)),
        mine = listOf(RvMine("youtube", 9, 1.9, 57_000.0)), networks = listOf(RvNetwork("youtube", true), RvNetwork("tiktok", true, "Sem API para isso: ClipForge lê a página pública, e o TikTok pode recusar.")), lastReadAt = now.toString(),
    )
    @Test @Config(qualifiers = TALL) fun rivals() { RivalsMemory.last = rivals; shoot("rivals") { RivalsScreen() } }
    @Test @Config(qualifiers = TALL) fun rivalParts() = shoot("rival-parts") {
        Column(Modifier.padding(16.dp), Arrangement.spacedBy(12.dp)) {
            RivalChannels(rivals) {}
            RivalBody(RvDetail(30, rivals.rivals[0], (1..12).map { RvDay("2026-12-%02d".format(it), views = 1000.0 * it * it) }, rivals.videos.take(2)))
        }
    }
    @Test @Config(qualifiers = TALL) fun rivalSearch() = shoot("rival-search") {
        Column(Modifier.padding(16.dp), Arrangement.spacedBy(12.dp)) {
            RivalSearch {}
            RivalPatterns(rivals)
            GradedTitle(RvTitle("Por que o padre nunca mais voltou?", 85, listOf(RvCheck(true, "Abre uma pergunta na cabeça de quem lê"), RvCheck(false, "Sem número"))))
        }
    }
}
