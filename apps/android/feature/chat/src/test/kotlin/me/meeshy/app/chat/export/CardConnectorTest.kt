package me.meeshy.app.chat.export

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #18836 — les onze liaisons d'iOS et du web : ce que chacune pose entre la citation et la réponse, dans un fil, et sur sa case. */
class CardConnectorTest {

    private val measure: CardMeasure = { text, font -> text.length * font.size * 0.5 }
    private val palette = CardPaletteId.AURORE.palette

    private fun card(link: CardLinkId, quote: String = "Tu viens ?", thread: List<CardThreadLine> = emptyList()) = CardLayoutEngine.layout(
        CardInput(
            quoted = CardPart("Koffi", quote),
            reply = CardPart("Awa", if (thread.isEmpty()) "Oui" else thread.joinToString("\n") { it.text }, thread = thread),
            template = CardTemplates.defaultId.with(link = link),
            handle = "moi",
        ),
        measure,
    )

    private fun CardLayout.between(): List<CardOp> {
        val region = regions.single { it.part == CardPartId.LINK }
        return ops.filter { op -> op.middle()?.let { it > region.y && it < region.y + region.height } == true }
    }

    private fun CardOp.middle(): Double? = when (this) {
        is CardOp.Dot -> y
        is CardOp.Separator -> y
        is CardOp.Text -> y - font.size * 0.35
        else -> null
    }

    @Test
    fun `the points are three dots centred on the card`() {
        val dots = card(CardLinkId.POINTS).between().filterIsInstance<CardOp.Dot>()

        assertThat(dots.map { it.x }).containsExactly(504.0, 540.0, 576.0).inOrder()
        assertThat(dots.map { it.color }.distinct()).containsExactly(palette.accent)
        assertThat(card(CardLinkId.POINTS).regions.single { it.part == CardPartId.LINK }.height).isEqualTo(96.0)
    }

    @Test
    fun `the diamond sits between two rules`() {
        val between = card(CardLinkId.LOSANGE).between()

        assertThat(between.filterIsInstance<CardOp.Text>().single().text).isEqualTo("◆")
        assertThat(between.filterIsInstance<CardOp.Separator>().map { it.x1 to it.x2 }).containsExactly(370.0 to 500.0, 580.0 to 710.0).inOrder()
    }

    @Test
    fun `the asterism is one centred sign`() {
        val sign = card(CardLinkId.ASTERISME).between().single() as CardOp.Text

        assertThat(sign.text).isEqualTo("⁂")
        assertThat(sign.x).isEqualTo(540.0)
        assertThat(sign.align).isEqualTo(CardAlignment.CENTER)
    }

    @Test
    fun `the double rule crosses the column twice`() {
        val rules = card(CardLinkId.DOUBLE).between().filterIsInstance<CardOp.Separator>()

        assertThat(rules.map { it.x1 to it.x2 }.distinct()).containsExactly(96.0 to 984.0)
        assertThat(rules[1].y - rules[0].y).isEqualTo(14.0)
    }

    @Test
    fun `the centred links ignore the reading direction and leave the quote without a bar`() {
        listOf(CardLinkId.POINTS, CardLinkId.LOSANGE, CardLinkId.ASTERISME, CardLinkId.DOUBLE).forEach { link ->
            assertThat(card(link, quote = "هل تأتي؟").between()).isEqualTo(card(link).between())
            assertThat(card(link).ops.filterIsInstance<CardOp.Bar>()).isEmpty()
        }
    }

    @Test
    fun `in a thread each new link separates the entries in its compact form`() {
        val thread = listOf(CardThreadLine("Bob : Magnifique", 0), CardThreadLine("Cleo : Où ?", 1))
        fun below(link: CardLinkId): List<CardOp> {
            val layout = card(link, thread = thread)
            val root = layout.ops.filterIsInstance<CardOp.Text>().single { it.text == "Bob : Magnifique" }
            return layout.ops.filter { op -> op !is CardOp.Text || op.text.length == 1 }.filter { (it.middle() ?: 0.0) > root.y }
        }

        assertThat(below(CardLinkId.POINTS).filterIsInstance<CardOp.Dot>()).hasSize(3)
        assertThat(below(CardLinkId.DOUBLE).filterIsInstance<CardOp.Separator>()).hasSize(2)
        assertThat(below(CardLinkId.LOSANGE).filterIsInstance<CardOp.Text>().single().text).isEqualTo("◆")
        assertThat(below(CardLinkId.ASTERISME).filterIsInstance<CardOp.Text>().single().text).isEqualTo("⁂")
    }

    @Test
    fun `each tile shows its link laid between a quote and a reply, in the inks of the palette`() {
        val sketches = CardLinkId.entries.map { CardConnector.sketch(it, palette) }
        val inks = setOf(palette.quoteInk, palette.replyInk, palette.accent, palette.quotePanel, palette.replyPanel)

        assertThat(sketches.toSet()).hasSize(CardLinkId.entries.size)
        sketches.flatten().forEach { op -> assertThat(op.ink()).isIn(inks) }
        sketches.flatten().mapNotNull { it.verticalSpan() }.forEach { span ->
            assertThat(span.start).isAtLeast(0.0)
            assertThat(span.endInclusive).isAtMost(CardConnector.SKETCH_SIDE)
        }
    }

    private fun CardOp.ink(): CardColor? = when (this) {
        is CardOp.Text -> color
        is CardOp.Bar -> color
        is CardOp.Panel -> color
        is CardOp.Separator -> color
        is CardOp.Dot -> color
        else -> null
    }
}
