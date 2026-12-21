package me.meeshy.sdk.model.chrome

import kotlin.math.roundToInt

/**
 * Le nombre qu'affiche un compteur qui roule de [from] vers [to] sur un ressort : la valeur animée arrondie, BORNÉE à
 * l'intervalle parcouru, pour qu'aucun dépassement du ressort ne montre un nombre qui n'a jamais été vrai.
 */
public object RollingCount {

    public fun shown(animated: Float, from: Int, to: Int): Int =
        animated.roundToInt().coerceIn(minOf(from, to), maxOf(from, to))
}
