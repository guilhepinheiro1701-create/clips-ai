package app.clipforge.android

import android.app.Application
import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import androidx.navigation.compose.rememberNavController
import app.clipforge.android.data.*
import app.clipforge.android.ui.*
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
    @Test @Config(qualifiers = LAND) fun homeWide() = shoot("home-wide", true) { Home(o) }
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
            val d = Decide(LocalApp.current, LocalApi.current, LocalSheets.current, deck, scope, o.review!![i], null, null)
            ReviewDesk(d, emptyList(), "${i + 1} de 2", i > 0, i == 0)
        }
    }
    @Test @Config(qualifiers = LAND) fun swipeWide() = swiping("swipe-wide")

    private companion object { const val LAND = "w800dp-h360dp-land-xhdpi" }
}
