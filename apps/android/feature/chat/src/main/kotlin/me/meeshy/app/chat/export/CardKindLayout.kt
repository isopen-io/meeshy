package me.meeshy.app.chat.export

import kotlin.math.ceil

/** **LA PASTILLE DU TYPE**, en tête de carte (`docs/product/imager-vue-finale.md` § 8). Loi pure. */
internal class CardKindBlock(private val input: CardKindInput, private val palette: CardPalette, private val rtl: Boolean, measure: CardMeasure) {
    private val lead = when {
        !input.icon -> 0.0
        input.label == null -> GLYPH
        else -> GLYPH + SPACE
    }
    val width: Double = 2 * PAD + lead + (input.label?.let { ceil(measure(it, FONT)) } ?: 0.0)

    fun ops(x: Double, y: Double): List<CardOp> {
        val start = if (rtl) x + width - PAD else x + PAD
        val toward = if (rtl) -1 else 1
        val middle = y + HEIGHT / 2
        return listOfNotNull(
            CardOp.Panel(x, y, width, HEIGHT, HEIGHT / 2, palette.quotePanel),
            if (input.icon) CardOp.Glyph(CardGlyph.of(input.kind), start + toward * GLYPH / 2, middle, GLYPH, palette.accent) else null,
            input.label?.let {
                CardOp.Text(
                    it, start + toward * lead, middle + cardRound(FONT.size * 0.36), FONT, palette.quoteInk,
                    if (rtl) CardAlignment.RIGHT else CardAlignment.LEFT, CardText.direction(it), pinned = true,
                )
            },
        )
    }

    companion object {
        const val HEIGHT = 52.0
        const val GAP = 28.0
        private const val PAD = 20.0
        private const val GLYPH = 28.0
        private const val SPACE = 12.0
        private val FONT = CardFont(CardFace.system(600), 26.0)
    }
}
