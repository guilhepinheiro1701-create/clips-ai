/** Concorrentes as the server tells them (src/lib/rivals/types.ts). Null is not known, never zero. */
package app.clipforge.android.data

import kotlinx.serialization.Serializable

@Serializable data class RvVideo(
    val videoId: String = "", val url: String = "", val title: String = "", val thumbnailUrl: String? = null, val publishedAt: String? = null, val durationSec: Double? = null,
    val views: Double? = null, val rivalId: String = "", val rival: String = "", val platform: String = "",
    val outlier: Double? = null, val viewsPerHour: Double? = null, val engagementPct: Double? = null,
)
@Serializable data class RvCard(
    val id: String, val platform: String = "", val handle: String = "", val name: String = "", val url: String = "", val avatarUrl: String? = null,
    val followers: Double? = null, val totalViews: Double? = null, val followersGained: Double? = null, val viewsGained: Double? = null, val alerts: Boolean = true,
    val readAt: String? = null, val error: String? = null, val posts: Int = 0, val postsPerWeek: Double? = null, val usualViews: Double? = null,
)
@Serializable data class RvInsight(val label: String, val videos: Int = 0, val againstUsual: Double = 0.0, val weak: Boolean = false)
@Serializable data class RvInsights(
    val videos: Int = 0, val hours: List<RvInsight> = emptyList(), val weekdays: List<RvInsight> = emptyList(), val durations: List<RvInsight> = emptyList(),
    val titleLengths: List<RvInsight> = emptyList(), val hashtags: List<RvInsight> = emptyList(), val words: List<RvInsight> = emptyList(),
)
@Serializable data class RvMine(val platform: String, val posts: Int = 0, val postsPerWeek: Double = 0.0, val usualViews: Double? = null)
@Serializable data class RvNetwork(val platform: String, val ready: Boolean = false, val why: String? = null)
@Serializable data class RvReport(
    val days: Int = 30, val rivals: List<RvCard> = emptyList(), val videos: List<RvVideo> = emptyList(), val insights: RvInsights = RvInsights(), val gaps: List<RvInsight> = emptyList(),
    val mine: List<RvMine> = emptyList(), val networks: List<RvNetwork> = emptyList(), val lastReadAt: String? = null,
)
@Serializable data class RvDay(val day: String, val followers: Double? = null, val views: Double? = null)
@Serializable data class RvDetail(val days: Int = 30, val rival: RvCard, val history: List<RvDay> = emptyList(), val videos: List<RvVideo> = emptyList(), val insights: RvInsights = RvInsights())
@Serializable data class RvAnswer(val rival: RvCard)

@Serializable data class RvCheck(val ok: Boolean = false, val text: String = "")
@Serializable data class RvTitle(val title: String, val score: Int = 0, val checks: List<RvCheck> = emptyList())
@Serializable data class RvTitles(val titles: List<RvTitle> = emptyList())
@Serializable data class RvFound(
    val url: String = "", val title: String = "", val thumbnailUrl: String? = null, val channel: String = "", val publishedAt: String? = null, val viewsPerDay: Double = 0.0,
)
@Serializable data class RvChannel(val channelId: String, val name: String = "", val subscribers: Double? = null, val videos: Int = 0, val followed: Boolean = false)
@Serializable data class RvResearch(
    val query: String = "", val demand: Int = 0, val competition: Int = 0, val opportunity: Int = 0, val smallChannels: Int = 0, val suggestions: List<String> = emptyList(),
    val words: List<RvInsight> = emptyList(), val videos: List<RvFound> = emptyList(), val channels: List<RvChannel> = emptyList(),
)

/** Views won between one reading and the next. */
fun RvDetail.daily(): List<Pair<String, Double>> = history.zipWithNext().mapNotNull { (a, b) -> if (a.views != null && b.views != null) b.day to (b.views - a.views).coerceAtLeast(0.0) else null }

enum class RvSort(val label: String, val of: (RvVideo) -> Double?) {
    Outlier("Acima do normal", { it.outlier }), Rising("Subindo agora", { it.viewsPerHour }), Views("Mais vistos", { it.views }),
    Newest("Novos", { v -> v.publishedAt?.let { runCatching { java.time.Instant.parse(it).toEpochMilli().toDouble() }.getOrNull() } });

    fun pick(videos: List<RvVideo>, platform: String?) = videos.filter { (platform == null || it.platform == platform) && of(it) != null }.sortedByDescending { of(it) }
}
