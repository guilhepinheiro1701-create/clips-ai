/**
 * What the phone says about the server's news, decided without Android so it can be tested: which news the owner
 * wants, what goes together in one notification, and when it stays silent.
 */
package app.clipforge.android.data

import kotlinx.serialization.Serializable
import java.time.Duration
import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId

@Serializable data class NewsData(
    val clipId: String? = null, val postId: String? = null, val platform: String? = null, val clipTitle: String? = null,
    val thumbnailKey: String? = null, val url: String? = null, val waiting: List<String> = emptyList(),
)
@Serializable data class News(
    val id: String, val kind: String? = null, val title: String = "", val body: String = "", val href: String? = null, val level: String = "INFO",
    val createdAt: String = "", val data: NewsData? = null,
) {
    val at: Instant get() = runCatching { Instant.parse(createdAt) }.getOrDefault(Instant.EPOCH)
    val about get() = data?.clipTitle?.takeIf { it.isNotBlank() } ?: body
}
@Serializable data class NewsAnswer(val items: List<News> = emptyList(), val now: String = "")

/** The kinds of news, each with its own switch and its own Android channel (sound, vibration). */
enum class Kind(val server: Set<String>, val label: String, val hint: String, val on: Boolean = true) {
    Published(setOf("published"), "Post no ar", "Um vídeo saiu numa rede"),
    Draft(setOf("draft"), "Falta publicar no TikTok", "Chegou na caixa de entrada e espera você publicar"),
    Failed(setOf("failed"), "Post que falhou", "Uma rede recusou o vídeo"),
    Review(setOf("review"), "Clipe para revisar", "O Claude terminou um clipe ou uma correção"),
    Claude(setOf("claude"), "Resposta do Claude", "Terminou um pedido que você mandou pelo Lumi"),
    Project(setOf("project", "project_failed"), "Projeto pronto", "A análise de um vídeo terminou ou falhou"),
    Render(setOf("render", "render_failed"), "Render pronto", "Um clipe terminou de renderizar ou falhou", on = false),
    Goal(setOf("goal"), "Metas batidas", "Views, seguidos dias postando e total de posts"),
    Rival(setOf("rival"), "Concorrente emplacou", "Um vídeo de quem você segue passou de 3x o normal"),
    Daily(setOf("daily"), "Resumo do dia", "Às 21h30: posts, views e o que sai amanhã");

    val isPost get() = this == Published || this == Draft || this == Failed

    companion object {
        /** News from an older server has no kind. */
        fun of(n: News) = entries.find { n.kind in it.server } ?: if (n.level == "ERROR") Failed else null
    }
}

@Serializable enum class Grouping { Clip, Network, All }

@Serializable data class NotePrefs(
    val on: Boolean = false,
    val kinds: Map<String, Boolean> = emptyMap(),
    /** Networks whose posts are left out. */
    val muted: Set<String> = emptySet(),
    val grouping: Grouping = Grouping.Clip,
    /** With [Grouping.Clip]: hold the message until every network has answered (30 minutes at most). */
    val waitAll: Boolean = true,
    val groupReviews: Boolean = true,
    val alertOnce: Boolean = true,
    val quiet: Boolean = false, val quietFrom: Int = 22 * 60, val quietTo: Int = 8 * 60,
    val failuresBreakQuiet: Boolean = true,
    val hideInQuiet: Boolean = false,
    val picture: Boolean = true,
    val links: Boolean = true,
    /** On the lock screen, show only that there is news. */
    val privateOnLock: Boolean = false,
    val whileOpen: Boolean = false,
) {
    fun wants(k: Kind) = kinds[k.name] ?: k.on
    fun with(k: Kind, value: Boolean) = copy(kinds = kinds + (k.name to value))

    fun isQuiet(at: LocalTime): Boolean {
        if (!quiet || quietFrom == quietTo) return false
        val m = at.hour * 60 + at.minute
        return if (quietFrom < quietTo) m in quietFrom until quietTo else m >= quietFrom || m < quietTo
    }
}

/** What is remembered between checks: how far the news was read, what each notification holds, and what waits. */
@Serializable data class NoteState(
    val cursor: String? = null, val seen: List<String> = emptyList(), val shown: Map<String, List<News>> = emptyMap(), val held: List<News> = emptyList(),
    val signInTold: Boolean = false,
)

/** One notification. The same [tag] replaces the one before it. */
data class Note(
    val tag: String, val kind: Kind, val title: String, val text: String, val lines: List<String>, val route: String, val silent: Boolean,
    val picture: String?, val links: List<Pair<String, String>>, val at: Instant,
)

object Notes {
    private val HOLD: Duration = Duration.ofMinutes(30)
    private val MERGE: Duration = Duration.ofHours(24)

    /**
     * [fresh] news in, notifications out. [alive] are the tags still on the screen: once the owner swipes a
     * summary away, the next one starts from nothing.
     */
    fun plan(fresh: List<News>, prefs: NotePrefs, state: NoteState, alive: Set<String>, now: Instant, zone: ZoneId): Pair<List<Note>, NoteState> {
        val wanted = (state.held + fresh.filter { n ->
            val kind = Kind.of(n) ?: return@filter false
            prefs.on && prefs.wants(kind) && !(kind.isPost && n.data?.platform in prefs.muted)
        }).distinctBy { it.id }

        // A clip whose networks are still answering waits, unless something went wrong or it has waited enough.
        val (hold, go) = if (prefs.grouping == Grouping.Clip && prefs.waitAll) {
            val byClip = wanted.filter { Kind.of(it)!!.isPost && it.data?.clipId != null }.groupBy { it.data!!.clipId }
            val waiting = byClip.filterValues { list ->
                val last = list.maxBy { it.at }
                val answered = list.mapNotNull { it.data?.platform }.toSet()
                (last.data!!.waiting - answered - prefs.muted).isNotEmpty() && list.minOf { it.at } > now - HOLD
            }.keys
            wanted.partition { Kind.of(it)!!.isPost && it.data?.clipId in waiting && it.data?.clipId != null }
        } else emptyList<News>() to wanted

        val quiet = prefs.isQuiet(now.atZone(zone).toLocalTime())
        val shown = state.shown.filter { (tag, list) -> if (tag.startsWith("clip:")) list.maxOf { it.at } > now - MERGE else tag in alive }.toMutableMap()
        val notes = go.groupBy { tagOf(it, prefs) }.mapNotNull { (tag, added) ->
            val all = (shown[tag].orEmpty() + added).distinctBy { it.id }.sortedBy { it.at }.takeLast(40)
            shown[tag] = all
            val urgent = prefs.failuresBreakQuiet && added.any { Kind.of(it) == Kind.Failed }
            val silent = quiet && !urgent
            if (silent && prefs.hideInQuiet) null else note(tag, all, prefs, silent)
        }
        return notes to state.copy(shown = shown, held = hold)
    }

    private fun tagOf(n: News, prefs: NotePrefs): String {
        val kind = Kind.of(n)!!
        return when {
            kind.isPost && prefs.grouping == Grouping.All -> "posts"
            kind.isPost && prefs.grouping == Grouping.Clip && n.data?.clipId != null -> "clip:${n.data.clipId}"
            kind == Kind.Review && prefs.groupReviews -> "reviews"
            else -> "one:${n.id}"
        }
    }

    private fun note(tag: String, all: List<News>, prefs: NotePrefs, silent: Boolean): Note {
        val last = all.last()
        val kind = Kind.of(last)!!
        val picture = last.data?.thumbnailKey?.takeIf { prefs.picture }
        fun make(kind: Kind, title: String, text: String, route: String, lines: List<String> = emptyList(), links: List<Pair<String, String>> = emptyList()) =
            Note(tag, kind, title, text, lines, route, silent, picture, if (prefs.links) links.take(3) else emptyList(), last.at)

        if (kind.isPost) {
            // The latest word from each network about each clip: a retry that worked replaces its failure.
            val latest = all.groupBy { (it.data?.clipId ?: it.id) to it.data?.platform }.values.map { it.last() }
            val parts = listOf(Kind.Published to "Postado", Kind.Draft to "Falta publicar", Kind.Failed to "Falhou")
                .mapNotNull { (k, word) -> latest.filter { Kind.of(it) == k }.takeIf { it.isNotEmpty() }?.let { Triple(k, word, it) } }
            val worst = if (parts.any { it.first == Kind.Failed }) Kind.Failed else parts.first().first
            if (tag == "posts") {
                val clips = latest.groupBy { it.data?.clipId ?: it.id }.values
                val head = parts.joinToString(" · ") { (k, _, list) ->
                    when (k) { Kind.Published -> "${list.size} no ar"; Kind.Draft -> "${list.size} para publicar"; else -> plural(list.size, "falha") }
                }
                return make(worst, "Postagens: $head", last.about, "calendar", clips.reversed().map { c -> "${c.last().about}: ${c.joinToString(", ") { mark(it) }}" })
            }
            val title = parts.joinToString(" · ") { (_, word, list) -> "$word no ${join(list.map { platformName(it.data?.platform.orEmpty()) })}" }
            val why = latest.filter { Kind.of(it) == Kind.Failed }.map { "${platformName(it.data?.platform.orEmpty())}: ${it.body.substringAfter('\n', it.body)}" }
            val draft = if (parts.any { it.first == Kind.Draft }) listOf("Publique pela caixa de entrada do TikTok.") else emptyList()
            return make(
                worst, title, last.about, last.data?.clipId?.let { "clip/$it" } ?: "calendar", if (why.isEmpty() && draft.isEmpty()) emptyList() else listOf(last.about) + why + draft,
                latest.mapNotNull { n -> n.data?.url?.takeIf { it.startsWith("https://") }?.let { platformName(n.data.platform.orEmpty()) to it } },
            )
        }
        return when (kind) {
            Kind.Review -> all.distinctBy { it.data?.clipId ?: it.id }.let { clips ->
                if (clips.size == 1) make(kind, last.title, last.about, "review") else make(kind, "${clips.size} clipes para revisar", last.about, "review", clips.reversed().map { it.about })
            }
            Kind.Claude -> make(kind, last.title, last.body, route(last))
            Kind.Project -> make(kind, if (last.kind == "project_failed") "A análise falhou" else "Projeto pronto", if (last.kind == "project_failed") last.body else last.about, route(last))
            Kind.Render -> make(kind, if (last.kind == "render_failed") "O render falhou" else "Render pronto", if (last.kind == "render_failed") last.body else last.about, last.data?.clipId?.let { "clip/$it" } ?: route(last))
            else -> make(kind, last.title, last.body, "metrics", links = listOfNotNull(last.data?.url?.takeIf { it.startsWith("https://") }?.let { "Abrir vídeo" to it }))
        }
    }

    private fun route(n: News) = n.href?.let(::routeFor) ?: "home"
    private fun mark(n: News) = platformName(n.data?.platform.orEmpty()) + when (Kind.of(n)) { Kind.Failed -> " (falhou)"; Kind.Draft -> " (falta publicar)"; else -> "" }
    private fun plural(n: Int, one: String) = "$n $one${if (n == 1) "" else "s"}"
    fun join(words: List<String>) = words.distinct().let { if (it.size < 2) it.joinToString() else it.dropLast(1).joinToString(", ") + " e " + it.last() }
}
