package app.clipforge.android

import app.clipforge.android.data.*
import org.junit.Assert.assertEquals
import org.junit.Test

class LumiTest {
    @Test fun `every block is told apart`() = assertEquals(
        listOf(
            Block.Head("Título", 2), Block.Paragraph("Oi\ntudo"),
            Block.Lines(listOf(ListLine("um"), ListLine("dentro", 1), ListLine("feito", done = true), ListLine("falta", done = false), ListLine("dois", number = "2."))),
            Block.Rule, Block.Quote("frase"), Block.Callout(Block.Tone.Warn, "Cuidado", "Não poste\nhoje"), Block.Code("a\n  b"), Block.Paragraph("Fim"),
        ),
        Words.blocks("## **Título**\nOi\ntudo\n\n- um\n  - dentro\n- [x] feito\n- [ ] falta\n\n2. dois\n\n---\n> frase\n\n> [!cuidado] Não poste\n> hoje\n```txt\na\n  b\n```\nFim"),
    )

    @Test fun `quotes, tips and cards written as words, from a real answer`() = assertEquals(
        listOf(Block.Quote("Termine com **pergunta**."), Block.Quote("*Pense: \"e aí?\"*"), Block.Callout(Block.Tone.Tip, "Dica", "Se não tem, **faça**:\n\"Crie um clipe\""), Block.Quote("Título: \"Por que?\"")),
        Words.blocks("> Termine com **pergunta**.\n>\n> *Pense: \"e aí?\"*\n\n> 💡 *Dica:* Se não tem, **faça**:\n> \"Crie um clipe\"\n[cartão: Título: \"Por que?\"]"),
    )

    @Test fun `a table puts its numbers on the right`() = assertEquals(
        listOf(Block.Table(listOf("Rede", "Views"), listOf(listOf("TikTok", "**1.200**"), listOf("YouTube", "")), listOf(false, true)), Block.Paragraph("Fim")),
        Words.blocks("| Rede | Views |\n|---|---|\n| TikTok | **1.200** |\n| YouTube |\n\nFim"),
    )

    @Test fun `marks inside a line`() {
        assertEquals(
            listOf(Span.Styled(Span.Look.Bold, listOf(Span.Plain("a"))), Span.Plain(" "), Span.Code("b"), Span.Plain(" "), Span.Link("c", "/plano"), Span.Plain(" "), Span.Link("https://x.com/y", "https://x.com/y"), Span.Plain(" 2 * 3")),
            Words.spans("**a** `b` [c](/plano) https://x.com/y 2 * 3"),
        )
        assertEquals(listOf(Span.Look.Soft, Span.Look.Strike, Span.Look.Mark), Words.spans("*b* ~~c~~ ==d== meu_video_final").filterIsInstance<Span.Styled>().map { it.look })
    }

    @Test fun `half a mark never shows while the text arrives`() {
        val text = "## Resumo\n\nSuas **views subiram** e a [Agenda](/plano) ajuda.\n\n- [ ] Postar `agora`\n\n| Rede | Views |\n|---|---|\n| TikTok | 1.200 |\n| YouTube | 900 |\n\n> [!dica] Poste ==cedo==.\n\nFim."
        for (i in 1..text.length) {
            val words = Words.blocks(Words.settled(text.take(i))).flatMap { b -> when (b) { is Block.Paragraph -> listOf(b.text); is Block.Head -> listOf(b.text); is Block.Callout -> listOf(b.text); is Block.Lines -> b.items.map { it.text }; else -> emptyList() } }
            val plain = words.flatMap { Words.spans(it) }.filterIsInstance<Span.Plain>().joinToString("") { it.text }
            org.junit.Assert.assertFalse("${text.take(i)} -> $plain", Regex("[*#|`\\[\\]]|==").containsMatchIn(plain))
        }
        assertEquals(text, Words.settled(text))
    }

    @Test fun `cards stand where they were put, and older answers open with theirs`() {
        val m = LumiMessage("1", text = "Um.\n\nDois.", cards = listOf(LumiCard("bars", at = 3), LumiCard("confirm", at = 10)))
        assertEquals(listOf(LumiPart.Said(0, "Um.", false), LumiPart.Shown(0), LumiPart.Said(3, "\n\nDois.", false), LumiPart.Shown(1)), m.parts(10))
        assertEquals(listOf(LumiPart.Said(0, "Um", true)), m.parts(2))
        assertEquals(listOf(LumiPart.Shown(0), LumiPart.Said(0, "Um", true)), LumiMessage("1", text = "Um", cards = listOf(LumiCard("bars"))).parts(2))
    }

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
