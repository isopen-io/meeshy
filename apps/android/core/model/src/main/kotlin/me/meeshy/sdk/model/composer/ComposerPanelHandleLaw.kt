package me.meeshy.sdk.model.composer

import kotlin.math.max
import kotlin.math.min

/** Passage de relais du panneau vers la photothèque complète — miroir d'iOS `ComposerLibraryHandoff`. */
object ComposerLibraryHandoff {
    const val EXPAND_DELAY_MS: Long = 200L
    const val EXPAND_LIFT_DP: Float = 140f
    const val MAX_HEIGHT_RATIO: Float = 0.72f

    /** Jamais sous la hauteur au repos : l'étirement ne se retourne pas en rétrécissement. */
    fun expandedHeight(restingDp: Float, windowHeightDp: Float): Float =
        max(restingDp, min(restingDp + EXPAND_LIFT_DP, windowHeightDp * MAX_HEIGHT_RATIO))
}

/** Cascade d'apparition des tuiles du carrousel : 0,04 s par rang, aucune en mouvement réduit. */
object ComposerTileCascade {
    const val STEP_MS: Int = 40

    fun delayMs(index: Int, reduceMotion: Boolean): Int =
        if (reduceMotion) 0 else STEP_MS * index.coerceAtLeast(0)
}
