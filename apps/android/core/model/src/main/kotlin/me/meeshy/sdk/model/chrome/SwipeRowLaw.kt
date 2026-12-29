package me.meeshy.sdk.model.chrome

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/** Cadre d'une rangee dans la fenetre, en pixels : sert a decider si un toucher tombe hors de la ligne ouverte. */
public data class SwipeRowFrame(
    val left: Float,
    val top: Float,
    val right: Float,
    val bottom: Float,
) {
    public fun contains(x: Float, y: Float): Boolean = x >= left && x < right && y >= top && y < bottom
}

/** Le bord dont l'action partirait au lacher (#26085). */
public enum class SwipeRowEdge { LEADING, TRAILING }

/**
 * Loi des rangees glissantes (iOS `SwipeableRow` + `SwipeRowRules`), en dp. Convention : un decalage
 * POSITIF revele les actions de debut de ligne (leading), un decalage NEGATIF celles de fin (trailing),
 * dans le sens de lecture — l'ecran applique l'inversion RTL.
 */
public object SwipeRowLaw {
    public const val MAX_ACTIONS_PER_SIDE: Int = 3
    public const val ACTION_WIDTH_DP: Float = 76f

    /** Ce que la ligne cede au plus, passe ses boutons, si loin que tire le doigt (#26778, iOS `SwipeRowRules`). */
    public const val STRETCH_LIMIT_DP: Float = 48f

    /** La part du doigt suivie au premier point passe les boutons ; elle ne fait que baisser ensuite. */
    public const val STRETCH_STIFFNESS: Float = 0.3f
    public const val SNAP_THRESHOLD: Float = 0.35f
    public const val SNAP_VELOCITY: Float = 450f
    public const val MINIMUM_DISTANCE_DP: Float = 22f
    public const val CELL_MIN_SCALE: Float = 0.4f

    /** Balayage complet (#26085), memes valeurs qu'iOS `SwipeRowRules`. */
    public const val FULL_SWIPE_MARGIN_DP: Float = 56f
    public const val FULL_SWIPE_FRACTION: Float = 0.5f
    public const val FULL_SWIPE_CAP_DP: Float = 280f

    private const val OPEN_MIN_TRANSLATION = 20f
    private const val CLOSE_MIN_TRANSLATION = 10f

    public fun <T> capped(actions: List<T>): List<T> = actions.take(MAX_ACTIONS_PER_SIDE)

    /**
     * Decalage visuel : la ligne suit le doigt jusqu'au dernier bouton, puis freine de plus en plus sans jamais atteindre
     * [STRETCH_LIMIT_DP]. Un cote sans action freine des le premier point. Le balayage complet s'arme a la distance du
     * DOIGT ([armedEdge]), jamais a celle de la ligne freinee.
     */
    public fun effectiveOffset(openOffset: Float, drag: Float, leadingWidth: Float, trailingWidth: Float): Float {
        val position = openOffset + drag
        val zone = if (position > 0f) leadingWidth else trailingWidth
        val excess = abs(position) - zone
        if (excess <= 0f) return position
        val stretch = STRETCH_LIMIT_DP * (1f - 1f / (excess * STRETCH_STIFFNESS / STRETCH_LIMIT_DP + 1f))
        return if (position > 0f) zone + stretch else -(zone + stretch)
    }

    /** La distance qui arme l'action du bord : la moitie de la ligne, plafonnee, toujours au-dela des boutons. */
    public fun fullSwipeDistance(zone: Float, rowWidth: Float): Float =
        max(zone + FULL_SWIPE_MARGIN_DP, min(rowWidth * FULL_SWIPE_FRACTION, FULL_SWIPE_CAP_DP))

    /** Le bord arme a [position]. Seule la DISTANCE arme : un jet rapide ne declenche jamais. */
    public fun armedEdge(position: Float, leadingWidth: Float, trailingWidth: Float, rowWidth: Float): SwipeRowEdge? {
        val zone = if (position > 0f) leadingWidth else trailingWidth
        if (zone <= 0f || abs(position) < fullSwipeDistance(zone, rowWidth)) return null
        return if (position > 0f) SwipeRowEdge.LEADING else SwipeRowEdge.TRAILING
    }

    /**
     * Largeur de la cellule de rang [index] (0 = au bord) : au-dela de la zone, l'action du bord prend SEULE
     * la largeur en plus ; [collapse] (0..1) replie les autres dans la sienne quand le seuil est franchi.
     */
    public fun cellWidth(index: Int, count: Int, reveal: Float, collapse: Float): Float {
        if (index > 0) return ACTION_WIDTH_DP * (1f - collapse)
        val stretch = max(0f, reveal - count * ACTION_WIDTH_DP)
        return ACTION_WIDTH_DP + stretch + (count - 1) * ACTION_WIDTH_DP * collapse
    }

    /** Position d'arret au relacher : `0` ferme, `leadingWidth` ou `-trailingWidth` ouvert. */
    public fun resolveRelease(
        openOffset: Float,
        translation: Float,
        velocity: Float,
        leadingWidth: Float,
        trailingWidth: Float,
    ): Float = when {
        openOffset == 0f -> when {
            leadingWidth > 0f && (translation > leadingWidth * SNAP_THRESHOLD ||
                (translation > OPEN_MIN_TRANSLATION && velocity > SNAP_VELOCITY)) -> leadingWidth
            trailingWidth > 0f && (translation < -trailingWidth * SNAP_THRESHOLD ||
                (translation < -OPEN_MIN_TRANSLATION && velocity < -SNAP_VELOCITY)) -> -trailingWidth
            else -> 0f
        }
        openOffset > 0f ->
            if (translation < -leadingWidth * SNAP_THRESHOLD ||
                (translation < -CLOSE_MIN_TRANSLATION && velocity < -SNAP_VELOCITY)
            ) 0f else openOffset
        else ->
            if (translation > trailingWidth * SNAP_THRESHOLD ||
                (translation > CLOSE_MIN_TRANSLATION && velocity > SNAP_VELOCITY)
            ) 0f else openOffset
    }

    /** Progression 0..1 de la cellule de rang [index] (0 = la plus proche du bord) pour une revelation donnee. */
    public fun cellProgress(reveal: Float, index: Int): Float =
        min(max(0f, reveal - index * ACTION_WIDTH_DP) / ACTION_WIDTH_DP, 1f)

    public fun cellScale(progress: Float): Float = CELL_MIN_SCALE + (1f - CELL_MIN_SCALE) * progress

    public fun cellOpacity(progress: Float): Float = min(progress * 2.5f, 1f)

    /** Progression globale 0..1 exposee au contenu de la rangee. */
    public fun swipeProgress(effectiveOffset: Float, leadingWidth: Float, trailingWidth: Float): Float =
        min(abs(effectiveOffset) / max(max(leadingWidth, trailingWidth), 1f), 1f)

    /** Un toucher referme la ligne ouverte des qu'il tombe hors d'elle ; un cadre non mesure referme. */
    public fun closesOpenRow(x: Float, y: Float, openRowFrame: SwipeRowFrame?): Boolean =
        openRowFrame == null || !openRowFrame.contains(x, y)
}
