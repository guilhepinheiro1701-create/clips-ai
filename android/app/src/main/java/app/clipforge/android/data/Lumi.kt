/** Lumi, the agent that lives on the server: its conversations and what it draws in them (src/lib/agent/cards.ts). */
package app.clipforge.android.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.contentOrNull
import java.text.NumberFormat
import java.util.Locale

@Serializable data class LumiState(
    val available: Boolean = false, val ready: Boolean = false, val why: String? = null,
    val chats: List<LumiChatRow> = emptyList(), val suggestions: List<String> = emptyList(),
)
@Serializable data class LumiChatRow(val id: String, val title: String = "", val updatedAt: String = "")
@Serializable data class LumiMessages(val messages: List<LumiMessage> = emptyList())
@Serializable data class LumiAsk(val text: String, val chatId: String? = null, val think: Boolean = false)
@Serializable data class LumiAsked(val chatId: String, val user: LumiMessage, val answer: LumiMessage)
@Serializable data class LumiTap(val card: Int, val action: String, val item: Int? = null)
@Serializable data class LumiTapped(val message: LumiMessage)
@Serializable data class LumiFact(val id: String, val text: String)
@Serializable data class LumiKnown(val facts: List<LumiFact> = emptyList(), val taught: List<LumiFact> = emptyList(), val lessons: List<LumiFact> = emptyList())
@Serializable data class LumiStep(val tool: String = "", val label: String = "", val status: String = "")

@Serializable data class LumiMessage(
    val id: String, val chatId: String = "", val role: String = "assistant", val text: String = "",
    val steps: List<LumiStep> = emptyList(), val cards: List<LumiCard> = emptyList(), val status: String = "done", val note: String? = null,
) {
    val running get() = status == "running"
}

/** Every kind of card in one shape: a kind this app does not know yet is left out, not a crash. */
@Serializable data class LumiCard(
    val type: String = "", val title: String? = null, val unit: String = "whole", val items: List<LumiItem> = emptyList(), val points: List<LumiPoint> = emptyList(),
    val columns: List<String> = emptyList(), val rows: List<List<String>> = emptyList(), val lines: List<LumiItem> = emptyList(),
    val status: String = "", val result: String? = null, val href: String? = null, val body: String = "", val url: String? = null,
    val sides: List<String> = emptyList(), val good: List<String> = emptyList(), val bad: List<String> = emptyList(), val say: String? = null, val note: String? = null, val text: String = "",
)
@Serializable data class LumiSlot(val time: String = "", val title: String = "", val platform: String? = null)
@Serializable data class LumiPoint(val date: String, val value: Double)
@Serializable data class LumiItem(
    val label: String = "", val name: String = "", val title: String = "", val text: String = "", val value: JsonPrimitive? = null,
    val note: String? = null, val detail: String? = null, val href: String? = null, @SerialName("when") val whenText: String? = null, val done: Boolean = false,
    val image: String? = null, val place: Int? = null, val mine: Boolean = false, val a: String = "", val b: String = "", val better: String? = null, val values: List<Double?> = emptyList(), val date: String = "", val posts: List<LumiSlot> = emptyList(),
) {
    val words get() = value?.contentOrNull.orEmpty()
    val number get() = value?.doubleOrNull ?: 0.0
}

/** A chart's number, written as the server writes it. */
fun lumiNumber(value: Double, unit: String): String {
    val br = Locale.forLanguageTag("pt-BR")
    fun figure(digits: Int) = NumberFormat.getNumberInstance(br).apply { maximumFractionDigits = digits }.format(value)
    return when (unit) {
        "pct" -> figure(1) + "%"
        "brl" -> "R$ " + figure(0)
        "sec" -> figure(1) + " s"
        "times" -> figure(2) + "x"
        else -> figure(0)
    }
}

// --- The little markdown Lumi writes ------------------------------------------

sealed interface Span {
    val text: String
    data class Plain(override val text: String) : Span
    data class Bold(override val text: String) : Span
    data class Soft(override val text: String) : Span
    data class Code(override val text: String) : Span
    data class Link(override val text: String, val url: String) : Span
}
/** [mark] is null for a paragraph, "•" or "1." for a line of a list. */
data class Block(val mark: String?, val spans: List<Span>)

object Words {
    private val Inline = Regex("""\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)]\((https?://[^\s)]+|/[^\s)]*)\)|(https?://[^\s)]+)|\*(?!\s)([^*\n]+?)\*""")
    private val Item = Regex("""^\s*(?:([-*•])|(\d+)[.)])\s+(.+)$""")
    private val Rule = Regex("""^\s*([-*_])\1{2,}\s*$""")

    fun spans(text: String): List<Span> {
        val out = mutableListOf<Span>()
        var at = 0
        for (m in Inline.findAll(text)) {
            if (m.range.first > at) out += Span.Plain(text.substring(at, m.range.first))
            val (bold, code, name, href, bare, soft) = m.destructured
            out += when {
                bold.isNotEmpty() -> Span.Bold(bold)
                code.isNotEmpty() -> Span.Code(code)
                href.isNotEmpty() -> Span.Link(name, href)
                bare.isNotEmpty() -> Span.Link(bare, bare)
                else -> Span.Soft(soft)
            }
            at = m.range.last + 1
        }
        if (at < text.length) out += Span.Plain(text.substring(at))
        return out
    }

    fun blocks(text: String): List<Block> {
        val out = mutableListOf<Pair<String?, StringBuilder>>()
        var fresh = true
        for (raw in text.split('\n')) {
            val line = raw.trimEnd()
            if (line.isBlank() || Rule.matches(line)) { fresh = true; continue }
            val item = Item.find(line)
            val head = line.trimStart().takeIf { it.startsWith("#") }?.trimStart('#')?.trim()
            when {
                item != null -> { val (dot, n, words) = item.destructured; out += (if (dot.isNotEmpty()) "•" else "$n.") to StringBuilder(words) }
                head != null -> { out += null to StringBuilder("**$head**"); fresh = true; continue }
                // A line under a list item belongs to it, and one under a paragraph too.
                !fresh && out.isNotEmpty() || raw.startsWith("  ") && out.lastOrNull()?.first != null -> out.last().second.append('\n').append(line.trim())
                else -> out += null to StringBuilder(line.trim())
            }
            fresh = false
        }
        return out.map { (mark, words) -> Block(mark, spans(words.toString())) }
    }
}
