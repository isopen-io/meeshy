package me.meeshy.app.chat.export

import kotlin.math.abs
import me.meeshy.sdk.model.imagine.CardLinkPlace

/** Une colonne de texte : celle de la carte, ou celle qu'une colonne de médias laisse à la réponse. */
internal data class CardColumn(val left: Double, val right: Double) {
    val width: Double get() = right - left
    val centre: Double get() = (left + right) / 2

    /** La bulle laisse voir la colonne d'un côté : à la fin pour la citation, au début pour la réponse. */
    val bubbleWidth: Double get() = width - CardMetrics.BUBBLE_OFFSET

    fun start(rtl: Boolean, inset: Double = 0.0) = if (rtl) right - inset else left + inset
}

internal class BubbleStyle(val offset: Double, val color: CardColor)

internal class BlockStyle(
    val column: CardColumn,
    val size: Double,
    val lineHeight: Double,
    val font: CardFont,
    val ink: CardColor,
    val inset: Double,
    val bubble: BubbleStyle?,
    /** Ce qu'une ligne de séparation de fil peint : (bord de départ, milieu de la ligne, rtl, niveau). */
    val threadSeparator: ((Double, Double, Boolean, Int) -> List<CardOp>)? = null,
)

/** Les lignes coupées d'un bloc ; pour un fil, le niveau de chacune et celles qui portent la séparation ([CardThread]). */
internal class BlockLines(
    val lines: List<String>,
    val levels: List<Int> = emptyList(),
    val separators: List<Boolean> = emptyList(),
    val masks: List<List<CardTextMask>> = emptyList(),
)

/** Le bloc d'un lien et sa place contre le texte ; [spacing] est nul quand le lien est seul dans la réponse. */
internal class BlockLink(val block: CardWebLinkBlock, val place: CardLinkPlace, val spacing: Double)

/** Le curseur vertical et les opérations accumulées. */
internal class CardPainter(var y: Double, private val input: CardInput, private val palette: CardPalette) {

    /** Un bloc posé : son sommet, son sens de lecture, le cadre du lien qu'il porte et celui de son nom. */
    class Placed(val top: Double, val rtl: Boolean, val link: CardRegion?, val name: CardRegion?)

    val ops = mutableListOf<CardOp>()

    fun text(text: String, x: Double, baseline: Double, font: CardFont, color: CardColor, direction: CardTextDirection, masks: List<CardTextMask> = emptyList()) {
        val align = if (direction == CardTextDirection.RTL) CardAlignment.RIGHT else CardAlignment.LEFT
        ops.add(CardOp.Text(text, x, baseline, font, color, align, direction, masks = masks))
    }

    /** Un bloc : son nom, ses lignes, le lien contre elles — et, pour la liaison « bulles », la bulle qui les porte. */
    fun block(part: CardPart, content: BlockLines, time: String?, style: BlockStyle, rtl: Boolean, link: BlockLink? = null): Placed {
        val top = y
        val panelIndex = ops.size
        val startX = style.column.start(rtl, style.bubble?.let { it.offset + CardMetrics.BUBBLE_PAD_X } ?: style.inset)
        val endX = when (val bubble = style.bubble) {
            null -> style.column.start(!rtl)
            else -> style.column.start(rtl, bubble.offset + style.column.bubbleWidth - CardMetrics.BUBBLE_PAD_X)
        }
        if (style.bubble != null) y += CardMetrics.BUBBLE_PAD_Y
        val nameAbove = if (input.authorPlacement == CardAuthorPlacement.ABOVE) nameLine(part, time, startX, endX, rtl) else null
        val above = link?.takeIf { it.place == CardLinkPlace.ABOVE }?.let { linkBlock(it, startX, endX, rtl, style.column) }
        lines(content, style, startX, rtl)
        val below = link?.takeIf { it.place == CardLinkPlace.BELOW }?.let { linkBlock(it, startX, endX, rtl, style.column) }
        val nameAfter = if (input.authorPlacement == CardAuthorPlacement.AFTER) nameLine(part, time, startX, endX, rtl) else null
        style.bubble?.let { bubble ->
            y += CardMetrics.BUBBLE_PAD_Y
            val width = style.column.bubbleWidth
            val x = if (rtl) style.column.right - bubble.offset - width else style.column.left + bubble.offset
            ops.add(panelIndex, CardOp.Panel(x, top, width, y - top, CardMetrics.BUBBLE_RADIUS, bubble.color))
        }
        return Placed(top, rtl, above ?: below, nameAbove ?: nameAfter)
    }

    private fun lines(content: BlockLines, style: BlockStyle, startX: Double, rtl: Boolean) {
        val direction = if (rtl) CardTextDirection.RTL else CardTextDirection.LTR
        content.lines.forEachIndexed { index, line ->
            val level = content.levels.getOrElse(index) { 0 }
            val shift = CardThread.shift(level)
            val x = if (rtl) startX - shift else startX + shift
            if (content.separators.getOrElse(index) { false }) {
                style.threadSeparator?.let { ops.addAll(it(x, y + style.lineHeight / 2, rtl, level)) }
            } else {
                text(line, x, y + cardRound(style.size), style.font, style.ink, direction, content.masks.getOrElse(index) { emptyList() })
            }
            y += style.lineHeight
        }
    }

    /** Le lien au départ de la colonne — au milieu quand la maquette centre, ce que seule une pastille montre. */
    private fun linkBlock(link: BlockLink, startX: Double, endX: Double, rtl: Boolean, column: CardColumn): CardRegion {
        val low = minOf(startX, endX)
        val high = maxOf(startX, endX) - link.block.width
        val wanted = when {
            input.decor.alignment == CardDecor.Alignment.CENTER -> column.centre - link.block.width / 2
            rtl -> high
            else -> low
        }
        val x = maxOf(low, minOf(high, wanted))
        if (link.place == CardLinkPlace.BELOW) y += link.spacing
        val region = CardRegion(CardPartId.WEB_LINK, x, y, link.block.width, link.block.height)
        ops.addAll(link.block.ops(x, y))
        y += link.block.height
        if (link.place == CardLinkPlace.ABOVE) y += link.spacing
        return region
    }

    /** La ligne du nom (et de l'heure) : au-dessus du texte, ou en signature « — Nom · 14:32 » à la fin. Rend son cadre si un nom y est. */
    private fun nameLine(part: CardPart, time: String?, from: Double, to: Double, rtl: Boolean): CardRegion? {
        val named = CardText.nonBlank(part.author)
        if (named == null && time == null) return null
        fun masks(from: Int) = listOfNotNull(part.mask?.takeIf { named != null }?.let { CardTextMask(it, from, from + named.orEmpty().length) })
        val authorFont = CardFont(CardFace.system(600), CardMetrics.AUTHOR_SIZE)
        val timeFont = CardFont(CardFace.system(500), CardMetrics.TIME_SIZE)
        val baseline = y + authorFont.size
        val atStart = if (rtl) CardAlignment.RIGHT else CardAlignment.LEFT
        val atEnd = if (rtl) CardAlignment.LEFT else CardAlignment.RIGHT
        when (input.authorPlacement) {
            CardAuthorPlacement.ABOVE -> {
                if (named != null) ops.add(CardOp.Text(named, from, baseline, authorFont, palette.authorInk, atStart, CardText.direction(named), masks = masks(0)))
                if (time != null) ops.add(CardOp.Text(time, to, baseline, timeFont, palette.quoteInk, atEnd, CardTextDirection.LTR))
            }
            CardAuthorPlacement.AFTER -> {
                val signature = listOfNotNull(named?.let { "— $it" }, time).joinToString(" · ")
                ops.add(CardOp.Text(signature, to, baseline, authorFont, palette.authorInk, atEnd, CardText.direction(signature), masks = masks(2)))
            }
        }
        val region = named?.let { CardRegion(CardPartId.AUTHOR, minOf(from, to), y, abs(to - from), CardMetrics.AUTHOR_LINE) }
        y += CardMetrics.AUTHOR_LINE + CardMetrics.AUTHOR_GAP
        return region
    }
}
