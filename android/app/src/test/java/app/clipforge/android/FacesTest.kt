package app.clipforge.android

import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.test.core.app.ApplicationProvider
import app.clipforge.android.data.*
import app.clipforge.android.live.*
import org.junit.Assert.assertFalse
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.Assume.assumeTrue
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import java.time.Instant
import java.time.LocalDate
import java.time.temporal.ChronoUnit

/** Every card at the sizes a launcher gives, on one sheet each: android/build/screens/face-<name>.png. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w412dp-h900dp-xhdpi")
class FacesTest {
    private val context get() = ApplicationProvider.getApplicationContext<android.content.Context>()

    @Test fun draws() {
        assumeTrue(System.getProperty("screens") == "on")
        val sizes = listOf(170 to 80, 170 to 170, 350 to 80, 350 to 170, 350 to 260, 350 to 360, 470 to 210)
        val dir = File(System.getProperty("screens.dir") ?: "build/screens").apply { mkdirs() }
        for (face in Face.entries) {
            val sheet = Bitmap.createBitmap(2 * 730, 2 * 830, Bitmap.Config.ARGB_8888)
            val at = listOf(0 to 0, 0 to 90, 180 to 0, 180 to 90, 180 to 270, 0 to 0, 0 to 540)
            sizes.filter { it != 350 to 360 }.forEachIndexed { n, (w, h) -> val i = if (n == 5) 6 else n
                val b = paint(context, face, Sample.pulse, w.toFloat(), h.toFloat(), 2f) { null }
                val (x, y) = at[i]
                Canvas(sheet).drawBitmap(b, 2f * x, 2f * y, null)
            }
            // The launcher's list, before the owner has numbers: copied to res/drawable-nodpi by hand when a card changes.
            for ((name, f) in listOf(face.name to face) + if (face == Face.Views) listOf(Widgets.TURNING to Face.Star) else emptyList()) {
                val (w, h) = f.cells
                val b = paint(context, f, Sample.pulse, w * 86f, h * 86f, 1.6f) { null }
                val round = Bitmap.createBitmap(b.width, b.height, Bitmap.Config.ARGB_8888)
                Canvas(round).drawRoundRect(0f, 0f, b.width.toFloat(), b.height.toFloat(), 38f, 38f, android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply { shader = android.graphics.BitmapShader(b, android.graphics.Shader.TileMode.CLAMP, android.graphics.Shader.TileMode.CLAMP) })
                File(dir, "preview-${name.lowercase()}.png").outputStream().use { round.compress(Bitmap.CompressFormat.PNG, 100, it) }
            }
            File(dir, "face-${face.name}.png").outputStream().use { sheet.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
    }

    /** Glass covers more than half of what is behind it everywhere, and still lets some of it through. */
    @Test fun glass() {
        val dir = File("build/screens").apply { mkdirs() }
        for (face in listOf(Face.entries.first(), Face.entries.last())) {
            val b = paint(context, face, Sample.pulse, 350f, 170f, 2f, 0.62f) { null }
            for ((x, y) in listOf(350 to 30, 30 to 300, 690 to 170)) assertTrue(android.graphics.Color.alpha(b.getPixel(x, y)) in 190..254)
            val wall = Bitmap.createBitmap(b.width + 80, b.height + 80, Bitmap.Config.ARGB_8888)
            Canvas(wall).apply {
                drawPaint(android.graphics.Paint().apply { shader = android.graphics.LinearGradient(0f, 0f, wall.width.toFloat(), wall.height.toFloat(), intArrayOf(0xFFFFB36B.toInt(), 0xFFE0567A.toInt(), 0xFF3E6BD6.toInt()), null, android.graphics.Shader.TileMode.CLAMP) })
                clipPath(android.graphics.Path().apply { addRoundRect(40f, 40f, 40f + b.width, 40f + b.height, 56f, 56f, android.graphics.Path.Direction.CW) })
                drawBitmap(b, 40f, 40f, null)
            }
            File(dir, "glass-${face.name}.png").outputStream().use { wall.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
    }

    /** A new house has nothing to show yet, and every card has to say so instead of breaking. */
    @Test fun drawsNothing() {
        for (face in Face.entries) for ((w, h) in listOf(60 to 60, 170 to 170, 350 to 80, 350 to 260)) paint(context, face, Pulse(), w.toFloat(), h.toFloat(), 1f) { null }
    }

    /** The launcher lists each widget by the words in strings.xml: the same as in the app. */
    @Test fun named() {
        for (f in Face.entries) {
            fun word(id: String) = context.getString(context.resources.getIdentifier(id, "string", context.packageName))
            assertEquals(f.title, word("widget_${f.name.lowercase()}"))
            assertEquals(f.detail, word("widget_${f.name.lowercase()}_about"))
            Class.forName(Widgets.component(context, f.name).className)
        }
        assertTrue(Widgets.names.size >= 15)
        assertTrue(Face.entries.map { it.hue to it.icon }.distinct().size == Face.entries.size)
    }

    @Test fun hands() {
        // What the launcher receives, at every size and with nothing to show.
        for (name in Widgets.names) for (p in listOf(Sample.pulse, Pulse())) {
            val v = Widgets.views(context, name, p, listOf(android.util.SizeF(170f, 170f), android.util.SizeF(350f, 90f))) { null }
            v.apply(context, android.widget.FrameLayout(context))
        }
    }

    @Test fun live() {
        val p = Sample.pulse
        for (k in LiveKind.entries) {
            val card = LiveNote.card(k, p)!!
            assertTrue(card.title.isNotBlank() && card.text.isNotBlank() && card.chip.isNotBlank())
            if (card.progress != null) assertTrue(card.progress!! in 0..1000)
            val n = LiveNote.build(context, card, LivePrefs(on = true), null)
            assertTrue(n.flags and android.app.Notification.FLAG_ONGOING_EVENT != 0)
            if (android.os.Build.VERSION.SDK_INT >= 36) {
                // What Android asks of a live notification, and the word Samsung's Now Bar waits for.
                assertTrue(n.hasPromotableCharacteristics())
                assertFalse("signed as Gemini", n.extras.containsKey("android.ongoingActivityNoti.automation"))
                assertEquals(false, n.extras.containsKey("android.ongoingActivityNoti.style"))
            }
        }
        assertEquals(null, LiveNote.card(LiveKind.Next, Pulse()))
        // Turning, and a post about to go out comes first.
        val both = LivePrefs(on = true, show = listOf(LiveKind.Next, LiveKind.Views))
        assertEquals(listOf(LiveKind.Next, LiveKind.Views, LiveKind.Next), (0..2).map { LiveNote.pick(p, both, it)!!.kind })
        val soon = p.next()!!.at.minusSeconds(300)
        assertEquals(LiveKind.Next, LiveNote.pick(p, both, 1, soon)!!.kind)
        assertEquals(null, LiveNote.pick(p, both.copy(near = 1), 0))
        assertEquals(false, LivePrefs().on)
    }

    @Test fun reads() {
        val p = Sample.pulse
        assertEquals(listOf("youtube", "instagram", "tiktok"), p.next()!!.platforms)
        assertTrue(p.weekly!! > 0)
        assertEquals(12, p.outlook!!.position)
        assertTrue(p.insights().size >= 5)
        assertEquals(emptyList<Insight>(), Pulse().insights().filter { it.title != "Agenda vazia" })
        assertEquals("1h 20min", span(java.time.Duration.ofMinutes(80)))
        assertEquals("1:02:03", ticking(java.time.Duration.ofSeconds(3723)))
    }
}

object Sample {
    private val now = Instant.now()
    private fun post(id: String, network: String, status: String, hours: Double, title: String, clip: String) = now.plusSeconds((hours * 3600).toLong()).toString().let {
        Post(id, clip, title, "p", network, title = title, status = status, scheduledAt = it, publishedAt = it.takeIf { status == "published" }, url = "https://x".takeIf { status == "published" })
    }
    val pulse = Pulse(
        at = System.currentTimeMillis(),
        posts = listOf(
            post("1", "youtube", "scheduled", 1.4, "O gol que ninguém esperava no último minuto da final", "a"), post("2", "instagram", "scheduled", 1.45, "O gol que ninguém esperava", "a"), post("3", "tiktok", "scheduled", 1.5, "O gol", "a"),
            post("4", "youtube", "scheduled", 5.0, "Ele não acreditou no que viu", "b"), post("5", "facebook", "scheduled", 26.0, "A defesa do ano", "c"), post("6", "tiktok", "scheduled", 50.0, "Mais um", "d"),
            post("7", "youtube", "published", -2.0, "A jogada ensaiada que deu certo", "e"), post("8", "instagram", "published", -2.1, "A jogada ensaiada", "e"), post("9", "tiktok", "failed", -4.0, "Falhou", "f"), post("10", "facebook", "published", -20.0, "O drible impossível", "g"),
        ),
        waiting = listOf("Um clipe para revisar com nome comprido", "Outro", "Mais um", "Quarto").mapIndexed { i, t -> ReviewItem("r$i", clip = ReviewClip("c$i", t)) },
        fixing = 2, approved = 5, jobs = listOf(ActiveJob("j", "p", "RUNNING", "TRANSCRIBING", 42.0, NameOnly("Flamengo x Palmeiras completo"))),
        month = Metrics(
            30, total = 1_284_530.0, previous = 980_000.0, posts = 61,
            byChannel = listOf(MxChannel("tiktok", 612_000.0, 0.476, 30), MxChannel("instagram", 401_000.0, 0.312, 19), MxChannel("youtube", 230_530.0, 0.179, 9), MxChannel("kwai", 41_000.0, 0.032, 3)),
            daily = (29L downTo 0L).map { MxDay(LocalDate.now().minusDays(it).toString(), 20_000.0 + 14_000 * Math.sin(it / 2.3) + (29 - it) * 900) },
            top = listOf(
                MxVideo("tiktok", "O dia em que o streamer perdeu tudo no último segundo da final", null, 412_000.0, now.minus(3, ChronoUnit.DAYS).toString()), MxVideo("instagram", "A defesa que parou o estádio", null, 198_400.0),
                MxVideo("youtube", "Gol de bicicleta", null, 91_200.0), MxVideo("kwai", null, null, 40_000.0), MxVideo("tiktok", "Quase", null, 22_000.0),
            ),
        ),
        viewx = VxReport(
            data = VxData(boards = mapOf("k" to VxBoard((8..16).map { VxRow(it, "u$it", "clipador_$it", 900_000.0 - it * 31_000) }, VxRow(12, "me", "eu", 900_000.0 - 12 * 31_000))), account = VxAccount(VxUser("u"), VxBalance(1_345.0, 765.0, 12_456.0))),
            forecast = VxForecast(campaigns = listOf(VxOutlook("k", name = "Campeonato de Cortes - Futebol Brasileiro Série A", daysLeft = 11, position = 12, views = 528_000.0, nextGoal = VxGoal(10, 90_000.0, 8_400.0, 300.0))), revenue = Range(300.0, 820.0, 1400.0)),
            insights = VxInsights(
                advice = listOf(VxAdvice("z", name = "Campeonato de Cortes - Podcast da Virada", verdict = "join", expected = 1_240.0, perThousand = 3.1, daysLeft = 18)),
                progress = listOf(VxGoalProgress("a", label = "R$ 3.000 no mês", progress = 0.62, onTrack = true), VxGoalProgress("b", label = "50 mil views por dia", progress = 0.81), VxGoalProgress("c", label = "Top 10 em Futebol", progress = 0.4)),
            ),
        ),
    )
}
