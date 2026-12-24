/**
 * What the widgets, the live notification and the rest mode show: one small picture of the whole house, fetched
 * together and kept on disk, so each of them draws at once and all of them agree.
 */
package app.clipforge.android.live

import android.content.Context
import app.clipforge.android.data.*
import app.clipforge.android.ui.needsOwner
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.Serializable
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

private val Pt = Locale.forLanguageTag("pt-BR")

/** One video on its way out, on every network it goes to at about the same time. */
data class Outing(val at: Instant, val title: String, val platforms: List<String>, val clipId: String?, val posts: List<Post>)

/** One thing worth saying about the numbers, in Lumi's voice. Only what the numbers say. */
data class Insight(val title: String, val text: String, val route: String, val good: Boolean? = null)

@Serializable data class Pulse(
    val at: Long = 0, val posts: List<Post> = emptyList(), val waiting: List<ReviewItem> = emptyList(), val fixing: Int = 0, val approved: Int = 0,
    val jobs: List<ActiveJob> = emptyList(), val recent: List<Clip> = emptyList(), val month: Metrics? = null, val viewx: VxReport? = null,
) {
    val empty get() = at == 0L

    // --- Posts -------------------------------------------------------------------

    fun outings(now: Instant = Instant.now()): List<Outing> = posts.filter { it.kind == PostKind.Scheduled && (it.instant ?: Instant.MIN) > now.minusSeconds(120) }
        .sortedBy { it.instant }.fold(emptyList()) { all, p ->
            val same = all.lastOrNull { o -> o.clipId != null && o.clipId == p.clipId && Duration.between(o.at, p.instant).toMinutes() <= 15 }
            if (same != null) all.map { if (it === same) it.copy(platforms = (it.platforms + p.platform).distinct(), posts = it.posts + p) else it }
            else all + Outing(p.instant!!, p.displayTitle, listOf(p.platform), p.clipId, listOf(p))
        }

    fun next(now: Instant = Instant.now()) = outings(now).firstOrNull()
    fun on(day: LocalDate, zone: ZoneId = ZoneId.systemDefault()) = posts.filter { it.isLive && it.instant?.atZone(zone)?.toLocalDate() == day }.sortedBy { it.instant }
    val out get() = posts.filter { it.kind == PostKind.Live }.sortedByDescending { it.instant }
    private fun lately(kind: PostKind) = posts.count { it.kind == kind && (it.instant ?: Instant.MIN) > Instant.now().minus(Duration.ofDays(7)) }
    val drafts get() = lately(PostKind.Draft)
    val failed get() = lately(PostKind.Failed)

    /** The cover of a clip, wherever it was seen. */
    fun cover(clipId: String?): String? = clipId?.let { id -> waiting.find { it.clip.id == id }?.clip?.thumbnailKey ?: recent.find { it.id == id }?.thumbnailKey }

    // --- Views -------------------------------------------------------------------

    /** The networks report a day or two late: a last day still at zero has not been counted, so it is left out. */
    val days by lazy { month?.daily.orEmpty().let { all -> all.dropLast(all.takeLast(3).reversed().takeWhile { it.views <= 0 }.size.takeIf { it < 3 } ?: 0) } }
    val today get() = days.lastOrNull()
    fun sum(last: Int, before: Int = 0) = days.dropLast(before).takeLast(last).sumOf { it.views }
    /** This week against the one before, as a share: 0.2 is 20% more. Null without two weeks to compare. */
    val weekly: Double? get() = if (days.size < 14) null else sum(7, 7).let { if (it <= 0) null else sum(7) / it - 1 }
    val monthly: Double? get() = month?.let { m -> m.previous?.takeIf { it > 0 }?.let { m.total / it - 1 } }
    val top get() = month?.top.orEmpty()

    // --- Viewx -------------------------------------------------------------------

    val outlook get() = viewx?.forecast?.campaigns.orEmpty().filter { it.position != null }.minByOrNull { it.position!! }
    fun campaign(id: String?) = viewx?.data?.campaigns?.find { it.id == id }
    val goals get() = viewx?.insights?.progress.orEmpty()
    val advice get() = viewx?.insights?.advice.orEmpty().filter { it.verdict == "join" || !it.joined && it.expected > 0 }.maxByOrNull { it.expected }
    val balance get() = viewx?.data?.account?.balance

    // --- Words -------------------------------------------------------------------

    fun insights(now: Instant = Instant.now(), zone: ZoneId = ZoneId.systemDefault()): List<Insight> = buildList {
        weekly?.let { w ->
            val p = (abs(w) * 100).roundToInt()
            if (p >= 3) add(Insight(if (w > 0) "Subindo" else "Desacelerou", if (w > 0) "A semana fez $p% mais views que a anterior: ${compact(sum(7))} contra ${compact(sum(7, 7))}." else "A semana fez $p% menos views que a anterior. Vale olhar o que mudou nos últimos vídeos.", "metrics", w > 0))
            else add(Insight("No mesmo ritmo", "${compact(sum(7))} views na semana, quase igual à anterior.", "metrics"))
        }
        month?.byChannel?.maxByOrNull { it.views }?.takeIf { month.byChannel.size > 1 && it.views > 0 }?.let {
            add(Insight("Onde está a força", "${platformName(it.platform)} trouxe ${(it.share * 100).roundToInt()}% das views do mês com ${it.posts} posts.", "metrics"))
            month.byChannel.filter { c -> c.posts >= 3 }.maxByOrNull { c -> c.views / c.posts }?.takeIf { c -> c.platform != it.platform }
                ?.let { c -> add(Insight("Rende mais por vídeo", "No ${platformName(c.platform)} cada post faz em média ${compact(c.views / c.posts)} views, mais que nas outras redes.", "metrics", true)) }
        }
        top.firstOrNull()?.takeIf { (month?.total ?: 0.0) > 0 }?.let {
            val part = (it.views / month!!.total * 100).roundToInt()
            add(Insight("O campeão do mês", "“${it.title ?: "Vídeo sem título"}” fez ${compact(it.views)} views no ${platformName(it.platform)}${if (part >= 5) ", $part% do total" else ""}.", "metrics", true))
        }
        if (days.size >= 14) days.groupBy { runCatching { LocalDate.parse(it.date).dayOfWeek }.getOrNull() }.filterKeys { it != null }.maxByOrNull { (_, d) -> d.map { it.views }.average() }?.let { (d, v) ->
            add(Insight("Melhor dia", "${d!!.getDisplayName(java.time.format.TextStyle.FULL, Pt).replaceFirstChar(Char::uppercase)} é o seu dia mais forte, com ${compact(v.map { it.views }.average())} views em média.", "calendar"))
        }
        outlook?.let { o ->
            val goal = o.nextGoal
            add(Insight("Viewx", "Você está em ${o.position}º em ${o.name.substringAfter(" - ", o.name)}." + if (goal != null && goal.perDay > 0) " Com ${compact(goal.perDay)} views por dia você chega em ${goal.position}º." else "", "ranking"))
        }
        advice?.takeIf { !it.joined }?.let { add(Insight("Campanha que vale entrar", "${it.shortName}: previsão de ${brl(it.expected)} no seu ritmo de hoje.", "ranking", true)) }
        val queue = outings(now)
        if (queue.isEmpty()) add(Insight("Agenda vazia", if (approved > 0) "Tem ${approved} ${if (approved == 1) "clipe aprovado" else "clipes aprovados"} esperando horário." else "Nenhum vídeo agendado. Que tal aprovar o próximo?", "calendar", false))
        else {
            val free = (1L..6L).map { now.atZone(zone).toLocalDate().plusDays(it) }.filter { d -> on(d, zone).isEmpty() }
            free.firstOrNull()?.let { add(Insight("Buraco na agenda", "${it.dayOfWeek.getDisplayName(java.time.format.TextStyle.FULL, Pt).replaceFirstChar(Char::uppercase)} ainda não tem nenhum post.", "calendar", false)) }
        }
        if (waiting.isNotEmpty()) add(Insight("Esperando você", if (waiting.size == 1) "Um clipe pronto para revisar: “${waiting[0].clip.title}”." else "${waiting.size} clipes prontos para revisar.", "review"))
        if (drafts > 0) add(Insight("Falta publicar", if (drafts == 1) "Um vídeo espera você na caixa do TikTok." else "$drafts vídeos esperam você na caixa do TikTok.", "calendar", false))
    }

    companion object {
        private const val KIND = "pulse"

        suspend fun last(c: Context): Pulse = Notifier.api(c)?.let { Store.read(c, it.base.toString(), KIND, serializer()) } ?: Pulse()

        /** Ask the server for everything. Parts that fail keep what was known; throws only when nothing answered. */
        suspend fun fetch(c: Context, api: Api): Pulse = coroutineScope {
            val old = last(c)
            suspend fun <T> part(block: suspend () -> T): Result<T> = try { Result.success(block()) } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (e: Exception) { Result.failure(e) }
            val posts = async { part { api.posts() } }
            val review = async { part { api.review() } }
            val dashboard = async { part { api.dashboard() } }
            val recent = async { part { api.recentClips() } }
            val month = async { part { api.metrics(30) } }
            val viewx = async { part { api.viewx(30, 0.0) } }
            val p = posts.await()
            val answers = listOf(p, review.await(), dashboard.await(), recent.await(), month.await())
            if (answers.all { it.isFailure }) throw answers.first().exceptionOrNull()!!
            val items = review.await().getOrNull()
            Pulse(
                at = System.currentTimeMillis(), posts = p.getOrDefault(old.posts),
                waiting = items?.filter { it.needsOwner }?.take(12) ?: old.waiting,
                fixing = items?.count { it.status == "fix_requested" } ?: old.fixing,
                approved = items?.count { it.status == "approved" && it.posts.values.none { post -> post?.isLive == true } } ?: old.approved,
                jobs = dashboard.await().map { it.activeJobs }.getOrDefault(old.jobs), recent = recent.await().getOrDefault(old.recent),
                month = month.await().getOrNull() ?: old.month, viewx = viewx.await().getOrNull()?.let(::light) ?: old.viewx,
            ).also { Store.write(c, api.base.toString(), KIND, serializer(), it) }
        }

        /** The boards are long: enough rows for the ranking around the owner. */
        internal fun light(r: VxReport) = r.copy(
            data = r.data?.let { d ->
                d.copy(boards = d.boards.filterKeys { id -> d.boards[id]?.me != null }.mapValues { (_, b) ->
                    val me = b.me!!.position
                    b.copy(rows = b.rows.filter { it.position <= 3 || abs(it.position - me) <= 3 })
                }, account = d.account?.copy(submissions = emptyList(), earnings = emptyList(), withdrawals = emptyList()))
            },
            insights = r.insights?.copy(clippers = emptyList(), gains = VxGains(), money = VxMoney()),
        )
    }
}

/** "1h 20min", "12 min", "2 dias". */
fun span(d: Duration): String = when {
    d.toMinutes() < 1 -> "agora"
    d.toMinutes() < 60 -> "${d.toMinutes()} min"
    d.toHours() < 24 -> "${d.toHours()}h" + if (d.toMinutesPart() > 0) " ${d.toMinutesPart()}min" else ""
    d.toDays() == 1L -> "1 dia"
    else -> "${d.toDays()} dias"
}
/** 1:02:33 or 02:33 */
fun ticking(d: Duration): String = d.coerceAtLeast(Duration.ZERO).let { if (it.toHours() > 0) "%d:%02d:%02d".format(it.toHours(), it.toMinutesPart(), it.toSecondsPart()) else "%02d:%02d".format(it.toMinutesPart(), it.toSecondsPart()) }
