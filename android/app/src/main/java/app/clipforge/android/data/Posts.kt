/** How a post is described. Kept apart from the UI because honesty about "published" matters and is tested. */
package app.clipforge.android.data

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

enum class PostKind { Scheduled, Working, Live, Draft, Failed, Cancelled }

/**
 * A TikTok post ClipForge calls "published" without a link was only handed to TikTok: it waits as a draft in
 * the TikTok inbox (or is private) and nobody can see it yet.
 */
val Post.kind
    get() = when (status) {
        "scheduled" -> PostKind.Scheduled
        "posting", "processing" -> PostKind.Working
        "published" -> if (platform == "tiktok" && url == null) PostKind.Draft else PostKind.Live
        "failed" -> PostKind.Failed
        else -> PostKind.Cancelled
    }

val Post.label
    get() = when (kind) {
        PostKind.Scheduled -> "Scheduled"
        PostKind.Working -> if (status == "posting") "Uploading" else "Processing"
        PostKind.Live -> "Published"
        PostKind.Draft -> "Draft in TikTok"
        PostKind.Failed -> "Failed"
        PostKind.Cancelled -> "Cancelled"
    }

/** What the label alone would leave unsaid. */
val Post.explanation: String?
    get() = when (kind) {
        PostKind.Draft -> "Not public yet. TikTok has the video but gave no public link: open your TikTok inbox and publish the draft from there."
        PostKind.Live -> when {
            url == null -> "${platformName(platform)} accepted the video but returned no link."
            platform == "youtube" && privacy == "private" -> "Uploaded as private: only you can see it."
            platform == "youtube" && privacy == "unlisted" -> "Uploaded as unlisted: only people with the link can see it."
            platform == "youtube" -> "YouTube may keep API uploads private until Google audits the app. Check it in YouTube Studio."
            else -> null
        }
        PostKind.Failed -> error ?: "${platformName(platform)} gave no reason."
        else -> null
    }

/** On its way or out: the server refuses a second post of the same video on that platform. */
val Post.isLive get() = status in setOf("scheduled", "posting", "processing", "published")

val Post.displayTitle get() = title.ifBlank { clipTitle ?: caption.lineSequence().firstOrNull().orEmpty() }.ifBlank { "Untitled clip" }

val Post.instant: Instant? get() = (publishedAt ?: scheduledAt).toInstant()

fun String?.toInstant(): Instant? = this?.let { runCatching { Instant.parse(it) }.getOrNull() }

fun List<Post>.byDay(zone: ZoneId): Map<LocalDate, List<Post>> =
    filter { it.kind != PostKind.Cancelled }
        .mapNotNull { post -> post.instant?.let { it.atZone(zone).toLocalDate() to post } }
        .groupBy({ it.first }, { it.second })
        .mapValues { (_, posts) -> posts.sortedBy { it.instant } }
