/** Which caption is on screen, how it breaks in lines and which word is lit: the site's rules (src/lib/captions/build.ts). */
package app.clipforge.android.data

import kotlinx.serialization.json.JsonObject

class CueWord(val text: String, val start: Double, val end: Double)

fun List<JsonObject>.cueAt(t: Double): JsonObject? = find { t >= (it.num("start") ?: 0.0) && t < (it.num("end") ?: 0.0) }

/** A cue's words with their times; estimated by length when the text was typed by hand. */
fun JsonObject.cueWords(): List<CueWord> {
    val tokens = str("text").orEmpty().split(Regex("\\s+")).filter { it.isNotEmpty() }
    val timed = list("words")
    if (timed.isNotEmpty() && (timed.size == tokens.size || tokens.isEmpty())) return timed.map { CueWord(it.str("w").orEmpty(), it.num("s") ?: 0.0, it.num("e") ?: 0.0) }
    if (tokens.isEmpty()) return emptyList()
    val start = num("start") ?: 0.0
    val span = maxOf(0.05 * tokens.size, (num("end") ?: 0.0) - start)
    val total = tokens.sumOf { it.length + 1 }.toDouble()
    var at = start
    return tokens.map { w -> val len = (w.length + 1) / total * span; CueWord(w, at, at + len).also { at += len } }
}

/** The lit word at [t]: the last one started, or for word-by-word only while it is said. -1 is none. */
fun activeWord(words: List<CueWord>, t: Double, mode: String): Int {
    val last = words.indexOfLast { it.start <= t }
    if (mode != "word-by-word" || last < 0) return last
    val w = words[last]
    return if (t < maxOf(w.end, w.start + 0.12)) last else -1
}

fun textCase(text: String, case: String?) = when (case) { "upper" -> text.uppercase(); "lower" -> text.lowercase(); else -> text }

/** Greedy wrap on word boundaries, widened rather than cut when it takes too many lines. */
fun wrapText(text: String, perLine: Int, maxLines: Int): List<String> {
    val words = text.split(Regex("\\s+")).filter { it.isNotEmpty() }
    if (words.isEmpty()) return emptyList()
    val limit = maxOf(6, perLine)
    val lines = ArrayList<String>()
    var current = ""
    for (w in words) current = when {
        current.isEmpty() -> w
        current.length + 1 + w.length <= limit -> "$current $w"
        else -> { lines += current; w }
    }
    if (current.isNotEmpty()) lines += current
    if (maxLines <= 0 || lines.size <= maxLines) return lines
    val needed = (text.length + maxLines - 1) / maxLines
    return (if (needed > limit) wrapText(text, needed + 2, 0) else lines).take(maxLines)
}

/** The finished video's size for an aspect ratio: caption sizes are written for it. */
fun canvasOf(aspect: String?): Pair<Int, Int> = when (aspect) { "16:9" -> 1920 to 1080; "1:1" -> 1080 to 1080; "4:5" -> 1080 to 1350; else -> 1080 to 1920 }
