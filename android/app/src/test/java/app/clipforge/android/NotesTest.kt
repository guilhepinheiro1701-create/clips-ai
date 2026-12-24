package app.clipforge.android

import app.clipforge.android.data.*
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.LocalTime
import java.time.ZoneOffset

class NotesTest {
    private val now = Instant.parse("2026-12-23T15:00:00Z")
    private val on = NotePrefs(on = true)
    private var next = 0

    private fun post(platform: String, clip: String = "c1", kind: String = "published", waiting: List<String> = emptyList(), at: Instant = now) = News(
        "n${next++}", kind, "Postado no $platform", "Gol\nfoi recusado", "/post", createdAt = at.toString(),
        data = NewsData(clip, "p", platform, "Gol do Neymar", "thumb.jpg", "https://example.com/$platform", waiting),
    )
    private fun plan(news: List<News>, prefs: NotePrefs = on, state: NoteState = NoteState(), alive: Set<String> = emptySet(), at: Instant = now) =
        Notes.plan(news, prefs, state, alive, at, ZoneOffset.UTC)

    @Test fun `four networks make one notification, once the last has answered`() {
        val (none, held) = plan(listOf(post("youtube", waiting = listOf("tiktok", "instagram")), post("instagram", waiting = listOf("tiktok"))))
        assertTrue(none.isEmpty())
        assertEquals(2, held.held.size)
        val (notes, after) = plan(listOf(post("tiktok", kind = "draft", at = now.plusSeconds(40))), state = held, at = now.plusSeconds(41))
        assertEquals("Postado no YouTube e Instagram · Falta publicar no TikTok", notes.single().title)
        assertEquals("Gol do Neymar", notes.single().text)
        assertEquals("clip/c1", notes.single().route)
        assertTrue(after.held.isEmpty())
    }

    @Test fun `a network that never answers does not hold the others for ever`() {
        val (_, held) = plan(listOf(post("youtube", waiting = listOf("tiktok"))))
        assertEquals("Postado no YouTube", plan(emptyList(), state = held, at = now.plusSeconds(31 * 60)).first.single().title)
    }

    @Test fun `a muted network is neither told nor waited for`() {
        val prefs = on.copy(muted = setOf("tiktok"))
        assertEquals("Postado no YouTube", plan(listOf(post("youtube", waiting = listOf("tiktok")), post("tiktok")), prefs).first.single().title)
    }

    @Test fun `without waiting, the same notification grows, and a retry replaces its failure`() {
        val prefs = on.copy(waitAll = false)
        val (first, state) = plan(listOf(post("instagram", kind = "failed", waiting = listOf("youtube"))), prefs)
        assertEquals(Kind.Failed, first.single().kind)
        assertEquals("Instagram: foi recusado", first.single().lines[1])
        val (second, _) = plan(listOf(post("youtube", at = now.plusSeconds(9)), post("instagram", at = now.plusSeconds(60))), prefs, state)
        assertEquals(first.single().tag, second.single().tag)
        assertEquals("Postado no Instagram e YouTube", second.single().title)
    }

    @Test fun `one for each network, or one for everything`() {
        val news = listOf(post("youtube"), post("instagram"), post("youtube", "c2"))
        assertEquals(3, plan(news, on.copy(grouping = Grouping.Network)).first.map { it.tag }.distinct().size)
        val (all, state) = plan(news, on.copy(grouping = Grouping.All))
        assertEquals("Postagens: 3 no ar", all.single().title)
        assertEquals(2, all.single().lines.size)
        val more = listOf(post("tiktok", "c3", at = now.plusSeconds(5)))
        assertEquals("Postagens: 4 no ar", plan(more, on.copy(grouping = Grouping.All), state, setOf("posts")).first.single().title)
        // Swiped away: it starts over.
        assertEquals("Postagens: 1 no ar", plan(more, on.copy(grouping = Grouping.All), state).first.single().title)
    }

    @Test fun `quiet hours cross midnight, and a failure can break them`() {
        val quiet = on.copy(quiet = true, quietFrom = 22 * 60, quietTo = 8 * 60)
        assertTrue(quiet.isQuiet(LocalTime.of(23, 0)))
        assertTrue(quiet.isQuiet(LocalTime.of(7, 59)))
        assertFalse(quiet.isQuiet(LocalTime.of(8, 0)))
        val night = Instant.parse("2026-12-23T23:30:00Z")
        assertTrue(plan(listOf(post("youtube", at = night)), quiet, at = night).first.single().silent)
        assertFalse(plan(listOf(post("youtube", kind = "failed", at = night)), quiet, at = night).first.single().silent)
        assertTrue(plan(listOf(post("youtube", at = night)), quiet.copy(hideInQuiet = true), at = night).first.isEmpty())
    }

    @Test fun `each kind has its own switch, and renders start off`() {
        val render = News("r", "render", "Render complete", "x", createdAt = now.toString(), data = NewsData("c1", clipTitle = "Gol"))
        assertTrue(plan(listOf(render)).first.isEmpty())
        assertEquals("Render pronto", plan(listOf(render), on.with(Kind.Render, true)).first.single().title)
        assertTrue(plan(listOf(post("youtube")), on.with(Kind.Published, false)).first.isEmpty())
        assertTrue(plan(listOf(post("youtube")), NotePrefs(on = false)).first.isEmpty())
    }

    @Test fun `reviews pile up into one`() {
        fun review(clip: String) = News("v$clip", "review", "Clipe novo para revisar", "", "/review", createdAt = now.toString(), data = NewsData(clip, clipTitle = "Clipe $clip"))
        assertEquals("2 clipes para revisar", plan(listOf(review("a"), review("b"))).first.single().title)
        assertEquals(2, plan(listOf(review("a"), review("b")), on.copy(groupReviews = false)).first.size)
    }

    @Test fun `times typed by hand`() {
        assertEquals(83.0, app.clipforge.android.ui.seconds("1:23")!!, 0.0)
        assertEquals(3723.5, app.clipforge.android.ui.seconds("1:02:03,5")!!, 0.0)
        assertNull(app.clipforge.android.ui.seconds("um"))
    }

    @Test fun `pages of the site open where the app has a screen for them`() {
        assertEquals("clip/abc", routeFor("/clips/abc"))
        assertEquals("review", routeFor("/review?item=1"))
        assertEquals("styles", routeFor("/templates"))
        assertEquals("home", routeFor("/something-new"))
        assertEquals("https://youtu.be/x", firstLink("Olha isso https://youtu.be/x."))
    }
}
