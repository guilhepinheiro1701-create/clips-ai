/** Each network's rules for a post's words, the same as the site's (src/features/review/compose.tsx, quick-text.ts). */
package app.clipforge.android.data

import kotlinx.serialization.json.JsonObject
import java.text.Normalizer

/** One network's words before they are saved. */
data class Draft(val title: String = "", val caption: String = "", val tags: List<String> = emptyList()) {
    val tagLine get() = tags.joinToString(" ") { "#$it" }
}

private val Tag = Regex("(?:^|[^\\p{L}\\p{N}_&])#([\\p{L}\\p{N}_]+)")
private val Mention = Regex("(?:^|[^\\p{L}\\p{N}_.])@([A-Za-z0-9._]+)")
private val HomeTag = mapOf("youtube" to "shorts", "tiktok" to "fyp", "instagram" to "reels", "facebook" to "reels")

/** Hashtags that only mean something on one network. */
private val OnlyOn = mapOf(
    "youtube" to Regex("^shorts", RegexOption.IGNORE_CASE), "tiktok" to Regex("^(fyp|foryou|foryoupage|fy|paravoce|pravoce|tiktok)", RegexOption.IGNORE_CASE),
    "instagram" to Regex("^(reels|instagram|insta)", RegexOption.IGNORE_CASE), "facebook" to Regex("^(facebook|fb)", RegexOption.IGNORE_CASE),
)

fun captionLimit(platform: String) = if (platform == "youtube") 5000 else 2200

/** The text the network will show, put together the way the server does it. */
fun finalText(platform: String, w: Draft): String =
    listOf((if (platform == "youtube") w.caption else w.caption.ifEmpty { w.title }).trim(), w.tagLine).filter { it.isNotEmpty() }.joinToString("\n\n")

/** What is wrong with the words, and whether it stops the post. */
data class Fault(val text: String, val stops: Boolean)

fun faults(platform: String, w: Draft): List<Fault> = buildList {
    fun stop(text: String) = add(Fault(text, true))
    fun warn(text: String) = add(Fault(text, false))
    val body = finalText(platform, w)
    val tags = Tag.findAll(body).map { it.groupValues[1].lowercase() }.toSet()
    val mentions = Mention.findAll(body).map { it.groupValues[1].lowercase() }.toSet()
    if (platform == "youtube") {
        if (w.title.isBlank()) stop("O YouTube precisa de um título.")
        if (w.title.length > 100) stop("Título com ${w.title.length} caracteres: o máximo é 100.")
        if ((w.title + body).any { it == '<' || it == '>' }) warn("O YouTube remove os sinais < e >.")
        if (body.length > 5000) stop("Descrição com ${body.length} caracteres: o máximo é 5.000.")
        if (tags.size > 15) stop("${tags.size} hashtags: com mais de 15 o YouTube ignora todas.")
        if ("shorts" !in tags) warn("Sem #shorts: comum nos Shorts, mas opcional.")
    } else {
        if (body.length > 2200) stop("Legenda com ${body.length} caracteres: o máximo é 2.200.")
        if (body.isBlank()) warn("Legenda vazia.")
    }
    if (platform == "instagram") {
        if (tags.size > 30) stop("${tags.size} hashtags: o Instagram aceita no máximo 30.")
        if (mentions.size > 20) stop("${mentions.size} marcações: o Instagram aceita no máximo 20.")
    }
    if (platform == "tiktok" && tags.size > 10) warn("${tags.size} hashtags: no TikTok, 3 a 5 costumam render mais.")
}

/** The words for another network: each @ becomes the same creator's there. The second is every @ with none known. */
fun carry(from: String, to: String, w: Draft, directory: List<JsonObject>): Pair<Draft, Set<String>> {
    val unknown = linkedSetOf<String>()
    fun swap(text: String) = Regex("(^|[^\\p{L}\\p{N}_.])@([A-Za-z0-9._]+)").replace(text) { m ->
        val (before, handle) = m.destructured
        val name = directory.find { it.str("platform") == from && it.str("handle").equals(handle, true) }.str("name")
        val there = name?.let { n -> directory.find { it.str("platform") == to && it.str("name").equals(n, true) }.str("handle") }
        if (there != null) "$before@$there" else { unknown += handle; m.value }
    }
    val kept = w.tags.filter { OnlyOn.getValue(from).find(it) == null && OnlyOn.getValue(to).find(it) == null }
    return Draft(swap(w.title), swap(w.caption), (listOf(HomeTag.getValue(to)) + kept).take(30)) to unknown
}

private val Calls = listOf("Concorda? Comenta aí 👇", "Marca quem precisa ver isso", "Quer a parte 2? 👀")
private const val SHORT_TITLE = 60
private fun plain(s: String) = Normalizer.normalize(s.lowercase(), Normalizer.Form.NFD).replace(Regex("\\p{Mn}+"), "")

/** One-tap changes, each offered only when it would change something. [campaign]: `{name, hashtag, mentions}`. */
fun quickWords(platform: String, w: Draft, campaign: JsonObject?): List<Pair<String, Draft>> = buildList {
    fun has(tag: String) = w.tags.any { plain(it) == plain(tag) }
    if (campaign != null) {
        val tag = campaign.str("hashtag").orEmpty().removePrefix("#")
        if (tag.isNotEmpty() && !has(tag)) add("#$tag" to w.copy(tags = listOf(tag) + w.tags))
        val text = plain("${w.title} ${w.caption}")
        val missing = campaign.words("mentions").filter { plain(it) !in text }
        if (missing.isNotEmpty()) add(missing.joinToString(" ") to w.copy(caption = "${w.caption.trimEnd()} ${missing.joinToString(" ")}".trim()))
    }
    val home = HomeTag.getValue(platform)
    if (!has(home)) add("#$home" to w.copy(tags = w.tags + home))
    if (platform == "youtube" && w.title.length > SHORT_TITLE) {
        val cut = w.title.take(SHORT_TITLE)
        val space = cut.lastIndexOf(' ')
        add("Encurtar título" to w.copy(title = (if (space > 30) cut.take(space) else cut).trimEnd(' ', ',', '.', ';', ':', '-')))
    }
    if (platform == "youtube" && w.title.isNotEmpty() && w.title != w.title.uppercase()) add("TÍTULO EM CAIXA ALTA" to w.copy(title = w.title.uppercase()))
    if (platform != "youtube" && w.caption.isBlank() && w.title.isNotBlank()) add("Usar o título como legenda" to w.copy(caption = w.title))
    if (Calls.none { it in w.caption }) Calls.forEach { add(it to w.copy(caption = "${w.caption.trimEnd()}\n\n$it".trimStart())) }
}

/** The #word or @word being typed at [caret]: what kind it is, what was typed of it, and where it starts. */
data class Typing(val mention: Boolean, val query: String, val start: Int)

fun typingAt(text: String, caret: Int): Typing? {
    val m = Regex("(^|[\\s(])([#@])([\\p{L}\\p{N}._]*)$").find(text.take(caret)) ?: return null
    return Typing(m.groupValues[2] == "@", m.groupValues[3], m.range.first + m.groupValues[1].length)
}
