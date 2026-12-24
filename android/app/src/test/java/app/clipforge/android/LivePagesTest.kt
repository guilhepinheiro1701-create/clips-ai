package app.clipforge.android

import android.app.Application
import android.graphics.Bitmap
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.*
import androidx.compose.ui.unit.dp
import androidx.navigation.compose.rememberNavController
import app.clipforge.android.data.*
import app.clipforge.android.ui.*
import dev.chrisbanes.haze.HazeState
import kotlinx.coroutines.runBlocking
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.File

/** The pages that read everything from the server, drawn from a running ClipForge: `-Pscreens -Pserver=http://127.0.0.1:3000`. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w360dp-h1700dp-xhdpi")
class LivePagesTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()
    private val api = Api(System.getProperty("server")!!.let { "$it/" }.toHttpUrl())

    private fun settle(ms: Long = 1500) { val end = System.currentTimeMillis() + ms; while (System.currentTimeMillis() < end) { Thread.sleep(40); shadowOf(Looper.getMainLooper()).idle(); compose.waitForIdle() } }

    private fun shoot(name: String, vararg taps: String, content: @Composable () -> Unit) {
        val app = AppModel(RuntimeEnvironment.getApplication() as Application)
        val o = runBlocking { Overview(null, api.review(), emptyList(), api.projects().items, api.clips(false, "recent", 1).items) }
        this.o = o
        compose.setContent {
            val sheets = remember { SheetHost() }
            val haze = remember { HazeState() }
            ClipForgeTheme {
                CompositionLocalProvider(
                    LocalApp provides app, LocalApi provides api, LocalSheets provides sheets, LocalNav provides rememberNavController(), LocalBackdrop provides haze,
                    LocalLight provides remember { mutableStateOf(Accent.Home) }, LocalRail provides androidx.compose.ui.unit.Dp(0f),
                ) { Box(Modifier.fillMaxSize()) { Wallpaper(); content(); SheetLayer(sheets, haze) } }
            }
        }
        settle(2500)
        taps.forEach { t ->
            repeat(20) { if (compose.onAllNodesWithText(t).fetchSemanticsNodes().isEmpty()) settle(500) }
            compose.onAllNodesWithText(t).onFirst().run { runCatching { performScrollTo() }; performClick() }; settle(2200)
        }
        save(name)
    }

    private fun save(name: String) {
        val view = compose.activity.window.decorView.findViewById<android.view.ViewGroup>(android.R.id.content).getChildAt(0)
        fun hide(v: android.view.View) { if (v is android.view.TextureView) v.visibility = android.view.View.INVISIBLE; if (v is android.view.ViewGroup) (0 until v.childCount).forEach { hide(v.getChildAt(it)) } }
        hide(view)
        val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        view.draw(android.graphics.Canvas(bitmap))
        File(File(System.getProperty("screens.dir") ?: "build/screens").apply { mkdirs() }, "live-$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }
    private lateinit var o: Overview

    @Test fun production() = shoot("production", "Produção") { MetricsScreen() }
    @Test fun covers() = shoot("covers") { CoversScreen() }
    @Test fun styles() = shoot("styles") { StylesScreen() }
    @Test @Config(qualifiers = "w360dp-h2600dp-xhdpi") fun styleEditor() = shoot("style-editor", "Karaoke") { StylesScreen() }
    @Test @Config(qualifiers = "w360dp-h2200dp-xhdpi") fun brand() = shoot("brand") { BrandScreen() }
    @Test fun learning() = shoot("learning") { LearningScreen() }
    @Test @Config(qualifiers = "w360dp-h2600dp-xhdpi") fun weights() { val id = preset(); shoot("weights", "Pesos") { PresetScreen(id) } }
    @Test @Config(qualifiers = "w360dp-h1600dp-xhdpi") fun examples() { val id = preset(); shoot("examples", "Exemplos") { PresetScreen(id) } }
    /** Sheets a tap opens. */
    @Test @Config(qualifiers = "w384dp-h1000dp-xhdpi") fun sheetFind() { shoot("sheet-find") { ReviewScreen(o) }; compose.onNodeWithContentDescription("Buscar e filtrar").performClick(); settle(1500); save("sheet-find") }
    @Test @Config(qualifiers = "w384dp-h1400dp-xhdpi") fun sheetHandles() { shoot("sheet-handles") { PostScreen(null, null, o) }; compose.onNodeWithContentDescription("Canais e seus @").performClick(); settle(2500); save("sheet-handles") }
    @Test @Config(qualifiers = "w360dp-h2600dp-xhdpi") fun rules() { val id = preset(); shoot("rules", "Regras") { PresetScreen(id) } }
    @Test fun settings() = shoot("settings") { SettingsScreen(o) }
    @Test fun settingsProjects() = shoot("settings-projects") { SettingsPart("projects") }
    @Test @Config(qualifiers = "w360dp-h3400dp-xhdpi") fun settingsSocial() = shoot("settings-social") { SettingsPart("social") }
    @Test @Config(qualifiers = "w360dp-h2600dp-xhdpi") fun settingsLikes() = shoot("settings-likes") { SettingsPart("likes") }
    @Test @Config(qualifiers = "w360dp-h4200dp-xhdpi") fun settingsLikesGuide() = shoot("settings-likes-guide", "Como fazer, passo a passo") { SettingsPart("likes") }
    @Test fun settingsAi() = shoot("settings-ai") { SettingsPart("ai") }
    @Test @Config(qualifiers = "w360dp-h2200dp-xhdpi") fun settingsMcp() = shoot("settings-mcp") { SettingsPart("mcp") }
    @Test @Config(qualifiers = "w360dp-h2200dp-xhdpi") fun settingsPush() = shoot("settings-push") { SettingsPart("push") }
    @Test fun settingsTaste() = shoot("settings-taste") { SettingsPart("taste") }
    @Test fun settingsCookies() = shoot("settings-cookies") { SettingsPart("cookies") }
    @Test fun settingsServer() = shoot("settings-server") { SettingsPart("server") }
    @Test fun settingsAccount() = shoot("settings-account") { SettingsPart("account") }
    @Test fun plan() = shoot("plan") { CalendarScreen(o, "campaigns") }
    @Test fun post() = shoot("post") { PostScreen(o.recent!!.first().id, null, o) }

    // The editor, one shot a tool, on the clip `-Pclip=` names.
    private val clip get() = System.getProperty("clip").orEmpty().ifEmpty { runBlocking { api.clips(false, "recent", 1).items.first().id } }
    @Test @Config(qualifiers = "w384dp-h832dp-xhdpi") fun editorLines() = shoot("editor-lines") { EditorScreen(clip) }
    @Test @Config(qualifiers = "w384dp-h2600dp-xhdpi") fun editorCaptions() = shoot("editor-captions", "Legenda") { EditorScreen(clip) }
    @Test @Config(qualifiers = "w384dp-h2400dp-xhdpi") fun editorFrame() = shoot("editor-frame", "Quadro") { EditorScreen(clip) }
    @Test @Config(qualifiers = "w384dp-h4200dp-xhdpi") fun editorLayers() = shoot("editor-layers", "Camadas") { EditorScreen(clip) }
    @Test @Config(qualifiers = "w384dp-h2800dp-xhdpi") fun editorSound() = shoot("editor-sound", "Som") { EditorScreen(clip) }
    @Test @Config(qualifiers = "w384dp-h2600dp-xhdpi") fun editorText() = shoot("editor-text", "Texto") { EditorScreen(clip) }
    @Test @Config(qualifiers = "w384dp-h2400dp-xhdpi") fun editorScore() = shoot("editor-score", "Nota") { EditorScreen(clip) }
    @Test @Config(qualifiers = "w832dp-h384dp-land-xhdpi") fun editorWide() = shoot("editor-wide", "Quadro") { EditorScreen(clip) }

    /** What a finger does, and what comes back. Nothing here is saved. */
    @Test @Config(qualifiers = "w384dp-h1400dp-xhdpi") fun editorWorks() {
        shoot("editor-works") { EditorScreen(clip) }
        fun wait(what: String, ok: () -> Boolean) { repeat(40) { if (ok()) return; settle(250) }; error("Não aconteceu: $what") }
        fun seen(text: String) = compose.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()
        val lines = compose.onAllNodesWithText(" falas", substring = true).onFirst().fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsProperties.Text].first().text.substringBefore(' ').toInt()
        val bar = compose.onNodeWithContentDescription("Linha do tempo")
        bar.performTouchInput { down(androidx.compose.ui.geometry.Offset(centerX + 60.dp.toPx(), height - 12.dp.toPx())); repeat(4) { moveBy(androidx.compose.ui.geometry.Offset(-12.dp.toPx(), 0f)); advanceEventTime(16) }; up() }
        settle(600)
        check(!seen("0:00 / ")) { "A agulha não andou" }
        compose.onNodeWithContentDescription("Dividir a fala na agulha").performClick()
        wait("dividir") { seen("${lines + 1} falas") }
        compose.onNodeWithContentDescription("Desfazer").performClick()
        wait("desfazer") { seen("$lines falas") }
        compose.onNodeWithContentDescription("Fala anterior").performClick(); compose.onNodeWithContentDescription("Fala anterior").performClick(); settle(400)
        // The start edge, pulled in: lines go with it.
        bar.performTouchInput { down(androidx.compose.ui.geometry.Offset(centerX - 8.dp.toPx(), height - 12.dp.toPx())); repeat(8) { moveBy(androidx.compose.ui.geometry.Offset(12.dp.toPx(), 0f)); advanceEventTime(16) }; up() }
        wait("aparar") { !seen("$lines falas") }
        compose.onNodeWithContentDescription("Desfazer").performClick()
        wait("voltar") { seen("$lines falas") }
        compose.onAllNodesWithText("Camadas").onFirst().performClick(); settle(600)
        compose.onAllNodesWithText("Texto").onLast().performScrollTo().performClick()
        wait("camada") { seen("Novo texto") }
        settle(2500)
        save("editor-works")
    }

    /** The project `-Ppage=` names: its live, order, transcript and brief. */
    private val project get() = System.getProperty("page").orEmpty().ifEmpty { runBlocking { api.projects().items.first().id } }
    @Test @Config(qualifiers = "w384dp-h2600dp-xhdpi") fun project() = shoot("project") { ProjectScreen(project) }
    @Test @Config(qualifiers = "w384dp-h2600dp-xhdpi") fun projectSaid() = shoot("project-said", "Transcrição") { ProjectScreen(project) }
    @Test @Config(qualifiers = "w384dp-h2600dp-xhdpi") fun projectBrief() = shoot("project-brief", "Resumo") { ProjectScreen(project) }

    @Test @Config(qualifiers = "w384dp-h2600dp-xhdpi") fun projectJoin() = shoot("project-join", "Juntar clipes") { ProjectScreen(project) }
    @Test @Config(qualifiers = "w384dp-h2600dp-xhdpi") fun extrasCreate() = shoot("extras-create", "Mais opções") { NewProjectScreen() }
    @Test @Config(qualifiers = "w384dp-h1000dp-xhdpi") fun extrasLibrary() = shoot("extras-library", "Foto") { LibraryScreen() }
    @Test @Config(qualifiers = "w384dp-h1000dp-xhdpi") fun extrasReview() = shoot("extras-review") { ReviewScreen(o) }
    @Test @Config(qualifiers = "w384dp-h2600dp-xhdpi") fun extrasWords() = shoot("extras-words", "Editar") { ReviewFlow(o.review!!.first().id, o) }
    @Test @Config(qualifiers = "w832dp-h384dp-land-xhdpi") fun extrasDesk() = shoot("extras-desk") { ReviewFlow(o.review!!.first().id, o) }
    @Test @Config(qualifiers = "w384dp-h1000dp-xhdpi") fun extrasHandles() = shoot("extras-handles") { val s = LocalSheets.current; androidx.compose.runtime.LaunchedEffect(Unit) { s.show("Canais e seus @") { HandlesSheet() } } }

    private fun preset() = runBlocking {
        val list = api.read("learning").list("profiles")
        (list.firstOrNull() ?: api.change("POST", "learning", jsonOf("name" to "Do teste", "kind" to "any")).obj("profile")).str("id")!!
    }
}
