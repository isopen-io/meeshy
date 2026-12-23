package me.meeshy.app.chat.export

/** La géométrie d'une liaison : la hauteur du bloc qui sépare la citation de la réponse, et ce que la citation porte. */
internal data class CardConnectorGeometry(val block: Double, val quoteBar: Boolean = false, val bubbles: Boolean = false)

/**
 * **LES ONZE LIAISONS** (#18836) : ce que chacune pose entre la citation et la réponse, sa version compacte entre deux entrées
 * d'un fil, et son dessin sur la case de l'atelier. Mêmes identifiants et mêmes cotes que `MessageCardLinkGeometry` (iOS) et
 * `message-card-layout.ts` (web). Une liaison n'est jamais une adresse : celle-ci se peint par [CardWebLinkBlock].
 */
internal object CardConnector {

    fun geometry(link: CardLinkId): CardConnectorGeometry = when (link) {
        CardLinkId.ORBITE -> CardConnectorGeometry(132.0, quoteBar = true)
        CardLinkId.FILET -> CardConnectorGeometry(104.0, quoteBar = true)
        CardLinkId.GUILLEMETS -> CardConnectorGeometry(150.0)
        CardLinkId.FLECHE -> CardConnectorGeometry(112.0, quoteBar = true)
        CardLinkId.BULLES -> CardConnectorGeometry(44.0, bubbles = true)
        CardLinkId.FIL -> CardConnectorGeometry(120.0, quoteBar = true)
        CardLinkId.SILENCE -> CardConnectorGeometry(88.0)
        CardLinkId.POINTS -> CardConnectorGeometry(96.0)
        CardLinkId.LOSANGE -> CardConnectorGeometry(112.0)
        CardLinkId.ASTERISME -> CardConnectorGeometry(130.0)
        CardLinkId.DOUBLE -> CardConnectorGeometry(104.0)
    }

    /** Ce que la liaison peint dans son bloc, de [y] (le bas de la citation) à la réponse, dans la colonne [left]..[right]. */
    fun ops(link: CardLinkId, accent: CardColor, left: Double, right: Double, y: Double, rtl: Boolean): List<CardOp> {
        val edge = if (rtl) right else left
        val toward = if (rtl) -1.0 else 1.0
        val block = geometry(link).block
        val middle = y + block / 2
        return when (link) {
            CardLinkId.ORBITE -> listOf(CardOp.Separator(left, right, middle, 11.0, accent, DOTTED, 3.0))
            CardLinkId.FILET -> {
                val ends = listOf(edge, edge + toward * 160).sorted()
                listOf(rule(ends[0], ends[1], middle, 5.0, accent))
            }
            CardLinkId.GUILLEMETS -> listOf(sign("“", edge - toward * 6, y + block - 8, CardFont(CardTemplates.guillemetFace, 190.0), accent, rtl))
            CardLinkId.FLECHE -> listOf(
                sign(arrow(rtl), edge + toward * CardMetrics.QUOTE_INDENT, y + cardRound(block * 0.7), CardFont(CardFace.system(700), 60.0), accent, rtl),
            )
            CardLinkId.FIL -> {
                val x = if (rtl) right - CardMetrics.BAR_WIDTH / 2 else left + CardMetrics.BAR_WIDTH / 2
                listOf(CardOp.Bar(x - 1.5, y + 10, 3.0, block - 44, 1.5, accent), CardOp.Dot(x, y + block - 26, 10.0, accent))
            }
            CardLinkId.BULLES, CardLinkId.SILENCE -> emptyList()
            CardLinkId.POINTS, CardLinkId.LOSANGE, CardLinkId.ASTERISME, CardLinkId.DOUBLE -> centred(link, accent, left, right, middle)
        }
    }

    /** Les liaisons centrées sur la carte : elles ne dépendent pas du sens de lecture. */
    private fun centred(link: CardLinkId, accent: CardColor, left: Double, right: Double, middle: Double): List<CardOp> {
        val centre = (left + right) / 2
        fun mark(text: String, size: Double, lift: Double) = CardOp.Text(
            text, centre, middle + lift, CardFont(CardFace.system(700), size), accent, CardAlignment.CENTER, CardTextDirection.LTR,
        )
        return when (link) {
            CardLinkId.POINTS -> listOf(-36.0, 0.0, 36.0).map { CardOp.Dot(centre + it, middle, 7.0, accent) }
            CardLinkId.LOSANGE -> listOf(
                rule(centre - 170, centre - 40, middle, 3.0, accent), mark(DIAMOND, 44.0, 15.0), rule(centre + 40, centre + 170, middle, 3.0, accent),
            )
            CardLinkId.ASTERISME -> listOf(mark(ASTERISM, 72.0, 26.0))
            CardLinkId.DOUBLE -> listOf(rule(left, right, middle - 7, 3.0, accent), rule(left, right, middle + 7, 3.0, accent))
            else -> emptyList()
        }
    }

    /** La séparation d'une entrée de fil : la liaison, compacte, au retrait du niveau ([x] = bord de départ). */
    fun threadOps(link: CardLinkId, accent: CardColor, x: Double, y: Double, rtl: Boolean, level: Int): List<CardOp> {
        val length = CardThread.separatorWidth(level)
        val (x1, x2) = if (rtl) x - length to x else x to x + length
        return when (link) {
            CardLinkId.ORBITE, CardLinkId.GUILLEMETS -> listOf(CardOp.Separator(x1, x2, y, 0.0, accent, DOTTED, 3.0))
            CardLinkId.FILET, CardLinkId.FIL -> listOf(rule(x1, x2, y, 4.0, accent))
            CardLinkId.FLECHE -> listOf(sign(arrow(rtl), x, y + 18, CardFont(CardFace.system(700), 40.0), accent, rtl))
            CardLinkId.BULLES, CardLinkId.SILENCE -> emptyList()
            CardLinkId.POINTS -> listOf(6.0, 26.0, 46.0).map { CardOp.Dot(if (rtl) x - it else x + it, y, 4.0, accent) }
            CardLinkId.DOUBLE -> listOf(-4.0, 4.0).map { rule(x1, x2, y + it, 2.0, accent) }
            CardLinkId.LOSANGE -> listOf(sign(DIAMOND, x, y + 12, CardFont(CardFace.system(700), 26.0), accent, rtl))
            CardLinkId.ASTERISME -> listOf(sign(ASTERISM, x, y + 12, CardFont(CardFace.system(700), 34.0), accent, rtl))
        }
    }

    /**
     * La case d'une liaison : elle, posée entre deux traits de citation et deux traits de réponse, aux encres de la palette,
     * dans un carré de [SKETCH_SIDE]. Un dessin, pas un texte : il se lit pareil dans les deux sens.
     */
    fun sketch(link: CardLinkId, palette: CardPalette): List<CardOp> {
        val geometry = geometry(link)
        val accent = palette.accent
        val quote = when {
            geometry.bubbles -> listOf(CardOp.Panel(5.0, 4.0, 30.0, 13.0, 5.0, palette.quotePanel), stroke(10.0, 29.0, 10.5, 2.0, palette.quoteInk))
            geometry.quoteBar -> listOf(
                CardOp.Bar(8.0, 5.0, 2.0, 11.0, 1.0, accent), stroke(14.0, 40.0, 8.0, 2.0, palette.quoteInk), stroke(14.0, 32.0, 13.0, 2.0, palette.quoteInk),
            )
            else -> listOf(stroke(8.0, 40.0, 8.0, 2.0, palette.quoteInk), stroke(8.0, 32.0, 13.0, 2.0, palette.quoteInk))
        }
        val reply = if (geometry.bubbles) {
            listOf(CardOp.Panel(15.0, 33.0, 30.0, 13.0, 5.0, palette.replyPanel), stroke(20.0, 40.0, 39.5, 2.6, palette.replyInk))
        } else {
            listOf(stroke(8.0, 42.0, 37.0, 2.6, palette.replyInk), stroke(8.0, 33.0, 42.5, 2.6, palette.replyInk))
        }
        return quote + sketchedConnector(link, accent) + reply
    }

    private fun sketchedConnector(link: CardLinkId, accent: CardColor): List<CardOp> = when (link) {
        CardLinkId.ORBITE -> listOf(CardOp.Separator(6.0, 44.0, 25.0, 3.0, accent, listOf(1.0, 3.5), 1.8))
        CardLinkId.FILET -> listOf(stroke(8.0, 24.0, 25.0, 3.0, accent))
        CardLinkId.GUILLEMETS -> listOf(sketchedSign("“", 13.0, 35.0, 26.0, accent, CardTemplates.guillemetFace))
        CardLinkId.FLECHE -> listOf(sketchedSign("↳", 17.0, 30.0, 16.0, accent))
        CardLinkId.FIL -> listOf(CardOp.Bar(8.0, 18.0, 2.0, 9.0, 1.0, accent), CardOp.Dot(9.0, 30.0, 2.2, accent))
        CardLinkId.BULLES, CardLinkId.SILENCE -> emptyList()
        CardLinkId.POINTS -> listOf(19.0, 25.0, 31.0).map { CardOp.Dot(it, 25.0, 1.9, accent) }
        CardLinkId.LOSANGE -> listOf(stroke(8.0, 19.0, 25.0, 1.6, accent), sketchedSign(DIAMOND, 25.0, 28.5, 10.0, accent), stroke(31.0, 42.0, 25.0, 1.6, accent))
        CardLinkId.ASTERISME -> listOf(sketchedSign(ASTERISM, 25.0, 30.5, 15.0, accent))
        CardLinkId.DOUBLE -> listOf(stroke(8.0, 42.0, 23.0, 1.5, accent), stroke(8.0, 42.0, 27.5, 1.5, accent))
    }

    private fun stroke(x1: Double, x2: Double, y: Double, width: Double, color: CardColor) = rule(x1, x2, y, width, color)

    private fun sketchedSign(text: String, x: Double, y: Double, size: Double, color: CardColor, face: CardFace = CardFace.system(700)) =
        CardOp.Text(text, x, y, CardFont(face, size), color, CardAlignment.CENTER, CardTextDirection.LTR)

    private fun rule(x1: Double, x2: Double, y: Double, width: Double, color: CardColor) = CardOp.Separator(x1, x2, y, 0.0, color, emptyList(), width)

    private fun sign(text: String, x: Double, baseline: Double, font: CardFont, color: CardColor, rtl: Boolean) =
        CardOp.Text(text, x, baseline, font, color, if (rtl) CardAlignment.RIGHT else CardAlignment.LEFT, CardTextDirection.LTR)

    private fun arrow(rtl: Boolean) = if (rtl) "↲" else "↳"

    const val SKETCH_SIDE = 50.0
    private const val DIAMOND = "◆"
    private const val ASTERISM = "⁂"
    private val DOTTED = listOf(2.0, 14.0)
}
