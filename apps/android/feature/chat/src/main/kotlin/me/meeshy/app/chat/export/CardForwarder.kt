package me.meeshy.app.chat.export

/**
 * LA LIGNE « TRANSFÉRÉ PAR @PSEUDO · DATE » (#26305) — facultative, au pied de la carte, dans sa marge basse : elle ne
 * déplace rien, et le filigrane garde sa signature. Miroir de `MessageCardForwarder.swift`.
 */
internal class CardForwarder(private val input: CardInput, private val measure: CardMeasure) {

    fun signed(layout: CardLayout): CardLayout {
        val line = CardText.nonBlank(input.forwardedBy) ?: return layout
        val canvas = CardCanvas(input.aspect, verticalHeader = false, unbounded = false)
        val clock = clock(layout, below = layout.height - canvas.padY)
        val room = layout.width - 2 * canvas.padX - if (clock == null) 0.0 else CLOCK_ROOM
        val text = if (measure(line, FONT) <= room) line else CardText.truncate(listOf(line, ""), 1, room, FONT, measure).first()
        val align = when (clock) {
            null -> CardAlignment.CENTER
            CardAlignment.RIGHT -> CardAlignment.LEFT
            else -> CardAlignment.RIGHT
        }
        val x = when (align) {
            CardAlignment.CENTER -> layout.width / 2
            CardAlignment.LEFT -> canvas.padX
            CardAlignment.RIGHT -> layout.width - canvas.padX
        }
        val y = layout.height - (canvas.padY + CardDecorator.BORDER_INSET) / 2 + FONT.size * 0.36
        val signature = CardOp.Text(text, x, y, FONT, input.template.palette.palette.quoteInk, align, CardText.direction(line), pinned = true)
        return layout.copy(ops = layout.ops + signature)
    }

    /** Le bord où l'horloge d'un son posé en fond se lit, dans la marge basse. */
    private fun clock(layout: CardLayout, below: Double): CardAlignment? =
        layout.backdrop.flatMap { if (it is CardOp.Live) it.at(null) else listOf(it) }
            .filterIsInstance<CardOp.Text>()
            .firstOrNull { it.y > below && it.align != CardAlignment.CENTER }?.align

    companion object {
        val FONT = CardFont(CardFace.system(500), 26.0)

        /** La place gardée à l'horloge d'un son posé en fond, qui se lit à la même hauteur. */
        const val CLOCK_ROOM = 240.0

        /** « @pseudo », sans doubler l'arobase et isolé du sens de la phrase ; `null` sans pseudo. */
        fun mention(handle: String?): String? = CardText.nonBlank(handle?.trimStart('@'))?.let { "\u2068@$it\u2069" }
    }
}
