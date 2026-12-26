/** The metrics panel's answer (src/lib/metrics.ts on the server). */
package app.clipforge.android.data

import kotlinx.serialization.Serializable

@Serializable data class MxVideo(
    val platform: String = "", val title: String? = null, val url: String? = null, val views: Double = 0.0,
    val postedAt: String? = null, val campaign: String? = null, val clipId: String? = null, val source: String = "",
)
@Serializable data class MxChannel(val platform: String, val views: Double = 0.0, val share: Double = 0.0, val posts: Int = 0)
@Serializable data class MxDay(val date: String, val views: Double = 0.0, val byPlatform: Map<String, Double> = emptyMap())
@Serializable data class MxSources(val viewx: String? = null, val clipforge: Int = 0)
@Serializable data class Metrics(
    val days: Int = 30, val from: String? = null, val to: String = "", val total: Double = 0.0, val previous: Double? = null,
    val perDay: Double = 0.0, val posts: Int = 0, val viewsPerPost: Double = 0.0, val byChannel: List<MxChannel> = emptyList(),
    val daily: List<MxDay> = emptyList(), val top: List<MxVideo> = emptyList(), val sources: MxSources = MxSources(),
)
@Serializable data class MetricsAnswer(val metrics: Metrics? = null, val stamp: String = "", val youtubeAt: String? = null)
