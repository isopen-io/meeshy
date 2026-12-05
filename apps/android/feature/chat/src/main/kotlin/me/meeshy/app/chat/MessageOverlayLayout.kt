package me.meeshy.app.chat

/**
 * An axis-aligned rectangle in a single linear unit (the caller keeps px **or**
 * dp consistent across every input). Used both for the source message-bubble
 * frame fed into [MessageOverlayLayout] and the scaled preview it returns.
 */
data class OverlayRect(
    val left: Float,
    val top: Float,
    val width: Float,
    val height: Float,
) {
    val right: Float get() = left + width
    val bottom: Float get() = top + height
    val centerX: Float get() = left + width / 2f
    val centerY: Float get() = top + height / 2f
}

/** A single anchor point (center of the emoji bar / action menu). */
data class OverlayPoint(val x: Float, val y: Float)

/**
 * La géométrie résolue de la surcouche d'appui long : la barre de réactions en haut, la bulle mise en avant au milieu,
 * le menu d'actions dessous.
 *
 * @property scale l'échelle uniforme de la bulle, dans `[PREVIEW_SCALE_FLOOR, 1]`.
 * @property preview le cadre VISIBLE de la bulle mise en avant, ancré au bord de sa bulle source.
 * @property scrollsInternally la bulle réduite dépasse encore sa place : elle défile dans son cadre.
 * @property emojiBar le centre de la barre de réactions, `null` quand la loi n'ouvre pas la réaction.
 * @property actionMenu le centre du menu d'actions.
 */
data class MessageOverlayCluster(
    val scale: Float,
    val preview: OverlayRect,
    val scrollsInternally: Boolean,
    val emojiBar: OverlayPoint?,
    val actionMenu: OverlayPoint,
)

/**
 * La loi pure de la surcouche d'appui long, miroir de iOS `MessageOverlayMenu` (#21925) et de son
 * `MessageOverlayPreviewFit` : `[barre de 52] · 12 · [bulle] · 6 · [menu]`, la bulle à l'échelle 1 qui ne se réduit
 * que si elle ne tient pas avec son chrome, jamais sous 60 % — au-delà elle défile dans son cadre. Le cluster part de
 * la cellule et remonte quand elle est trop basse : c'est lui qui bouge, jamais la liste.
 *
 * Toutes les valeurs sont en dp, comme les points d'iOS. Aucune dépendance Android : couverte en JVM par
 * [MessageOverlayLayoutTest].
 */
object MessageOverlayLayout {
    const val EMOJI_BAR_HEIGHT = 52f
    const val EMOJI_GAP = 12f
    const val MENU_GAP = 6f
    const val SIDE_PADDING = 16f
    const val PREVIEW_SCALE_FLOOR = 0.6f
    const val MIN_PREVIEW_ROOM = 60f
    const val MIN_AVAILABLE = 160f
    private const val EDGE_INSET = 12f

    /** iOS `emojiBandReferenceWidth × emojiBandLengthFactor`. */
    private const val EMOJI_BAND_WIDTH = 280f * 1.4f

    /** iOS `LongPressPeekWidth` : la largeur entre deux marges de 12, plafonnée à 560, à 80 %. */
    private const val MENU_SIDE_MARGIN = 12f
    private const val MENU_MAX_WIDTH = 560f
    private const val MENU_FOOTPRINT = 0.8f

    fun menuWidth(screenWidth: Float): Float =
        maxOf(0f, minOf(MENU_MAX_WIDTH, screenWidth - 2f * MENU_SIDE_MARGIN)) * MENU_FOOTPRINT

    fun emojiBarWidth(screenWidth: Float): Float = minOf(EMOJI_BAND_WIDTH, maxOf(0f, screenWidth - 2f * SIDE_PADDING))

    /** La hauteur au-delà de laquelle le menu défile, pour laisser à la bulle sa place minimale. */
    fun menuMaxHeight(screenHeight: Float, safeTop: Float, safeBottom: Float, showsEmojiBar: Boolean): Float =
        maxOf(0f, available(screenHeight, safeTop, safeBottom) - emojiChrome(showsEmojiBar) - MENU_GAP - MIN_PREVIEW_ROOM)

    fun compute(
        bubble: OverlayRect,
        screenWidth: Float,
        screenHeight: Float,
        safeTop: Float,
        safeBottom: Float,
        menuHeight: Float,
        isOutgoing: Boolean,
        showsEmojiBar: Boolean = true,
    ): MessageOverlayCluster {
        val availTop = safeTop + EDGE_INSET
        val availBottom = screenHeight - safeBottom - EDGE_INSET
        val emojiChrome = emojiChrome(showsEmojiBar)
        val room = maxOf(MIN_PREVIEW_ROOM, available(screenHeight, safeTop, safeBottom) - emojiChrome - MENU_GAP - menuHeight)
        val natural = maxOf(1f, bubble.height)
        val scale = maxOf(PREVIEW_SCALE_FLOOR, minOf(1f, room / natural))
        val scaled = natural * scale
        val previewH = minOf(scaled, room)
        val previewW = bubble.width * scale
        val clusterH = emojiChrome + previewH + MENU_GAP + menuHeight

        val anchorX = if (isOutgoing) bubble.right - previewW / 2f else bubble.left + previewW / 2f
        val desiredTop = bubble.top - emojiChrome
        val clusterTop = maxOf(availTop, minOf(desiredTop, availBottom - clusterH))
        val previewTop = clusterTop + emojiChrome

        return MessageOverlayCluster(
            scale = scale,
            preview = OverlayRect(left = anchorX - previewW / 2f, top = previewTop, width = previewW, height = previewH),
            scrollsInternally = scaled > room + 0.5f,
            emojiBar = if (showsEmojiBar) {
                OverlayPoint(x = clampX(anchorX, screenWidth, emojiBarWidth(screenWidth)), y = clusterTop + EMOJI_BAR_HEIGHT / 2f)
            } else {
                null
            },
            actionMenu = OverlayPoint(
                x = clampX(anchorX, screenWidth, menuWidth(screenWidth)),
                y = previewTop + previewH + MENU_GAP + menuHeight / 2f,
            ),
        )
    }

    private fun emojiChrome(showsEmojiBar: Boolean): Float = if (showsEmojiBar) EMOJI_BAR_HEIGHT + EMOJI_GAP else 0f

    private fun available(screenHeight: Float, safeTop: Float, safeBottom: Float): Float =
        maxOf(MIN_AVAILABLE, (screenHeight - safeBottom - EDGE_INSET) - (safeTop + EDGE_INSET))

    private fun clampX(anchorX: Float, screenWidth: Float, elementWidth: Float): Float {
        val half = elementWidth / 2f
        return maxOf(SIDE_PADDING + half, minOf(screenWidth - SIDE_PADDING - half, anchorX))
    }
}
