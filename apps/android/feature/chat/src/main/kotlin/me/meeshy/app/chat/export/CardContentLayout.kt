package me.meeshy.app.chat.export

import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.sin
import me.meeshy.sdk.model.imagine.CardFraming
import me.meeshy.sdk.model.imagine.CardKind
import me.meeshy.sdk.model.media.formatMediaDuration

/**
 * La face d'une publication PUBLIQUE que le lien désigne : ce qui en reste vrai demain, pour tout le monde. Ni heure relative, ni
 * « aimé », ni commande. [text] est celui que le Prisme sert ; [ratio] largeur / hauteur du visuel.
 */
data class CardLinkContent(
    val kind: CardKind,
    val label: String,
    val author: String,
    val text: String?,
    val ratio: Double,
    val video: CardLinkPlay? = null,
    /** Un son seul : sans visuel, il a son lecteur. */
    val sound: CardLinkPlay? = null,
    val likes: Int = 0,
    val favorites: Int = 0,
    val avatar: CardMedia? = null,
) {
    val initials: String
        get() = author.split(' ').filter { it.isNotBlank() }.take(2).joinToString("") { it.substring(0, Character.charCount(it.codePointAt(0))) }.uppercase()

    companion object {
        /** L'identifiant sous lequel l'écran remet les pixels de l'avatar. */
        const val AVATAR_ID = "meeshy.link.avatar"
    }
}

/** Ce qui se joue dans un contenu, et sa durée quand on la connaît. */
data class CardLinkPlay(val seconds: Double?)

/**
 * **LA CARTE D'UN CONTENU MEESHY, SUR UNE CARTE IMAGER** (`docs/product/imager-vue-finale.md` § 4, miroir de
 * `message-card-content-card.ts`) : la face d'une publication dans une conversation. Son visuel prend au plus 62 % de la hauteur
 * utile et rétrécit pour laisser sa place au texte ; sous [VISUAL_MIN], [block] rend `null` et l'appelant peint la carte
 * ordinaire.
 */
internal class CardContentLayout(
    private val content: CardLinkContent,
    private val image: CardMedia?,
    private val width: Double,
    private val room: Double,
    private val budget: Double,
    private val palette: CardPalette,
    private val rtl: Boolean,
    private val framing: CardFraming,
    private val measure: CardMeasure,
) {
    private val toward = if (rtl) -1 else 1
    private val atStart = if (rtl) CardAlignment.RIGHT else CardAlignment.LEFT
    private val atEnd = if (rtl) CardAlignment.LEFT else CardAlignment.RIGHT
    private val figures = listOf(CardGlyph.LIKES to content.likes, CardGlyph.FAVORITES to content.favorites).filter { it.second > 0 }

    fun block(): CardWebLinkBlock? = if (image == null) written() else pictured(image)

    private fun start(x: Double) = if (rtl) x + width - PAD else x + PAD
    private fun end(x: Double) = if (rtl) x + PAD else x + width - PAD

    private fun pictured(media: CardMedia): CardWebLinkBlock? {
        val lines = words(3)
        val below = if (lines.isEmpty()) 0.0 else 2 * PAD + lines.size * TEXT_LINE
        val picture = minOf(cardRound(width / content.ratio), cardRound(budget * VISUAL_SHARE), floor(room - below))
        if (picture < VISUAL_MIN) return null
        val foot = if (below == 0.0) RADIUS else 0.0
        val duration = formatMediaDuration(content.video?.seconds)
        return CardWebLinkBlock(width, picture + below) { x, y ->
            val bottom = y + picture
            buildList {
                add(CardOp.Panel(x, y, width, picture + below, RADIUS, palette.quotePanel))
                add(CardOp.Picture(media.copy(kind = CardMediaKind.IMAGE), x, y, width, picture, RADIUS, corners = CardCorners(RADIUS, RADIUS, foot, foot), framing = framing))
                add(CardOp.Fade(x, y, width, VEIL, CardCorners(RADIUS, RADIUS, 0.0, 0.0), shade(0.6), shade(0.0)))
                addAll(band(x, y, WHITE, ON_MEDIA, WHITE))
                if (content.video != null) {
                    add(CardOp.Dot(x + width / 2, y + picture / 2, 52.0, ON_MEDIA))
                    add(CardOp.Glyph(CardGlyph.PLAY, x + width / 2 + 4, y + picture / 2, 46.0, WHITE))
                }
                if (figures.isNotEmpty() || duration != null) {
                    add(CardOp.Fade(x, bottom - FOOT_VEIL, width, FOOT_VEIL, CardCorners(0.0, 0.0, foot, foot), shade(0.0), shade(0.55)))
                }
                addAll(stats(x, bottom - 36, WHITE))
                duration?.let { add(CardOp.Text(it, end(x), bottom - 27, FIGURE, WHITE, atEnd, CardTextDirection.LTR, pinned = true)) }
                addAll(written(lines, x, bottom + PAD))
            }
        }
    }

    private fun written(): CardWebLinkBlock? {
        val head = PAD + AVATAR + PAD
        val player = if (content.sound == null) 0.0 else PLAYER + PAD
        val foot = if (figures.isEmpty()) 0.0 else STAT + PAD
        val fits = minOf(6, floor((room - head - player - foot - PAD) / TEXT_LINE).toInt())
        if (room < head + player + foot || (content.text != null && fits < 1)) return null
        val lines = words(fits)
        val said = if (lines.isEmpty()) 0.0 else lines.size * TEXT_LINE + PAD
        return CardWebLinkBlock(width, head + said + player + foot) { x, y ->
            listOf(CardOp.Panel(x, y, width, head + said + player + foot, RADIUS, palette.quotePanel)) +
                band(x, y, palette.replyInk, palette.replyPanel, palette.replyInk) +
                written(lines, x, y + head) +
                content.sound?.let { player(it, x, y + head + said + PLAYER / 2) }.orEmpty() +
                stats(x, y + head + said + player + STAT / 2, palette.quoteInk)
        }
    }

    /** Avatar, nom et type : le bandeau du haut, sur le visuel ou sur le panneau. */
    private fun band(x: Double, y: Double, nameInk: CardColor, pill: CardColor, pillInk: CardColor): List<CardOp> {
        val start = start(x)
        val middle = y + PAD + AVATAR / 2
        val pillWidth = PILL_GLYPH + 8 + ceil(measure(content.label, PILL_FONT)) + 32
        val nameRoom = maxOf(40.0, width - 2 * PAD - AVATAR - 16 - pillWidth - 16)
        val name = CardText.truncate(CardText.wrap(content.author, nameRoom, NAME_FONT, measure), 1, nameRoom, NAME_FONT, measure).firstOrNull() ?: content.author
        val pillX = if (rtl) end(x) else end(x) - pillWidth
        val pillStart = if (rtl) pillX + pillWidth - 16 else pillX + 16
        val centre = start + toward * AVATAR / 2
        val face = when (val avatar = content.avatar) {
            null -> listOf(
                CardOp.Dot(centre, middle, AVATAR / 2, palette.accent),
                CardOp.Text(content.initials, centre, middle + 9, CardFont(CardFace.system(700), 24.0), WHITE, CardAlignment.CENTER, CardTextDirection.LTR, pinned = true),
            )
            else -> listOf(CardOp.Picture(avatar, centre - AVATAR / 2, middle - AVATAR / 2, AVATAR, AVATAR, AVATAR / 2))
        }
        return face + listOf(
            CardOp.Text(name, start + toward * (AVATAR + 16), middle + 10, NAME_FONT, nameInk, atStart, CardText.direction(name), pinned = true),
            CardOp.Panel(pillX, middle - PILL / 2, pillWidth, PILL, PILL / 2, pill),
            CardOp.Glyph(CardGlyph.of(content.kind), pillStart + toward * PILL_GLYPH / 2, middle, PILL_GLYPH, pillInk),
            CardOp.Text(content.label, pillStart + toward * (PILL_GLYPH + 8), middle + 8, PILL_FONT, pillInk, atStart, CardText.direction(content.label), pinned = true),
        )
    }

    /** ♥ et favoris, chiffres seuls. */
    private fun stats(x: Double, middle: Double, ink: CardColor): List<CardOp> {
        val offsets = figures.runningFold(0.0) { offset, (_, value) -> offset + STAT + 10 + ceil(measure(value.toString(), FIGURE)) + 28 }
        return figures.flatMapIndexed { index, (glyph, value) ->
            val from = start(x) + toward * offsets[index]
            listOf(
                CardOp.Glyph(glyph, from + toward * STAT / 2, middle, STAT, ink),
                CardOp.Text(value.toString(), from + toward * (STAT + 10), middle + 9, FIGURE, ink, atStart, CardTextDirection.LTR, pinned = true),
            )
        }
    }

    private fun player(sound: CardLinkPlay, x: Double, middle: Double): List<CardOp> {
        val disc = start(x) + toward * PLAYER / 2
        val from = minOf(start(x) + toward * (PLAYER + 20), end(x) - toward * 110)
        val step = (width - 2 * PAD - PLAYER - 20 - 110) / PEAKS.size
        val bars = PEAKS.mapIndexed { index, peak ->
            CardOp.Bar(from + step * index + step * 0.2, middle - peak * 28, step * 0.6, peak * 56, step * 0.3, palette.replyInk)
        }
        return listOf(CardOp.Dot(disc, middle, PLAYER / 2, palette.accent), CardOp.Glyph(CardGlyph.PLAY, disc + 3, middle, 36.0, WHITE)) + bars +
            listOfNotNull(
                formatMediaDuration(sound.seconds)?.let {
                    CardOp.Text(it, end(x), middle + 9, CardFont(CardFace.system(600), 26.0), palette.replyInk, atEnd, CardTextDirection.LTR, pinned = true)
                },
            )
    }

    private fun words(count: Int): List<String> {
        val room = width - 2 * PAD
        val text = content.text?.takeIf { count > 0 } ?: return emptyList()
        return CardText.truncate(CardText.wrap(text, room, TEXT_FONT, measure), count, room, TEXT_FONT, measure)
    }

    private fun written(lines: List<String>, x: Double, y: Double): List<CardOp> = lines.mapIndexed { index, line ->
        CardOp.Text(line, start(x), y + index * TEXT_LINE + TEXT_FONT.size, TEXT_FONT, palette.replyInk, atStart, CardText.direction(line), pinned = true)
    }

    private fun shade(alpha: Double) = CardColor.rgba(0, 0, 0, alpha)

    companion object {
        const val VISUAL_MIN = 320.0
        const val VISUAL_SHARE = 0.62
        private const val RADIUS = 32.0
        private const val PAD = 28.0
        private const val AVATAR = 56.0
        private const val VEIL = 128.0
        private const val FOOT_VEIL = 100.0
        private const val TEXT_LINE = 42.0
        private const val PILL = 40.0
        private const val PILL_GLYPH = 22.0
        private const val PLAYER = 88.0
        private const val STAT = 26.0
        private val WHITE = CardColor.hex("#FFFFFF")
        private val ON_MEDIA = CardColor.rgba(0, 0, 0, 0.38)
        private val TEXT_FONT = CardFont(CardFace.system(500), 30.0)
        private val NAME_FONT = CardFont(CardFace.system(600), 28.0)
        private val PILL_FONT = CardFont(CardFace.system(600), 22.0)
        private val FIGURE = CardFont(CardFace.system(600), 24.0)
        private val PEAKS = List(32) { 0.3 + 0.7 * abs(sin(it * 1.7) * cos(it * 0.6)) }
    }
}
