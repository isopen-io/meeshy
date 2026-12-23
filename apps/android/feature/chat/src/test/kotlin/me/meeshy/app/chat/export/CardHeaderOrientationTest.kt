package me.meeshy.app.chat.export

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #25967 — le sens du titre et de la date (iOS `MessageCardHeaderOrientation`) : en ligne, lettre à lettre, vers le haut ou vers le bas. */
class CardHeaderOrientationTest {

    private val measure: CardMeasure = { text, font -> text.length * font.size * 0.5 }

    private fun layout(orientation: CardHeaderOrientation, title: String? = "Famille", date: String? = "22 déc.", decor: CardDecor = CardDecor.NONE): CardLayout {
        val input = CardInput(
            quoted = null, reply = CardPart("Awa", "Bonjour"), template = CardTemplates.defaultId, handle = "moi",
            title = title, date = date, headerOrientation = orientation, decor = decor,
        )
        return CardDecorator(input).decorated(CardLayoutEngine.layout(input, measure))
    }

    private fun CardLayout.header() = regions.single { it.part == CardPartId.HEADER }

    @Test
    fun `the identifiers are those of iOS`() {
        assertThat(CardHeaderOrientation.entries.map { it.key }).containsExactly("horizontal", "stacked", "rotatedUp", "rotatedDown").inOrder()
    }

    @Test
    fun `a standing header takes a column of its own and the text narrows`() {
        val lying = layout(CardHeaderOrientation.HORIZONTAL)
        val standing = layout(CardHeaderOrientation.ROTATED_UP)

        assertThat(standing.header().width).isEqualTo(84.0)
        assertThat(standing.header().x).isEqualTo(96.0)
        assertThat(standing.regions.single { it.part == CardPartId.REPLY }.x).isEqualTo(96.0 + 84 + 28)
        assertThat(lying.regions.single { it.part == CardPartId.REPLY }.x).isEqualTo(96.0)
    }

    @Test
    fun `turned up or down the title and the date share one rotated line`() {
        val up = layout(CardHeaderOrientation.ROTATED_UP).ops.filterIsInstance<CardOp.Group>().single()
        val down = layout(CardHeaderOrientation.ROTATED_DOWN).ops.filterIsInstance<CardOp.Group>().single()

        assertThat((up.ops.single() as CardOp.Text).text).isEqualTo("Famille · 22 déc.")
        assertThat(up.rotation).isWithin(1e-9).of(-Math.PI / 2)
        assertThat(down.rotation).isWithin(1e-9).of(Math.PI / 2)
        assertThat(up.cy).isGreaterThan(down.cy)
    }

    @Test
    fun `letter by letter each sign stands under the previous one, and a long title stops in the card`() {
        val letters = layout(CardHeaderOrientation.STACKED, title = "Ami", date = null).ops.filterIsInstance<CardOp.Text>().filter { it.text.length == 1 }
        assertThat(letters.map { it.text }).containsExactly("A", "m", "i").inOrder()
        assertThat(letters.map { it.x }.distinct()).containsExactly(138.0)
        assertThat(letters.map { it.y }).isInStrictOrder()

        val long = layout(CardHeaderOrientation.STACKED, title = "Conversation ".repeat(20))
        val signs = long.ops.filterIsInstance<CardOp.Text>().filter { it.x == 138.0 }
        assertThat(signs.last().text).isEqualTo("…")
        assertThat(signs.maxOf { it.y }).isAtMost(long.height)
    }

    @Test
    fun `a standing header with nothing to say takes no room`() {
        val card = layout(CardHeaderOrientation.STACKED, title = null, date = null)

        assertThat(card.regions.map { it.part }).containsExactly(CardPartId.REPLY, CardPartId.AUTHOR)
        assertThat(card.regions.map { it.x }.distinct()).containsExactly(96.0)
    }

    @Test
    fun `a centred model leaves a standing header where it stands`() {
        val centred = layout(CardHeaderOrientation.ROTATED_UP, decor = CardDecor(alignment = CardDecor.Alignment.CENTER))
        val line = centred.ops.filterIsInstance<CardOp.Group>().single().ops.single() as CardOp.Text

        assertThat(line.x).isEqualTo(138.0)
    }

    @Test
    fun `the model that turns its header applies it to the format`() {
        val format = requireNotNull(CardModels.model("bandeau")).applied(CardFormat.initial)

        assertThat(format.headerOrientation).isEqualTo(CardHeaderOrientation.ROTATED_UP)
        assertThat(requireNotNull(CardModels.model("citation")).applied(format).headerOrientation).isEqualTo(CardHeaderOrientation.HORIZONTAL)
    }
}
