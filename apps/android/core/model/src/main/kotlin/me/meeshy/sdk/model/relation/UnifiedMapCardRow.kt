package me.meeshy.sdk.model.relation

import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

/** La géométrie d'une rangée de fiches : toutes de même largeur, centrées, les voisines dépassant des bords. */
public data class UnifiedMapCardRowMetrics(val cardWidth: Double, val spacing: Double, val inset: Double) {
    public val stride: Double get() = cardWidth + spacing
}

/**
 * LA RANGÉE DE FICHES (#22647), iso `UnifiedMapCardRow` (iOS, vues A2 et A3), en règles pures : sa géométrie, la fiche qui
 * s'arrête au centre, le montage paresseux et le geste qui désélectionne. L'écran ne fait que les projeter.
 */
public object UnifiedMapCardRow {
    public const val SPACING: Double = 12.0

    /** Ce qui dépasse d'une voisine, de chaque côté. */
    public const val PEEK: Double = 28.0
    public const val MAXIMUM_CARD_WIDTH: Double = 420.0

    /** Les voisines montées de part et d'autre de la fiche centrée. */
    public const val MOUNTED_NEIGHBORS: Int = 1
    public const val DISMISS_DISTANCE: Double = 60.0

    public fun metrics(containerWidth: Double): UnifiedMapCardRowMetrics {
        val available = max(0.0, containerWidth - 2 * (PEEK + SPACING))
        val cardWidth = min(MAXIMUM_CARD_WIDTH, available)
        return UnifiedMapCardRowMetrics(cardWidth = cardWidth, spacing = SPACING, inset = max(0.0, (containerWidth - cardWidth) / 2))
    }

    /** La fiche la plus proche du centre ; un rebond en bout de rangée reste sur la fiche du bout. `null` sans fiche. */
    public fun settledIndex(scrolled: Double, metrics: UnifiedMapCardRowMetrics, count: Int): Int? {
        if (count <= 0) return null
        if (metrics.stride <= 0 || !scrolled.isFinite()) return 0
        val nearest = floor(scrolled / metrics.stride + 0.5).toInt()
        return nearest.coerceIn(0, count - 1)
    }

    public fun settledId(scrolled: Double, metrics: UnifiedMapCardRowMetrics, rail: List<String>): String? =
        settledIndex(scrolled, metrics, rail.size)?.let(rail::get)

    /** La place de la personne choisie dans la rangée ; hors du rail (ou personne), la première. */
    public fun index(of: String?, rail: List<String>): Int = of?.let(rail::indexOf)?.takeIf { it >= 0 } ?: 0

    /** Les fiches montées : la centrée et ses voisines. Une personne choisie hors du rail (ou personne) : le début. */
    public fun mounted(around: String?, rail: List<String>): Set<String> {
        if (rail.isEmpty()) return emptySet()
        val center = index(around, rail)
        val lower = max(0, center - MOUNTED_NEIGHBORS)
        val upper = min(rail.size - 1, center + MOUNTED_NEIGHBORS)
        return rail.subList(lower, upper + 1).toSet()
    }

    /** Tirer les fiches vers le bas désélectionne : un geste surtout vertical, vers le bas, assez long. */
    public fun dismisses(translationX: Double, translationY: Double): Boolean =
        translationY >= DISMISS_DISTANCE && translationY > abs(translationX)
}
