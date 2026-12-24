/** The markdown Lumi writes, as data. The website reads it the same way (src/lib/agent/markdown.ts). */
package app.clipforge.android.data

sealed interface Span {
    data class Plain(val text: String) : Span
    data class Code(val text: String) : Span
    data class Link(val text: String, val url: String) : Span
    data class Styled(val look: Look, val inside: List<Span>) : Span
    enum class Look { Bold, Soft, Strike, Mark }
}

/** [number] is "2." in an ordered list; [done] is set in a checklist. */
data class ListLine(val text: String, val depth: Int = 0, val number: String? = null, val done: Boolean? = null)

sealed interface Block {
    data class Paragraph(val text: String) : Block
    data class Head(val text: String, val level: Int) : Block
    data class Lines(val items: List<ListLine>) : Block
    data class Quote(val text: String) : Block
    data class Callout(val tone: Tone, val title: String, val text: String) : Block
    data class Code(val text: String) : Block
    data class Table(val head: List<String>, val rows: List<List<String>>, val right: List<Boolean>) : Block
    data object Rule : Block
    enum class Tone { Tip, Warn, Info }
}

object Words {
    private val Inline = Regex("""\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\((https?://[^\s)]+|/[^\s)]*)\)|(https?://[^\s)]+)|\*(?!\s)([^*\n]+?)\*|~~(.+?)~~|==(.+?)==|(?<![\p{L}\d_])_(?!\s)([^_\n]+?)_(?![\p{L}\d_])""")
    private val Fence = Regex("""^\s*```.*$""")
    private val Ruler = Regex("""^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$""")
    private val Rule = Regex("""^\s*([-*_])(\s*\1){2,}\s*$""")
    private val Head = Regex("""^\s{0,3}(#{1,6})\s+(.+?)\s*#*$""")
    private val Whole = Regex("""^\*\*([^*]+)\*\*$""")
    private val Quote = Regex("""^\s*>\s?(.*)$""")
    private val Item = Regex("""^(\s*)(?:([-*•+])|(\d+)[.)])\s+(.+)$""")
    private val Check = Regex("""^\[([ xX])\]\s+(.+)$""")
    private val Tone = Regex("""^\[!\s*(\p{L}+)\s*\]\s*:?\s*""")
    private val Said = Regex("""^[^\p{L}\d\s*_"]{0,4}\s*[*_]*(dica|cuidado|aten[çc][ãa]o|importante|nota)\s*:?[*_]*\s*:?[*_]*\s+""", RegexOption.IGNORE_CASE)
    /** Answers from before 1.19 can hold cards written as words. */
    private val OldCard = Regex("""^\s*\[cart[ãa]o:?\s*([^\]]+)\]\s*$""", RegexOption.IGNORE_CASE)
    private val Amount = Regex("""^[+-]?(R\$\s*)?[\d.,]+\s*(%|x|s|mil|mi|bi|views)?$|^[-–]?$""", RegexOption.IGNORE_CASE)
    private val Cell = Regex("""(?<!\\)\|""")

    fun spans(text: String): List<Span> {
        val out = mutableListOf<Span>()
        var at = 0
        for (m in Inline.findAll(text)) {
            if (m.range.first > at) out += Span.Plain(text.substring(at, m.range.first))
            val (bold, code, name, href, bare, soft, strike, mark, under) = m.destructured
            out += when {
                bold.isNotEmpty() -> Span.Styled(Span.Look.Bold, spans(bold))
                code.isNotEmpty() -> Span.Code(code)
                href.isNotEmpty() -> Span.Link(name, href)
                bare.isNotEmpty() -> Span.Link(bare, bare)
                strike.isNotEmpty() -> Span.Styled(Span.Look.Strike, spans(strike))
                mark.isNotEmpty() -> Span.Styled(Span.Look.Mark, spans(mark))
                else -> Span.Styled(Span.Look.Soft, spans(soft.ifEmpty { under }))
            }
            at = m.range.last + 1
        }
        if (at < text.length) out += Span.Plain(text.substring(at))
        return out
    }

    private fun cells(line: String) = line.trim().removePrefix("|").removeSuffix("|").split(Cell).map { it.trim().replace("\\|", "|").replace("<br>", " ") }

    private fun tone(word: String): Pair<Block.Tone, String>? = when (word.lowercase()) {
        "dica", "tip" -> Block.Tone.Tip to "Dica"
        "cuidado", "warning", "caution" -> Block.Tone.Warn to "Cuidado"
        "atencao", "atenção", "atençao", "atencão" -> Block.Tone.Warn to "Atenção"
        "importante", "important" -> Block.Tone.Warn to "Importante"
        "nota", "note", "info" -> Block.Tone.Info to "Nota"
        else -> null
    }

    fun blocks(source: String): List<Block> {
        val lines = source.split('\n').map { it.trimEnd() }.flatMap { l -> OldCard.find(l)?.let { listOf("", "> " + it.groupValues[1], "") } ?: listOf(l) }
        val out = mutableListOf<Block>()
        var gap = true
        var i = -1
        while (++i < lines.size) {
            val line = lines[i]
            if (line.isBlank()) { gap = true; continue }
            if (Fence.matches(line)) {
                val body = mutableListOf<String>()
                while (++i < lines.size && !Fence.matches(lines[i])) body += lines[i]
                out += Block.Code(body.joinToString("\n")); gap = true; continue
            }
            val under = lines.getOrNull(i + 1).orEmpty()
            if ('|' in line && '-' in under && Ruler.matches(under)) {
                val head = cells(line)
                val ruler = cells(under)
                val rows = mutableListOf<List<String>>()
                i++
                while ('|' in lines.getOrNull(i + 1).orEmpty()) { val row = cells(lines[++i]); rows += head.indices.map { row.getOrElse(it) { "" } } }
                val right = head.indices.map { n ->
                    val mark = ruler.getOrElse(n) { "" }
                    mark.endsWith("-:") && !mark.startsWith(":") || n > 0 && rows.isNotEmpty() && rows.all { Amount.matches(it[n].replace("*", "").trim()) }
                }
                out += Block.Table(head, rows, right); gap = true; continue
            }
            if (Rule.matches(line)) { if (out.isNotEmpty() && out.last() != Block.Rule) out += Block.Rule; gap = true; continue }
            Head.find(line)?.let { m -> out += Block.Head(m.groupValues[2].let { t -> Whole.find(t)?.groupValues?.get(1) ?: t }, m.groupValues[1].length); gap = true }
            if (Head.matches(line)) continue
            val quote = Quote.find(line)
            if (quote != null) {
                val body = mutableListOf(quote.groupValues[1])
                while (Quote.matches(lines.getOrNull(i + 1).orEmpty())) body += Quote.find(lines[++i])!!.groupValues[1]
                val text = body.joinToString("\n").trim()
                val kind = Tone.find(text)
                if (kind != null) (tone(kind.groupValues[1]) ?: (Block.Tone.Info to "Nota")).let { (t, title) -> out += Block.Callout(t, title, text.substring(kind.range.last + 1).trim()) }
                // Several thoughts in one quote: the ones that begin with "Dica:" stand on their own.
                else text.split(Regex("""\n\s*\n""")).map { it.trim() }.filter { it.isNotEmpty() }.forEach { part ->
                    val said = Said.find(part)
                    val known = said?.let { tone(it.groupValues[1]) }
                    out += if (said != null && known != null) Block.Callout(known.first, known.second, part.substring(said.range.last + 1)) else Block.Quote(part)
                }
                gap = true; continue
            }
            val item = Item.find(line)
            val last = out.lastOrNull()
            if (item != null) {
                val (space, _, number, words) = item.destructured
                val check = Check.find(words)
                val one = ListLine(check?.groupValues?.get(2) ?: words, (space.replace("\t", "  ").length / 2).coerceAtMost(2), number.takeIf { it.isNotEmpty() }?.let { "$it." }, check?.let { it.groupValues[1] != " " })
                if (last is Block.Lines) out[out.lastIndex] = Block.Lines(last.items + one) else out += Block.Lines(listOf(one.copy(depth = 0)))
                gap = false; continue
            }
            when {
                // A line under a list item belongs to it.
                last is Block.Lines && (line.startsWith("  ") || !gap) -> out[out.lastIndex] = Block.Lines(last.items.dropLast(1) + last.items.last().let { it.copy(text = it.text + "\n" + line.trim()) })
                last is Block.Paragraph && !gap -> out[out.lastIndex] = Block.Paragraph(last.text + "\n" + line.trim())
                else -> out += Block.Paragraph(line.trim())
            }
            gap = false
        }
        return out
    }

    private val Bare = Regex("""^\s*(#{1,6}|[-*•+]|\d{1,2}[.)]?|>|`{1,3}\w*|[-*_]{2,})?\s*$|^\s*>\s*\[[^\]]*$|^\s*[-*+]\s+\[.?(\]\s*)?$""")
    private val Bullet = Regex("""^\s*[*+-]\s+""")
    private val Star = Regex("""\*(?=\S)|(?<=\S)\*""")

    /** Text still arriving, without the half of a mark at its end: a bold word is bold from its first letter, and a table waits for its first row. */
    fun settled(text: String): String {
        val lines = text.split('\n').toMutableList()
        if (lines.count { it.trimStart().startsWith("```") } % 2 == 1) return text
        fun row(l: String?) = l?.trimStart()?.startsWith("|") == true
        val ended = lines.last().isEmpty() && row(lines.getOrNull(lines.size - 2))
        if (ended) lines.removeAt(lines.lastIndex)
        if (row(lines.lastOrNull())) {
            val first = lines.indexOfLast { !row(it) } + 1
            if (!ended && !lines.last().trimEnd().endsWith("|")) lines.removeAt(lines.lastIndex)
            return (if (lines.size - first < 3) lines.take(first) else lines).joinToString("\n")
        }
        var tail = lines.removeAt(lines.lastIndex)
        if (Bare.containsMatchIn(tail)) return lines.joinToString("\n")
        tail = tail.replace(Regex("""\[[^\]\n]*(\]\([^)\n]*|\])?$"""), "")
        for (mark in listOf("**", "~~", "==")) if (tail.endsWith(mark[0]) && !tail.endsWith(mark) && tail.split(mark).size % 2 == 0) tail = tail.dropLast(1)
        for (mark in listOf("**", "`", "~~", "==")) {
            if (tail.split(mark).size % 2 == 1) continue
            val cut = tail.lastIndexOf(mark)
            tail = if (tail.substring(cut + mark.length).isNotBlank()) tail.trimEnd() + mark else tail.substring(0, cut)
        }
        val bullet = Bullet.find(tail)?.value.orEmpty()
        var said = tail.substring(bullet.length).replace(Regex("""(^|\s)[*_]+$"""), "$1")
        if (Star.findAll(said.replace("**", "")).count() % 2 == 1) said = said.trimEnd() + "*"
        return (lines + (bullet + said)).joinToString("\n")
    }
}

/** An answer in the order it is read: words, and each card where it was put. */
sealed interface LumiPart {
    data class Said(val from: Int, val text: String, val last: Boolean) : LumiPart
    data class Shown(val card: Int) : LumiPart
}
fun LumiMessage.parts(shown: Int): List<LumiPart> {
    val out = mutableListOf<LumiPart>()
    var from = 0
    fun say(to: Int, last: Boolean) { val cut = text.substring(from, minOf(to, shown).coerceAtLeast(from)); if (cut.isNotBlank()) out += LumiPart.Said(from, cut, last); from = to }
    cards.withIndex().map { (i, c) -> i to (c.at ?: 0).coerceIn(0, text.length) }.sortedBy { it.second }.forEach { (i, at) ->
        if (at > shown) return@forEach
        if (at > from) say(at, false)
        out += LumiPart.Shown(i)
    }
    if (from < shown) say(text.length, true)
    return out
}
