package app.clipforge.android

import app.clipforge.android.data.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.time.Instant

/**
 * The app's own calls against a ClipForge that is running with at least one project with a video in it:
 * `-Pscreens -Pserver=http://127.0.0.1:3000`. It makes a project, a clip and a review of its own, and removes them.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class ServerTest {
    private val api = Api(System.getProperty("server")!!.let { "$it/" }.toHttpUrl())

    @Test fun `every list opens`() = runBlocking<Unit> {
        api.dashboard(); api.projects(); api.defaults(); api.brandKits(); api.learningPresets(); api.media(); api.alerts(); api.posts(); api.review()
        assertTrue(api.captionPresets().isNotEmpty())
        listOf("score", "recent", "duration").forEach { api.clips(false, it, 1) }
        api.clips(true, "recent", 1)
    }

    @Test fun `a clip from making to deleting, and the notice of its review`() = runBlocking<Unit> {
        val source = api.projects().items.first { (it.video?.durationSec ?: 0.0) > 6 }
        val start = Instant.now().minusSeconds(1).toString()
        var clip = api.createClip(source.id, 1.0, 4.0, "Clipe do teste")
        try {
            clip = api.editClip(clip.id, buildJsonObject { put("start", 1.5); put("end", 5.0) })
            assertEquals(3.5, clip.end - clip.start, 0.01)
            clip = api.editClip(clip.id, buildJsonObject { put("title", "Outro"); putJsonArray("hashtags") { add("gol") } })
            assertEquals("Outro" to listOf("gol"), clip.title to clip.hashtags)
            assertEquals("1:1", api.editClip(clip.id, buildJsonObject { put("aspectRatio", "1:1") }).aspectRatio)
            assertTrue(api.setFavorite(clip.id, true).favorite)
            assertTrue(api.clips(true, "recent", 1).items.any { it.id == clip.id })
            api.deleteClip(api.duplicateClip(clip.id).id)
            api.render(clip.id); api.cancelRender(clip.id)
            val item = api.submitForReview(clip.id)
            val heard = api.news(start, emptyList(), 0)
            val mine = heard.items.single { it.data?.clipId == clip.id && it.kind == "review" }
            assertTrue(api.news(start, listOf(mine.id), 0).items.none { it.id == mine.id })
            val noted = api.addNote(item.id, "Legenda maior", null)
            assertEquals("fix_requested", api.requestFix(item.id).status)
            api.setReviewStatus(item.id, "pending")
            assertTrue(api.deleteNote(item.id, noted.notes.last().id).openNotes.isEmpty())
            assertTrue(Notes.plan(listOf(mine), NotePrefs(on = true), NoteState(), emptySet(), Instant.now(), java.time.ZoneOffset.UTC).first.single().title.contains("revis"))
        } finally { api.deleteClip(clip.id) }
    }

    @Test fun `a project made, renamed and deleted`() = runBlocking<Unit> {
        val id = api.createProject(buildJsonObject { put("name", "Do teste"); putJsonObject("options") { put("clipCount", "auto"); put("durationPreset", "30-60"); put("aspectRatio", "9:16"); put("language", "auto") } })
        api.renameProject(id, "Renomeado")
        assertEquals("Renomeado", api.project(id).project.name)
        api.deleteProject(id)
        assertThrows(ApiError::class.java) { runBlocking { api.project(id) } }
    }
}
