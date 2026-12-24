/** The rules of a post's words, a draft's curves and the review queue's search. */
package app.clipforge.android

import app.clipforge.android.data.*
import app.clipforge.android.ui.ReviewFind
import org.junit.Assert.*
import org.junit.Test

class WordsTest {
    @Test fun `each network stops what it would refuse`() {
        assertTrue(faults("youtube", Draft("", "x")).any { it.stops })
        assertFalse(faults("youtube", Draft("Gol", "x", listOf("shorts"))).any { it.stops })
        assertTrue(faults("instagram", Draft("", "a".repeat(2201))).any { it.stops })
        assertTrue(faults("instagram", Draft("", "x", (1..31).map { "t$it" })).any { it.stops })
        assertFalse(faults("youtube", Draft("Gol", "a".repeat(4000))).any { it.stops })
    }

    @Test fun `words carried to another network change the handles they can`() {
        val directory = listOf(
            jsonOf("name" to "Ana", "platform" to "tiktok", "handle" to "ana.tt"), jsonOf("name" to "Ana", "platform" to "instagram", "handle" to "ana_ig"),
        )
        val (w, unknown) = carry("tiktok", "instagram", Draft("t", "com @ana.tt e @bia", listOf("fyp", "futebol")), directory)
        assertEquals("com @ana_ig e @bia", w.caption)
        assertEquals(listOf("reels", "futebol"), w.tags)
        assertEquals(setOf("bia"), unknown)
    }

    @Test fun `one tap words are offered once`() {
        val campaign = jsonOf("hashtag" to "#copa", "mentions" to listOf("@liga"))
        val offers = quickWords("tiktok", Draft("Gol", ""), campaign).toMap()
        assertEquals(listOf("copa"), offers["#copa"]!!.tags)
        val taken = quickWords("tiktok", Draft("Gol", "oi @liga", listOf("Copa", "fyp")), campaign).map { it.first }
        assertFalse("#copa" in taken || "@liga" in taken || "#fyp" in taken)
    }

    @Test fun `the word being typed is found`() {
        assertEquals(Typing(false, "fut", 3), typingAt("oi #fut", 7))
        assertEquals(Typing(true, "", 0), typingAt("@", 1))
        assertNull(typingAt("a@b", 3))
        assertNull(typingAt("oi #fut agora", 13))
    }

    @Test fun `captions wrap and light like the site's`() {
        assertEquals(listOf("um dois", "tres"), wrapText("um dois tres", 8, 2))
        val words = jsonOf("text" to "oi gente", "start" to 0.0, "end" to 1.0).cueWords()
        assertEquals(2, words.size)
        assertEquals(1.0, words.last().end, 0.001)
        assertEquals(-1, activeWord(words, -1.0, "karaoke"))
        assertEquals(1, activeWord(words, 2.0, "karaoke"))
        assertEquals(-1, activeWord(words, 2.0, "word-by-word"))
    }

    @Test fun `a scene holds its ends and skips its cuts`() {
        val scene = Scene(removed = listOf(Cut(1.0, 2.0)), framing = Framing(Size2(100.0, 100.0), Box4(), zoom = listOf(ZoomKey(0.0, 1.0), ZoomKey(2.0, 2.0))))
        assertEquals(2.0, scene.output(3.0), 0.001)
        assertEquals(2.0, scene.cutEnd(1.5)!!, 0.001)
        assertNull(scene.cutEnd(2.5))
        assertEquals(1.5, scene.zoomAt(1.0), 0.001)
        assertEquals(2.0, scene.zoomAt(9.0), 0.001)
        assertEquals(0.0, listOf(Key(1.0, 0.0), Key(2.0, 4.0)).sample(0.0), 0.001)
    }

    @Test fun `the review queue is searched by any of its words`() {
        fun item(id: String, title: String) = json.decodeFromString<ReviewItem>("""{"id":"$id","status":"pending","clip":{"id":"c$id","title":"$title","projectId":"p","projectName":"Copa"}}""")
        val all = listOf(item("1", "Gol de falta"), item("2", "Defesa"))
        assertEquals(listOf("1"), ReviewFind(words = "gol").sift(all).map { it.id })
        assertEquals(2, ReviewFind(words = "copa").sift(all).size)
        assertEquals(0, ReviewFind(project = "x").sift(all).size)
    }
}
