package app.clipforge.android

import android.graphics.Bitmap
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import androidx.navigation.compose.rememberNavController
import app.clipforge.android.data.*
import app.clipforge.android.ui.*
import dev.chrisbanes.haze.HazeState
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

/**
 * Pictures of the app's parts on a narrow phone (360 dp), with long Portuguese text, to see that nothing is cut.
 * Off by default; `./gradlew testDebugUnitTest -Pscreens` writes the PNGs to android/build/screens.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w360dp-h1400dp-xhdpi")
class ScreensTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    private fun shoot(name: String, content: @Composable () -> Unit) {
        assumeTrue(System.getProperty("screens") == "on")
        compose.setContent {
            ClipForgeTheme {
                CompositionLocalProvider(LocalNav provides rememberNavController(), LocalBackdrop provides HazeState()) {
                    Column(Modifier.background(Color(0xFF0B0B12)).padding(16.dp), Arrangement.spacedBy(12.dp)) { content() }
                }
            }
        }
        compose.waitForIdle()
        // Draw the window's view straight into a bitmap (captureToImage waits for a frame Robolectric never sends).
        val view = compose.activity.window.decorView.findViewById<android.view.ViewGroup>(android.R.id.content).getChildAt(0)
        val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        view.draw(android.graphics.Canvas(bitmap))
        val dir = File(System.getProperty("screens.dir") ?: "build/screens").apply { mkdirs() }
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private val metrics = Metrics(
        days = 30, from = "2026-11-23", to = "2026-12-22", total = 1_284_530.0, previous = 980_000.0, perDay = 42_817.0, posts = 61, viewsPerPost = 21_058.0,
        byChannel = listOf(
            MxChannel("tiktok", 812_000.0, 0.632, 30), MxChannel("instagram", 301_000.0, 0.234, 19),
            MxChannel("youtube", 150_530.0, 0.117, 9), MxChannel("kwai", 21_000.0, 0.017, 3),
        ),
        top = listOf(
            MxVideo("tiktok", "O dia em que o streamer perdeu tudo no último segundo da final do campeonato", "https://tiktok.com/@a/video/1", 412_000.0, "2026-12-20T10:00:00Z", "Campeonato de Cortes - Lumo"),
            MxVideo("instagram", null, "https://instagram.com/reel/x", 98_400.0, "2026-12-18T10:00:00Z", "Campeonato de Cortes - Lumo"),
            MxVideo("youtube", "Short", null, 1_200.0, "2026-12-01T10:00:00Z", null, clipId = "c1"),
        ),
    )

    @Test fun metrics() = shoot("metrics") {
        Segments(listOf(7 to "7 dias", 30 to "30 dias", 90 to "90 dias", 0 to "Tudo"), 30) {}
        Totals(metrics)
        Channels(metrics.byChannel)
        Column { metrics.top.forEachIndexed { i, v -> VideoRow(i + 1, v) } }
    }

    @Test fun viewx() = shoot("viewx") {
        Segments(listOf("a" to "Resumo", "b" to "Campanhas", "c" to "Rankings", "d" to "Simular", "e" to "Metas"), "a") {}
        Balance(VxAccount(VxUser("u", "clipador_muito_comprido"), VxBalance(12_345.0, 98_765.0, 123_456.0, 50.0)))
        GoalCard(VxGoalProgress("position", "c", "#3 em Campeonato de Cortes de Futebol Brasileiro", 3.0, 7.0, 0.4, 1234.0, false, "Rumo ao #7; o #3 paga R$ 1.500."))
        CampaignHead(null, "Campeonato de Cortes de Futebol Brasileiro Série A", "1º R$ 5.000 · 20 pagos · 12 dias restantes") { Tag("Vale entrar", Ink.Good) }
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
            Figure("Previsto", "R$ 12.345", "termina #12", Ink.Good)
            Figure("Por 1000 views", "R$ 1.234", null)
            Figure("Seu ritmo", "123,4k/d", "se entrar")
        }
    }

    @Test fun quickNotes() = shoot("quick-notes") {
        val notes = listOf("Corta o silêncio", "Legenda maior", "Zoom no rosto", "Começa no gancho", "Tira a música alta", "Mais curto")
            .map { QuickNote(it, it, "Texto completo da correção: $it") }
        QuickNoteBalloons(notes, enabled = true) {}
        Field("", "O que deve mudar?", lines = 3, hint = "Corte o silêncio antes da piada") {}
    }

    @Test fun home() = shoot("home") {
        Row(Modifier.height(IntrinsicSize.Max), Arrangement.spacedBy(10.dp)) {
            Cell(Icons.Wand, "Ajustando", "12 com o Claude") {}
            Cell(Icons.Check, "Aprovados", "13 esperando") {}
            Cell(Icons.Send, "Agendados", "21 posts") {}
        }
        Row(Modifier.height(IntrinsicSize.Max), Arrangement.spacedBy(10.dp)) {
            Cell(Icons.Inbox, "Falta publicar", "4 no TikTok") {}
            Cell(Icons.Alert, "Falhas", "3 na semana") {}
            Cell(Icons.Film, "Projetos", "2 processando") {}
        }
        Status("Mostrando o que havia antes. Não foi possível falar com o ClipForge. Confira se o celular está na rede de casa.", Ink.Warn)
        GlassButton("Escolher o horário você mesmo", Modifier.fillMaxWidth()) {}
        Tab.entries.forEach { Dock(it, 3) {} }
    }
}
