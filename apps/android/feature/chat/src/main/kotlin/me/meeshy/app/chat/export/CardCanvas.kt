package me.meeshy.app.chat.export

import kotlin.math.floor

/** Les mesures d'une carte, en pixels de la carte. */
internal object CardMetrics {
    const val PAD_X = 96.0
    const val QUOTE_INDENT = 40.0
    const val BAR_WIDTH = 6.0
    const val AUTHOR_SIZE = 30.0
    const val AUTHOR_LINE = 44.0
    const val AUTHOR_GAP = 14.0
    const val TIME_SIZE = 26.0
    const val TITLE_SIZE = 34.0
    const val TITLE_LINE = 46.0
    const val DATE_SIZE = 26.0
    const val DATE_LINE = 38.0
    const val HEADER_GAP = 56.0
    const val REPLY_START = 68.0
    const val REPLY_FLOOR = 36.0
    const val QUOTE_START = 40.0
    const val QUOTE_FLOOR = 26.0
    const val REPLY_LEADING = 1.3
    const val QUOTE_LEADING = 1.38
    const val SHRINK = 0.92
    const val BUBBLE_OFFSET = 72.0
    const val BUBBLE_PAD_X = 40.0
    const val BUBBLE_PAD_Y = 34.0
    const val BUBBLE_RADIUS = 36.0

    /** La colonne d'un en-tête debout, et l'espace qui la sépare du texte. */
    const val GUTTER = 84.0
    const val GUTTER_GAP = 28.0

    /** La place minimale du texte, à son plancher : ce que ni les médias ni un lien ne prennent. */
    const val MINIMUM_QUOTE_LINES = 2
    const val MINIMUM_REPLY_LINES = 1

    fun replyLineHeight(size: Double) = cardRound(size * REPLY_LEADING)
    fun quoteLineHeight(size: Double) = cardRound(size * QUOTE_LEADING)
}

/** JS `Math.round` — la moitié monte, comme sur le web et iOS. */
internal fun cardRound(value: Double): Double = floor(value + 0.5)

/**
 * LA TOILE d'une carte (miroir de `MessageCardCanvas`) : sa largeur, ses marges, la colonne d'un en-tête debout, et la hauteur
 * qu'un contenu y prend. [unbounded] : une carte sans plafond, que la vidéo fait défiler sous la fenêtre de son format.
 */
internal class CardCanvas(private val aspect: CardAspect, verticalHeader: Boolean, val unbounded: Boolean) {
    val width = aspect.width
    val padX = if (aspect == CardAspect.LANDSCAPE) 140.0 else CardMetrics.PAD_X
    val padY = when (aspect) {
        CardAspect.AUTO, CardAspect.STORY -> 136.0
        CardAspect.PORTRAIT -> 120.0
        CardAspect.SQUARE -> 104.0
        CardAspect.LANDSCAPE -> 88.0
    }
    val left = padX + if (verticalHeader) CardMetrics.GUTTER + CardMetrics.GUTTER_GAP else 0.0
    val right = width - padX
    val textWidth = right - left
    val viewportHeight = aspect.fixedHeight ?: CardLayout.MAX_HEIGHT
    private val maxHeight = if (unbounded) CardLayout.SCROLL_MAX_HEIGHT else viewportHeight
    val budget = maxHeight - 2 * padY

    /** La place des médias et d'un lien : celle du format, même quand le texte, lui, défile. */
    val mediaBudget = viewportHeight - 2 * padY

    fun heightFor(content: Double, truncated: Boolean): Double {
        val natural = 2 * padY + content
        return when {
            unbounded -> if (truncated) maxHeight else minOf(maxHeight, maxOf(viewportHeight, natural))
            aspect.fixedHeight != null -> aspect.fixedHeight
            truncated -> CardLayout.MAX_HEIGHT
            else -> minOf(CardLayout.MAX_HEIGHT, maxOf(CardLayout.MIN_HEIGHT, natural))
        }
    }

    /** Un texte court flotte au milieu de l'espace libre, jamais collé en haut. */
    fun topFor(content: Double, height: Double): Double = padY + maxOf(0.0, floor((height - 2 * padY - content) / 2))
}
