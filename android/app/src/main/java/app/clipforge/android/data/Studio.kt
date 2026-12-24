/** What the server answers about making and organising: creation choices, the media library, the notices. */
package app.clipforge.android.data

import kotlinx.serialization.Serializable

@Serializable data class NewProjectRef(val id: String)
@Serializable data class NewProjectAnswer(val project: NewProjectRef)
@Serializable data class ImportSource(val title: String? = null)
@Serializable data class ImportAnswer(val source: ImportSource? = null)

@Serializable data class Defaults(
    val defaultLanguage: String = "auto", val defaultAspect: String = "9:16", val defaultClipCount: String = "auto", val defaultDuration: String = "30-60",
    val autoApplyBrandKit: Boolean = true,
)
@Serializable data class DefaultsAnswer(val settings: Defaults = Defaults())
@Serializable data class CaptionPreset(val key: String, val name: String = "")
@Serializable data class CaptionPresets(val presets: List<CaptionPreset> = emptyList())
@Serializable data class BrandKit(val id: String, val name: String = "", val isDefault: Boolean = false)
@Serializable data class BrandKits(val brandKits: List<BrandKit> = emptyList())
@Serializable data class LearningPreset(val id: String, val name: String = "")
@Serializable data class LearningPresets(val profiles: List<LearningPreset> = emptyList())

@Serializable data class MediaItem(
    val id: String, val kind: String = "", val status: String = "", val name: String = "", val note: String? = null, val durationSec: Double? = null,
    val width: Int? = null, val height: Int? = null, val sizeBytes: Long = 0, val error: String? = null, val createdAt: String = "", val url: String? = null,
)
@Serializable data class MediaList(val media: List<MediaItem> = emptyList())
@Serializable data class FoundVideo(
    val url: String, val title: String = "", val channel: String? = null, val durationSec: Double? = null, val views: Double? = null, val thumbnail: String? = null,
)
@Serializable data class FoundVideos(val videos: List<FoundVideo> = emptyList())
@Serializable data class ProjectIdAnswer(val projectId: String)

@Serializable data class Alert(
    val id: String, val level: String = "INFO", val title: String = "", val body: String = "", val href: String? = null, val readAt: String? = null, val createdAt: String = "",
)
@Serializable data class Alerts(val items: List<Alert> = emptyList(), val unread: Int = 0)

/** Where in the app a page of the site is. Pages the app has no screen for open in the full tools. */
fun routeFor(href: String): String {
    val path = href.substringBefore('?').substringBefore('#').trimEnd('/')
    val part = path.removePrefix("/").split('/')
    val id = part.getOrNull(1)?.takeIf { it.isNotEmpty() }
    return when (part[0]) {
        "clips" -> id?.let { "clip/$it" }
        "projects" -> if (id == null) "projects" else if (id == "new") "new" else "project/$id"
        "review" -> "review"
        "post" -> "post"
        "plano" -> "plan"
        "calendar" -> "calendar"
        "analytics", "metrics" -> "metrics"
        "viewx" -> "ranking"
        "thumbnails" -> "covers"
        "templates" -> "styles"
        "brand-kit" -> "brand"
        "learning" -> "learning"
        "library" -> "library"
        "settings" -> href.substringAfter('#', "").let { if (it.isEmpty()) "settings" else if (it == "modes") "modes" else "settings/$it" }
        "lumi" -> "lumi?chat=" + (Regex("[?&]chat=([a-z0-9]+)").find(href)?.groupValues?.get(1) ?: "")
        "favorites" -> "clips?favorites=true"
        "dashboard", "" -> "home"
        else -> null
    } ?: studioRoute(href)
}

/** The site itself, inside the app, at [path]. */
fun studioRoute(path: String, title: String = "") = "studio?path=${java.net.URLEncoder.encode(path, "UTF-8")}&title=${java.net.URLEncoder.encode(title, "UTF-8").replace("+", "%20")}"

/** The first web address in a shared text ("Olha isso https://youtu.be/x"). */
fun firstLink(text: String): String? = Regex("https?://\\S+").find(text)?.value?.trimEnd('.', ',', ')', '"', '\'')

/** A finished live stream on Twitch or Kick, which ClipForge reads by its best moments. */
fun isStream(url: String) = Regex("(twitch\\.tv/(videos/|[^/]+/v(ideo)?/)|kick\\.com/[^/]+/videos/|kick\\.com/video/)", RegexOption.IGNORE_CASE).containsMatchIn(url)
