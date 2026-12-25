package app.clipforge.android

import app.clipforge.android.data.*
import org.junit.Assert.assertEquals
import org.junit.Test

class RivalsTest {
    private fun video(id: String, platform: String, views: Double?, outlier: Double?) = RvVideo(id, platform = platform, views = views, outlier = outlier)

    @Test fun `a sort leaves out videos whose number is not known`() {
        val all = listOf(video("a", "youtube", 10.0, null), video("b", "tiktok", 5.0, 3.0), video("c", "youtube", null, 6.0))
        assertEquals(listOf("c", "b"), RvSort.Outlier.pick(all, null).map { it.videoId })
        assertEquals(listOf("a", "b"), RvSort.Views.pick(all, null).map { it.videoId })
        assertEquals(listOf("c"), RvSort.Outlier.pick(all, "youtube").map { it.videoId })
    }

    @Test fun `views a day are the difference between readings, never below zero`() {
        val days = listOf(RvDay("1", views = 100.0), RvDay("2", views = 150.0), RvDay("3", views = null), RvDay("4", views = 90.0), RvDay("5", views = 80.0))
        assertEquals(listOf("2" to 50.0, "5" to 0.0), RvDetail(rival = RvCard("x"), history = days).daily())
    }

    @Test fun `a notice about a rival opens that rival`() {
        assertEquals("rivals?rival=cm1abc", routeFor("/rivals?rival=cm1abc"))
        assertEquals("rivals?rival=", routeFor("/rivals"))
    }
}
