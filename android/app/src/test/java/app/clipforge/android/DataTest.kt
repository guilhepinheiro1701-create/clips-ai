package app.clipforge.android

import app.clipforge.android.data.*
import app.clipforge.android.ui.clock
import app.clipforge.android.ui.parseTags
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneId

class DataTest {
    private fun post(platform: String, status: String, url: String? = null, at: String? = null) =
        Post(id = "$platform-$status-$at", platform = platform, status = status, url = url, scheduledAt = at)

    @Test fun `an address is whatever the owner can reasonably type`() {
        assertEquals("http://umbrel.local:8794/", parseAddress("umbrel.local").toString())
        assertEquals("http://10.0.0.7:8794/", parseAddress(" 10.0.0.7 ").toString())
        assertEquals("http://10.0.0.7:9000/", parseAddress("10.0.0.7:9000").toString())
        assertEquals("http://umbrel.local:8794/", parseAddress("http://umbrel.local:8794/dashboard?x=1").toString())
        assertEquals("https", parseAddress("https://umbrel.tail1234.ts.net")!!.scheme)
        assertNull(parseAddress(""))
        assertNull(parseAddress("not an address"))
    }

    @Test fun `a TikTok post without a link is a draft, not public`() {
        assertEquals(PostKind.Draft, post("tiktok", "published").kind)
        assertEquals("Na caixa do TikTok", post("tiktok", "published").label)
        assertTrue(post("tiktok", "published").explanation!!.startsWith("O TikTok recebeu o vídeo"))
        assertEquals(PostKind.Live, post("tiktok", "published", "https://tiktok.com/@a/video/1").kind)
    }

    @Test fun `other states keep their own word`() {
        assertEquals(PostKind.Live, post("youtube", "published").kind)
        assertNotNull(post("youtube", "published").explanation)
        assertEquals(PostKind.Working, post("instagram", "processing").kind)
        assertEquals("O Instagram não disse o motivo.", post("instagram", "failed").explanation)
        assertTrue(post("youtube", "scheduled").isLive)
        assertTrue(!post("youtube", "failed").isLive && !post("youtube", "cancelled").isLive)
    }

    @Test fun `days follow the phone's clock, and cancelled posts are gone`() {
        val posts = listOf(
            post("youtube", "scheduled", at = "2026-12-20T02:00:00.000Z"),
            post("tiktok", "scheduled", at = "2026-12-19T15:00:00.000Z"),
            post("instagram", "cancelled", at = "2026-12-19T15:00:00.000Z"),
        )
        val days = posts.byDay(ZoneId.of("America/Sao_Paulo"))
        assertEquals(setOf(LocalDate.of(2026, 12, 19)), days.keys)
        assertEquals(listOf("tiktok", "youtube"), days.values.single().map { it.platform })
    }

    @Test fun `answers with unknown and missing fields still read`() {
        val item = json.decodeFromString<ReviewAnswer>(
            """{"item":{"id":"r","status":"pending","new":1,"message":null,"texts":{"youtube":{"title":"T","hashtags":["a"]}},
               "clip":{"id":"c","title":"Clip","description":"D","hashtags":[],"score":81.5},"render":null,"notes":[],"posts":{"youtube":null}}}""",
        ).item
        assertEquals("T", item.textFor("youtube").title)
        assertEquals("Clip", item.textFor("tiktok").title)
        assertEquals("everyone, without asking", "PUBLIC_TO_EVERYONE", item.textFor("tiktok").privacy)
    }

    @Test fun `small words`() {
        assertEquals(listOf("gaming", "shorts"), parseTags("#gaming, shorts  #gaming"))
        assertEquals("1:05", clock(65.4))
        assertEquals("2:00:09", clock(7209.0))
    }
}
