/** What ClipForge's API answers, trimmed to what this app shows. Unknown fields are ignored. */
package app.clipforge.android.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

const val TIKTOK_PUBLIC = "PUBLIC_TO_EVERYONE"

@Serializable data class User(val id: String, val name: String = "")
@Serializable data class Me(val user: User? = null)

@Serializable data class Page<T>(val items: List<T> = emptyList(), val pagination: Pagination = Pagination())
@Serializable data class Pagination(val page: Int = 1, val total: Int = 0, val hasMore: Boolean = false)

@Serializable data class Stats(val projects: Int = 0, val processing: Int = 0, val clips: Int = 0, val rendered: Int = 0, val storageBytes: Long = 0)
@Serializable data class NameOnly(val name: String = "")
@Serializable data class ActiveJob(
    val id: String, val projectId: String, val status: String = "", val stage: String = "", val progress: Double = 0.0,
    val project: NameOnly = NameOnly(),
)
@Serializable data class Dashboard(val stats: Stats = Stats(), val activeJobs: List<ActiveJob> = emptyList())

@Serializable data class Video(
    val durationSec: Double = 0.0, val width: Int = 0, val height: Int = 0, val posterKey: String? = null, val source: String = "", val status: String = "", val sizeBytes: Long = 0, val originalName: String = "",
)
@Serializable data class JobBrief(val id: String, val status: String = "", val stage: String = "", val progress: Double = 0.0, val errorMessage: String? = null)
@Serializable data class Project(
    val id: String, val name: String = "", val status: String = "DRAFT", val errorMessage: String? = null, val createdAt: String = "",
    val clipCount: Int = 0, val video: Video? = null, val job: JobBrief? = null, val description: String? = null,
)
@Serializable data class ProjectDetail(
    val project: Project, val clips: List<Clip> = emptyList(), val transcript: JsonObject? = null, val stream: JsonObject? = null, val brief: JsonObject? = null, val kinds: List<JsonObject> = emptyList(),
)

@Serializable data class JobStep(val key: String, val label: String = "", val status: String = "PENDING", val progress: Double = 0.0, val errorMessage: String? = null)
@Serializable data class Job(
    val id: String, val status: String = "", val progress: Double = 0.0, val errorMessage: String? = null,
    val steps: List<JobStep> = emptyList(), val elapsedSec: Long = 0, val logs: List<JobLog> = emptyList(),
)
@Serializable data class JobLog(val id: String = "", val level: String = "", val message: String = "", val createdAt: String = "")
@Serializable data class JobAnswer(val job: Job? = null)

@Serializable data class Score(val total: Double = 0.0)
@Serializable data class Render(
    val id: String, val status: String = "", val progress: Double = 0.0, val outputKey: String? = null, val errorMessage: String? = null,
    /** A small copy made for watching on the phone, once the server has made it. */
    val lightKey: String? = null,
) {
    /** The rendered MP4, once there is one. */
    val file get() = outputKey.takeIf { status == "COMPLETED" }

    /** What to play: the light copy when there is one, which arrives several times faster. */
    val watch get() = file?.let { lightKey ?: it }
}
@Serializable data class Clip(
    val id: String, val projectId: String, val projectName: String = "", val status: String = "DRAFT",
    val start: Double = 0.0, val end: Double = 0.0, val durationSec: Double = 0.0,
    val title: String = "", val description: String = "", val hook: String = "", val reason: String = "",
    val hashtags: List<String> = emptyList(), val thumbnailKey: String? = null, val favorite: Boolean = false,
    val errorMessage: String? = null, val createdAt: String = "", val score: Score? = null, val render: Render? = null,
    val aspectRatio: String = "9:16", val thumbnailTime: Double? = null, val momentKind: String? = null, val index: Int = 0,
) {
    /** Changed after its last render: the finished file shows the clip as it was. */
    val stale get() = render?.file != null && status == "READY"
}
@Serializable data class ClipAnswer(val clip: Clip)

// --- Review and posting -----------------------------------------------------

val PLATFORMS = listOf("youtube", "tiktok", "instagram", "facebook")
/** Reels-only networks: no title, no privacy choice (always public). */
fun hasTitle(platform: String) = platform == "youtube" || platform == "tiktok"
fun platformName(id: String) = when (id.lowercase()) {
    "youtube" -> "YouTube"; "tiktok" -> "TikTok"; "instagram" -> "Instagram"; "kwai" -> "Kwai"; "facebook" -> "Facebook"
    "xcom", "x", "twitter" -> "X"; "other", "" -> "Outro"; else -> id.replaceFirstChar { it.uppercase() }
}

@Serializable data class PlatformText(
    val title: String = "", val caption: String = "", val hashtags: List<String> = emptyList(),
    val privacy: String? = null, val categoryId: String? = null,
)
@Serializable data class ReviewClip(
    val id: String, val title: String = "", val description: String = "", val hashtags: List<String> = emptyList(),
    val durationSec: Double = 0.0, val projectId: String = "", val projectName: String = "", val thumbnailKey: String? = null, val score: Double? = null,
    val campaign: JsonObject? = null, val momentKind: String? = null, val momentLabel: String? = null,
)
@Serializable data class ReviewNote(
    val id: String, val atSec: Double? = null, val text: String = "", val status: String = "open", val resolution: String? = null,
)
@Serializable data class ReviewItem(
    val id: String, val status: String = "pending", val message: String? = null, val texts: Map<String, PlatformText> = emptyMap(),
    val clip: ReviewClip, val render: Render? = null, val notes: List<ReviewNote> = emptyList(),
    val posts: Map<String, Post?> = emptyMap(), val updatedAt: String = "",
) {
    val openNotes get() = notes.filter { it.status == "open" }
    /** The seconds the open notes point at. */
    val marks get() = openNotes.mapNotNull { it.atSec }

    /** The text a post on [platform] would go out with (the server falls back the same way). */
    /** The words for one network. TikTok goes to everyone unless the owner chose otherwise: the app never asks. */
    fun textFor(platform: String) = (texts[platform]
        ?: PlatformText(clip.title, clip.description, clip.hashtags, null)
        ).let { if (it.privacy != null) it else it.copy(privacy = when (platform) { "youtube" -> "public"; "tiktok" -> TIKTOK_PUBLIC; else -> null }) }
}
@Serializable data class ReviewList(val items: List<ReviewItem> = emptyList())
@Serializable data class ReviewAnswer(val item: ReviewItem)

@Serializable data class Post(
    val id: String, val clipId: String? = null, val clipTitle: String? = null, val projectId: String? = null, val platform: String = "",
    val accountName: String? = null, val title: String = "", val caption: String = "", val hashtags: List<String> = emptyList(),
    val privacy: String? = null, val status: String = "", val scheduledAt: String? = null, val publishedAt: String? = null,
    val url: String? = null, val error: String? = null,
)
@Serializable data class PostList(val posts: List<Post> = emptyList())
@Serializable data class PostAnswer(val post: Post)

@Serializable data class Account(val id: String, val platform: String, val name: String = "", val handle: String? = null, val lastError: String? = null) {
    val label get() = handle?.let { "@$it" } ?: name
}
@Serializable data class Social(val accounts: List<Account> = emptyList())
@Serializable data class Creator(@kotlinx.serialization.SerialName("privacy_level_options") val privacyOptions: List<String> = emptyList())
@Serializable data class CreatorAnswer(val creator: Creator)

// --- What the app sends -----------------------------------------------------

@Serializable data class TextsBody(val texts: Map<String, PlatformText>)
@Serializable data class StatusBody(val status: String)
@Serializable data class NoteBody(val text: String, val atSec: Double? = null)
/** A ready-made fix note: the balloon's title and the note it sends. */
@Serializable data class QuickNote(val id: String = "", val title: String, val text: String)
@Serializable data class QuickNotesBody(val notes: List<QuickNote>)
@Serializable data class ReviewPostBody(val platforms: List<String>, val scheduleAt: String? = null)
@Serializable data class PostTarget(
    val accountId: String, val title: String, val caption: String, val hashtags: List<String>, val privacy: String? = null,
    val options: Map<String, String>? = null,
)
@Serializable data class PostsBody(val clipId: String, val targets: List<PostTarget>, val scheduleAt: String? = null)
@Serializable data class ActionBody(val action: String)
@Serializable data class FavoriteBody(val favorite: Boolean)
