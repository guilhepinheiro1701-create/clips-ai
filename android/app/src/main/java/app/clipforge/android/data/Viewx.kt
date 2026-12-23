/**
 * The Viewx championships as ClipForge reports them (GET /api/viewx): the latest scrape of the owner's Viewx account
 * and leaderboards, and the server's forecast for the window asked. Every number is computed on the server
 * (src/lib/viewx/forecast.ts), so the phone, the website and Claude's tools agree. Numbers are Doubles because
 * JSON does not say which are whole.
 */
package app.clipforge.android.data

import kotlinx.serialization.Serializable
import java.text.NumberFormat
import java.util.Locale

@Serializable data class VxStatus(
    val connected: Boolean = false, val keepsLogin: Boolean = false, val lastSyncAt: String? = null, val lastScope: String? = null,
    val lastError: String? = null, val authExpired: Boolean = false, val intervalHours: Int = 3, val username: String? = null,
    val syncing: Boolean = false,
)

@Serializable data class VxPrize(val position: Int, val amount: Double)
@Serializable data class VxCpm(val payRate: Double = 0.0, val minViews: Double? = null, val maxViewsPerPost: Double? = null)
@Serializable data class VxBudget(val value: Double = 0.0, val spent: Double = 0.0, val remaining: Double = 0.0)
@Serializable data class VxCampaign(
    val id: String, val slug: String, val name: String = "", val image: String? = null, val status: String = "", val model: String = "",
    val endDate: String = "", val periodEnd: String? = null, val prizes: List<VxPrize> = emptyList(), val cpm: VxCpm? = null,
    val participantCount: Double? = null, val joined: Boolean = false, val hashtags: List<String> = emptyList(),
    val budget: VxBudget? = null, val platforms: List<String> = emptyList(),
) {
    /** The name without Viewx's "Campeonato de Cortes - " prefix. */
    val shortName get() = name.substringAfter(" - ", name)
}

@Serializable data class VxRow(
    val position: Int = 0, val userId: String? = null, val username: String = "", val totalViews: Double = 0.0,
    val viewsGained: Double? = null, val posts: Double? = null, val positionChange: Double? = null, val avatar: String? = null,
)
@Serializable data class VxBoard(val rows: List<VxRow> = emptyList(), val me: VxRow? = null)

@Serializable data class VxBalance(val available: Double = 0.0, val incoming: Double = 0.0, val paid: Double = 0.0, val minimumWithdrawal: Double? = null)
@Serializable data class VxEarning(val id: String, val amount: Double = 0.0, val status: String = "", val campaign: String? = null, val createdAt: String? = null)
@Serializable data class VxPost(val id: String, val campaignId: String? = null, val platform: String? = null, val url: String? = null, val status: String? = null, val views: Double = 0.0, val createdAt: String? = null)
@Serializable data class VxUser(val id: String, val username: String = "", val name: String? = null)
@Serializable data class VxAccount(val user: VxUser, val balance: VxBalance = VxBalance(), val earnings: List<VxEarning> = emptyList(), val withdrawals: List<VxEarning> = emptyList(), val submissions: List<VxPost> = emptyList())

@Serializable data class VxData(
    val takenAt: String = "", val campaigns: List<VxCampaign> = emptyList(), val boards: Map<String, VxBoard> = emptyMap(), val account: VxAccount? = null,
)

/** One clipper over every campaign, their curve against the owner's, money and the best split (src/lib/viewx/clippers.ts). */
@Serializable data class VxPlace(val campaignId: String, val position: Int = 0, val totalViews: Double = 0.0, val gained: Double = 0.0, val perDay: Double = 0.0, val prize: Double = 0.0)
@Serializable data class VxClipper(
    val userId: String? = null, val username: String = "", val avatar: String? = null, val mine: Boolean = false, val followed: Boolean = false,
    val totalViews: Double = 0.0, val gained: Double = 0.0, val perDay: Double = 0.0, val prizes: Double = 0.0, val places: List<VxPlace> = emptyList(),
)
@Serializable data class VxCurve(val at: String = "", val them: Double? = null, val me: Double? = null)
@Serializable data class VxShared(val campaignId: String, val gap: Double = 0.0, val daysToPass: Double? = null)
@Serializable data class VxCompare(val clipper: VxClipper, val me: VxClipper? = null, val curve: List<VxCurve> = emptyList(), val shared: List<VxShared> = emptyList())
@Serializable data class VxFollowBody(val username: String, val follow: Boolean)
@Serializable data class VxFollowed(val followed: List<String> = emptyList())
@Serializable data class VxMoneyBy(val name: String = "", val image: String? = null, val amount: Double = 0.0, val count: Int = 0)
@Serializable data class VxMonth(val month: String = "", val amount: Double = 0.0)
@Serializable data class VxMoney(val byCampaign: List<VxMoneyBy> = emptyList(), val byMonth: List<VxMonth> = emptyList(), val total: Double = 0.0)
@Serializable data class VxPart(
    val campaignId: String, val name: String = "", val joined: Boolean = false, val daysLeft: Int = 0, val viewsPerDay: Double = 0.0,
    val share: Double = 0.0, val position: Int? = null, val prize: Double = 0.0,
) {
    val shortName get() = name.substringAfter(" - ", name)
}
@Serializable data class VxSplit(val viewsPerDay: Double = 0.0, val earnings: Double = 0.0, val even: Double = 0.0, val parts: List<VxPart> = emptyList())

@Serializable data class Range(val low: Double = 0.0, val base: Double = 0.0, val high: Double = 0.0)
@Serializable data class VxDay(val date: String, val views: Double? = null, val low: Double? = null, val base: Double? = null, val high: Double? = null)
@Serializable data class VxEarned(val date: String, val earned: Double? = null, val low: Double? = null, val base: Double? = null, val high: Double? = null)
@Serializable data class VxProjection(val views: Double = 0.0, val position: Int? = null, val prize: Double = 0.0)
@Serializable data class VxGoal(val position: Int, val views: Double, val perDay: Double, val prize: Double)
@Serializable data class VxOutlook(
    val campaignId: String, val slug: String = "", val name: String = "", val model: String = "", val endDate: String = "",
    val daysLeft: Int = 0, val endsInWindow: Boolean = false, val views: Double = 0.0, val position: Int? = null,
    val pace: Double = 0.0, val paceSource: String = "none", val projected: Map<String, VxProjection> = emptyMap(),
    val nextGoal: VxGoal? = null, val prizeNow: Double = 0.0,
) {
    val low get() = projected["low"] ?: VxProjection()
    val base get() = projected["base"] ?: VxProjection()
    val high get() = projected["high"] ?: VxProjection()
}
@Serializable data class VxForecast(
    val horizonDays: Int = 30, val from: String = "", val to: String = "", val views: List<VxDay> = emptyList(), val viewsTotal: Range = Range(),
    val campaigns: List<VxOutlook> = emptyList(), val earnings: List<VxEarned> = emptyList(), val revenue: Range = Range(),
    val cost: Double = 0.0, val profit: Range = Range(), val recentPerDay: Double = 0.0, val notes: List<String> = emptyList(),
)

// --- The Viewx tab's tools (src/lib/viewx/insights.ts) ------------------------------

@Serializable data class VxStats(
    val viewsPerDay7: Double = 0.0, val viewsPerDay30: Double = 0.0, val postsPerDay30: Double = 0.0, val viewsPerPost30: Double = 0.0,
    val byPlatform30: Map<String, Double> = emptyMap(),
)
@Serializable data class VxGainRow(
    val position: Int = 0, val userId: String? = null, val username: String = "", val totalViews: Double = 0.0,
    val gained: Double = 0.0, val perDay: Double = 0.0, val mine: Boolean = false, val avatar: String? = null,
)
@Serializable data class VxCampaignGains(val campaignId: String, val since: String? = null, val days: Double = 0.0, val rows: List<VxGainRow> = emptyList(), val me: VxGainRow? = null)
@Serializable data class VxAccountGains(val views: Double = 0.0, val posts: Double = 0.0, val perDay: Double = 0.0, val byPlatform: Map<String, Double> = emptyMap())
@Serializable data class VxGains(val days: Int = 7, val account: VxAccountGains = VxAccountGains(), val campaigns: List<VxCampaignGains> = emptyList())
@Serializable data class VxRung(val position: Int, val prize: Double = 0.0, val views: Double = 0.0, val perDay: Double = 0.0)
@Serializable data class VxAdvice(
    val campaignId: String, val slug: String = "", val name: String = "", val model: String = "", val joined: Boolean = false,
    val daysLeft: Int = 0, val verdict: String = "skip", val expected: Double = 0.0, val perThousand: Double = 0.0, val pace: Double = 0.0,
    val position: Int? = null, val lastPaid: VxRung? = null, val participants: Double? = null, val reasons: List<String> = emptyList(),
    val score: Double = 0.0,
) {
    val shortName get() = name.substringAfter(" - ", name)
}
@Serializable data class VxGoals(val monthlyEarnings: Double? = null, val dailyViews: Double? = null, val positions: Map<String, Int> = emptyMap())
@Serializable data class VxGoalsAnswer(val goals: VxGoals)
@Serializable data class VxGoalProgress(
    val kind: String = "", val campaignId: String? = null, val label: String = "", val target: Double = 0.0, val current: Double = 0.0,
    val progress: Double = 0.0, val needPerDay: Double? = null, val onTrack: Boolean = false, val note: String = "",
)
@Serializable data class VxInsights(
    val stats: VxStats = VxStats(), val gains: VxGains = VxGains(), val advice: List<VxAdvice> = emptyList(),
    val goals: VxGoals = VxGoals(), val progress: List<VxGoalProgress> = emptyList(),
    val clippers: List<VxClipper> = emptyList(), val money: VxMoney = VxMoney(), val split: VxSplit = VxSplit(),
)
@Serializable data class VxRun(
    val campaignId: String, val name: String = "", val model: String = "", val daysLeft: Int = 0, val daysCounted: Double = 0.0,
    val viewsNow: Double = 0.0, val viewsAtEnd: Double = 0.0, val position: Int? = null, val prize: Double = 0.0,
    val paidInWindow: Boolean = true, val ladder: List<VxRung> = emptyList(),
) {
    val shortName get() = name.substringAfter(" - ", name)
}
@Serializable data class VxSimulation(
    val viewsPerDay: Double = 0.0, val days: Int = 0, val totalViews: Double = 0.0, val earnings: Double = 0.0, val later: Double = 0.0,
    val campaigns: List<VxRun> = emptyList(),
)
@Serializable data class VxSimAnswer(val simulation: VxSimulation, val split: VxSplit? = null)
@Serializable data class VxSimBody(val viewsPerDay: Double, val days: Int, val campaignIds: List<String>? = null)

@Serializable data class VxReport(
    val status: VxStatus = VxStatus(), val takenAt: String? = null, val data: VxData? = null, val forecast: VxForecast? = null,
    val insights: VxInsights? = null,
)

@Serializable data class VxSync(val scope: String = "", val campaigns: Int = 0, val boards: Int = 0, val authExpired: Boolean = false)
@Serializable data class VxSyncAnswer(val sync: VxSync)

/** Viewx signs in with a one-time code it e-mails; there is no password. */
@Serializable data class VxConnectBody(val email: String? = null, val code: String? = null, val cookie: String? = null)
@Serializable data class VxCodeBody(val email: String)
@Serializable data class VxCodeSent(val sent: Boolean = false)
@Serializable data class VxIntervalBody(val intervalHours: Int)

// --- Words for numbers --------------------------------------------------------

private val Brl: NumberFormat = NumberFormat.getCurrencyInstance(Locale.forLanguageTag("pt-BR")).apply { maximumFractionDigits = 0 }
private val Whole: NumberFormat = NumberFormat.getIntegerInstance(Locale.forLanguageTag("pt-BR"))

/** R$ 1.234 */
fun brl(value: Double): String = Brl.format(value).replace('\u00A0', ' ')

/** 1,2M · 34,5k · 980 */
fun compact(value: Double): String = when {
    value >= 1_000_000 -> String.format(Locale.forLanguageTag("pt-BR"), "%.1fM", value / 1_000_000)
    value >= 10_000 -> String.format(Locale.forLanguageTag("pt-BR"), "%.0fk", value / 1_000)
    value >= 1_000 -> String.format(Locale.forLanguageTag("pt-BR"), "%.1fk", value / 1_000)
    else -> Whole.format(value)
}

fun whole(value: Double): String = Whole.format(value)
