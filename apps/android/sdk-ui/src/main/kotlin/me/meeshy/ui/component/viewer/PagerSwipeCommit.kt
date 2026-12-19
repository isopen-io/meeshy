package me.meeshy.ui.component.viewer

import kotlin.math.abs

/**
 * **La loi qui décide, au relâché, sur quelle page un glissement horizontal se pose** (#21760, jumelle Android de
 * `PagerSwipeCommit.swift`, #21750).
 *
 * Le lancer par défaut du `HorizontalPager` tranche à mi-page : un doigt qui hésite au milieu du geste voit le
 * média basculer. Ici :
 * - relâché avant [DISTANCE_FRACTION] de la largeur, la page REVIENT ; au-delà, elle passe à la voisine dans le
 *   sens du doigt ;
 * - un balayage franc (au moins `flickVelocity`) passe même court, s'il va dans le sens du doigt ; une vitesse
 *   CONTRAIRE annule, même loin ;
 * - un geste ne franchit jamais plus d'une page, et reste dans la collection.
 *
 * `translation` et `velocity` suivent la convention d'iOS : une valeur négative est un doigt qui part vers la
 * gauche, donc vers la page SUIVANTE. Les unités sont libres pourvu qu'elles soient communes (pixels et
 * pixels par seconde côté Compose, [FLICK_VELOCITY_DP] converti par la densité).
 */
internal object PagerSwipeCommit {
    const val DISTANCE_FRACTION: Float = 0.6f

    /** Le `flickVelocity` d'iOS (650 pt/s), lu en dp/s. */
    const val FLICK_VELOCITY_DP: Float = 650f

    fun targetIndex(
        current: Int,
        count: Int,
        translation: Float,
        velocity: Float,
        pageWidth: Float,
        flickVelocity: Float,
    ): Int {
        if (pageWidth <= 0f || count <= 0) return current
        val step = direction(translation, velocity, pageWidth, flickVelocity)
        return (current + step).coerceIn(0, count - 1)
    }

    private fun direction(translation: Float, velocity: Float, pageWidth: Float, flickVelocity: Float): Int {
        if (translation == 0f) return 0
        val toward = if (translation < 0f) 1 else -1
        val flicks = abs(velocity) >= flickVelocity
        if (flicks && (velocity < 0f) != (translation < 0f)) return 0
        val travelledEnough = abs(translation) >= DISTANCE_FRACTION * pageWidth
        return if (flicks || travelledEnough) toward else 0
    }
}
