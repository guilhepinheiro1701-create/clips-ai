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
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performClick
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
        val o = runBlocking { Overview(null, emptyList(), emptyList(), api.projects().items, api.clips(false, "recent", 1).items) }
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
        settle()
        taps.forEach { t ->
            repeat(20) { if (compose.onAllNodesWithText(t).fetchSemanticsNodes().isEmpty()) settle(500) }
            compose.onAllNodesWithText(t).onFirst().performClick(); settle(900)
        }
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
    @Test @Config(qualifiers = "w360dp-h2600dp-xhdpi") fun rules() { val id = preset(); shoot("rules", "Regras") { PresetScreen(id) } }
    @Test fun settings() = shoot("settings") { SettingsScreen(o) }
    @Test fun settingsProjects() = shoot("settings-projects") { SettingsPart("projects") }
    @Test @Config(qualifiers = "w360dp-h3400dp-xhdpi") fun settingsSocial() = shoot("settings-social") { SettingsPart("social") }
    @Test fun settingsAi() = shoot("settings-ai") { SettingsPart("ai") }
    @Test @Config(qualifiers = "w360dp-h2200dp-xhdpi") fun settingsMcp() = shoot("settings-mcp") { SettingsPart("mcp") }
    @Test @Config(qualifiers = "w360dp-h2200dp-xhdpi") fun settingsPush() = shoot("settings-push") { SettingsPart("push") }
    @Test fun settingsTaste() = shoot("settings-taste") { SettingsPart("taste") }
    @Test fun settingsCookies() = shoot("settings-cookies") { SettingsPart("cookies") }
    @Test fun settingsServer() = shoot("settings-server") { SettingsPart("server") }
    @Test fun settingsAccount() = shoot("settings-account") { SettingsPart("account") }
    @Test fun plan() = shoot("plan") { CalendarScreen(o, "campaigns") }
    @Test fun post() = shoot("post") { PostScreen(o.recent!!.first().id, null, o) }

    private fun preset() = runBlocking {
        val list = api.read("learning").list("profiles")
        (list.firstOrNull() ?: api.change("POST", "learning", jsonOf("name" to "Do teste", "kind" to "any")).obj("profile")).str("id")!!
    }
}
