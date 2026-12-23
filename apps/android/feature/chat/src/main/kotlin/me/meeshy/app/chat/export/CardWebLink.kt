package me.meeshy.app.chat.export

import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.pow
import me.meeshy.sdk.model.imagine.CardFraming
import me.meeshy.sdk.model.imagine.CardLinkForm
import me.meeshy.sdk.model.imagine.CardLinkPlace
import me.meeshy.sdk.model.imagine.ImagerLink
import me.meeshy.sdk.model.imagine.ImagerLinkFace

/** Ce que l'aperçu d'une adresse sait en dire ; [image] porte l'identifiant sous lequel l'écran remet ses pixels. */
data class CardLinkPreview(
    val title: String?,
    val description: String?,
    val image: CardMedia?,
    /** Le lien désigne un contenu Meeshy public : sa face, telle qu'une conversation la montre. */
    val content: CardLinkContent? = null,
)

/** L'adresse que la carte peint À PART du texte (jamais [CardLinkForm.TEXT]) — à ne pas confondre avec la liaison, [CardLinkId]. */
data class CardWebLink(val form: CardLinkForm, val place: CardLinkPlace, val link: ImagerLink, val preview: CardLinkPreview?) {
    val face: ImagerLinkFace get() = link.face(preview?.title, preview?.description)

    companion object {
        /** L'identifiant sous lequel l'écran remet les pixels de l'image d'aperçu, et son cadrage. */
        const val MEDIA_ID = "meeshy.link"
    }
}

/** Le bloc d'un lien, mesuré : ses opérations se posent par son coin haut gauche. */
internal class CardWebLinkBlock(val width: Double, val height: Double, val ops: (x: Double, y: Double) -> List<CardOp>)

/**
 * **LE BLOC D'UN LIEN SUR UNE CARTE** (#25964) — loi pure, contrat `docs/product/imager-vue-finale.md` § 4, miroir de
 * `message-card-link-block.ts` : contenu Meeshy, pastille, carte ou bannière, dans la colonne de la réponse. Le lien « en fond » donne son
 * image à toute la carte et laisse sa pastille ici.
 *
 * LE BLOC TIENT DANS LA PLACE QU'ON LUI LAISSE ([room]) : l'image d'un contenu ou d'une bannière rétrécit d'abord, puis cède à la
 * carte, et la carte à la pastille. Le texte de la réponse n'est jamais poussé hors de la carte.
 */
internal class CardWebLinkLayout(
    private val link: CardWebLink,
    private val width: Double,
    private val room: Double,
    private val budget: Double,
    private val palette: CardPalette,
    private val rtl: Boolean,
    private val framing: CardFraming,
    private val measure: CardMeasure,
) {
    private val face = link.face
    private val image = link.preview?.image

    fun block(): CardWebLinkBlock {
        if (link.form == CardLinkForm.CHIP || link.form == CardLinkForm.BACKDROP) return chip()
        val wanted = when (link.form) {
            CardLinkForm.CONTENT -> content()
            CardLinkForm.BANNER -> banner()
            else -> null
        }
        return wanted ?: if (room >= CARD_HEIGHT) card() else chip()
    }

    private fun content(): CardWebLinkBlock? =
        link.preview?.content?.let { CardContentLayout(it, image, width, room, budget, palette, rtl, framing, measure).block() }

    private fun chip(): CardWebLinkBlock {
        val font = CardFont(CardFace.system(600), 30.0)
        val chrome = 2 * PAD + CHIP_GLYPH + CHIP_GAP
        val label = if (face.title == face.host) link.link.address else face.title
        val text = fitted(label, 1, width - chrome, font).firstOrNull() ?: label
        val wide = minOf(width, ceil(measure(text, font)) + chrome)
        return CardWebLinkBlock(wide, CHIP_HEIGHT) { x, y ->
            val toward = if (rtl) -1 else 1
            val start = if (rtl) x + wide - PAD else x + PAD
            listOf(
                CardOp.Panel(x, y, wide, CHIP_HEIGHT, CHIP_HEIGHT / 2, palette.quotePanel),
                CardOp.Chain(start + toward * CHIP_GLYPH / 2, y + CHIP_HEIGHT / 2, CHIP_GLYPH, palette.accent),
            ) + written(listOf(Line(text, font, CHIP_HEIGHT, palette.replyInk)), start + toward * (CHIP_GLYPH + CHIP_GAP), y)
        }
    }

    private fun card(): CardWebLinkBlock {
        val room = width - CARD_HEIGHT - 2 * PAD
        val lines = lines(face.title, 2, room, 34.0, 700, 44.0, palette.replyInk) +
            lines(face.detail, 1, room, 26.0, 400, 36.0, palette.quoteInk) +
            lines(face.writtenHost, 1, room, 26.0, 600, 36.0, palette.quoteInk)
        val corners = if (rtl) CardCorners(0.0, RADIUS, RADIUS, 0.0) else CardCorners(RADIUS, 0.0, 0.0, RADIUS)
        return CardWebLinkBlock(width, CARD_HEIGHT) { x, y ->
            val lead = if (rtl) x + width - CARD_HEIGHT else x
            listOf(CardOp.Panel(x, y, width, CARD_HEIGHT, RADIUS, palette.quotePanel)) +
                visual(lead, y, corners) +
                written(lines, if (rtl) lead - PAD else lead + CARD_HEIGHT + PAD, y + (CARD_HEIGHT - lines.sumOf { it.height }) / 2)
        }
    }

    /** Le carré de tête : l'image d'aperçu, sinon l'initiale de l'hôte sur l'accent. */
    private fun visual(x: Double, y: Double, corners: CardCorners): List<CardOp> = when (image) {
        null -> listOf(
            CardOp.Panel(x, y, CARD_HEIGHT, CARD_HEIGHT, RADIUS, palette.accent, corners),
            CardOp.Text(
                face.monogram, x + CARD_HEIGHT / 2, y + CARD_HEIGHT / 2 + 26, CardFont(CardFace.system(800), 72.0), palette.accent.legibleInk(),
                CardAlignment.CENTER, CardTextDirection.LTR, pinned = true,
            ),
        )
        else -> listOf(CardOp.Picture(image, x, y, CARD_HEIGHT, CARD_HEIGHT, RADIUS, corners = corners, framing = framing))
    }

    /** La bannière — `null` quand il n'y a pas d'image, ou pas la place d'en montrer une. */
    private fun banner(): CardWebLinkBlock? {
        val media = image ?: return null
        val textWidth = width - 2 * PAD
        val lines = lines(face.writtenHost, 1, textWidth, 26.0, 600, 38.0, palette.quoteInk) +
            lines(face.title, 2, textWidth, 36.0, 700, 46.0, palette.replyInk) +
            lines(face.detail, 2, textWidth, 28.0, 400, 38.0, palette.quoteInk)
        val below = lines.sumOf { it.height } + 2 * PAD
        val picture = minOf(cardRound(width * BANNER_RATIO), cardRound(budget * BANNER_SHARE), floor(room - below))
        if (picture < BANNER_IMAGE_MIN) return null
        return CardWebLinkBlock(width, picture + below) { x, y ->
            listOf(
                CardOp.Panel(x, y, width, picture + below, RADIUS, palette.quotePanel),
                CardOp.Picture(media, x, y, width, picture, RADIUS, corners = CardCorners(RADIUS, RADIUS, 0.0, 0.0), framing = framing),
            ) + written(lines, if (rtl) x + width - PAD else x + PAD, y + picture + PAD)
        }
    }

    private class Line(val text: String, val font: CardFont, val height: Double, val color: CardColor)

    private fun lines(text: String?, count: Int, room: Double, size: Double, weight: Int, height: Double, color: CardColor): List<Line> {
        val font = CardFont(CardFace.system(weight), size)
        return text?.let { fitted(it, count, room, font).map { line -> Line(line, font, height, color) } }.orEmpty()
    }

    private fun fitted(text: String, count: Int, room: Double, font: CardFont): List<String> =
        CardText.truncate(CardText.wrap(text, room, font, measure), count, room, font, measure)

    private fun written(lines: List<Line>, x: Double, y: Double): List<CardOp> {
        val tops = lines.runningFold(y) { top, line -> top + line.height }
        return lines.mapIndexed { index, line ->
            CardOp.Text(
                line.text, x, tops[index] + cardRound((line.height + line.font.size * 0.72) / 2), line.font, line.color,
                if (rtl) CardAlignment.RIGHT else CardAlignment.LEFT, CardText.direction(line.text), pinned = true,
            )
        }
    }

    companion object {
        /** L'espace entre le bloc et le texte de la réponse. */
        const val GAP = 28.0
        const val CHIP_HEIGHT = 76.0
        const val CARD_HEIGHT = 184.0
        private const val CHIP_GLYPH = 34.0
        private const val CHIP_GAP = 16.0
        private const val PAD = 28.0
        private const val RADIUS = 32.0
        private const val BANNER_RATIO = 0.525
        private const val BANNER_SHARE = 0.42
        private const val BANNER_IMAGE_MIN = 120.0
    }
}

/** L'encre qui se lit SUR cette couleur : sombre sur un accent clair, blanche sinon. */
internal fun CardColor.legibleInk(): CardColor {
    fun channel(value: Double) = if (value <= 0.03928) value / 12.92 else ((value + 0.055) / 1.055).pow(2.4)
    val luminance = 0.2126 * channel(red) + 0.7152 * channel(green) + 0.0722 * channel(blue)
    return CardColor.hex(if (luminance > 0.4) "#0F172A" else "#FFFFFF")
}
