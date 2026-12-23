package app.clipforge.android

import app.clipforge.android.data.*
import org.junit.Assert.assertEquals
import org.junit.Test

class LumiTest {
    private fun shape(text: String) = Words.blocks(text).map { b -> b.mark to b.spans.joinToString("") { it.text } }

    @Test fun `paragraphs and lists are told apart`() = assertEquals(
        listOf(null to "Oi\ntudo", "•" to "um", "•" to "dois\nmais", "2." to "três", null to "Fim"),
        shape("Oi\ntudo\n\n- um\n* dois\n  mais\n2. três\n\n---\nFim"),
    )

    @Test fun `bold, code and links`() = assertEquals(
        listOf(Span.Bold("a"), Span.Plain(" "), Span.Code("b"), Span.Plain(" "), Span.Link("c", "/plano"), Span.Plain(" "), Span.Link("https://x.com/y", "https://x.com/y"), Span.Plain(" 2 * 3")),
        Words.spans("**a** `b` [c](/plano) https://x.com/y 2 * 3"),
    )

    @Test fun `half written marks stay as text`() = assertEquals(listOf(null to "um **dois"), shape("um **dois"))

    @Test fun `a card with numbers or words as values, and a kind from the future`() {
        val cards = json.decodeFromString<List<LumiCard>>("""[{"type":"bars","items":[{"name":"a","value":1.5}]},{"type":"figures","items":[{"label":"b","value":"R$ 3"}]},{"type":"hologram","items":[{"label":"z"}],"extra":{"x":[1]}}]""")
        assertEquals(1.5, cards[0].items[0].number, 0.0)
        assertEquals("R$ 3", cards[1].items[0].words)
        assertEquals("hologram", cards[2].type)
    }

    @Test fun `the site's address of a conversation opens it here`() {
        assertEquals("lumi?chat=abc1", routeFor("/lumi?chat=abc1"))
        assertEquals("lumi?chat=", routeFor("/lumi"))
    }
}
