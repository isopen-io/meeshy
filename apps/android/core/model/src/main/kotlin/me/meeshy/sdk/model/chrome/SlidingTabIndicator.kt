package me.meeshy.sdk.model.chrome

/**
 * Le trait unique qui GLISSE sous une rangée d'onglets de largeurs égales : sa largeur est celle d'un onglet, son
 * départ celui de l'onglet choisi, mesuré depuis le bord GAUCHE de la rangée — d'où le miroir en lecture de droite
 * à gauche, où le premier onglet est à droite. Fractions de la largeur de la rangée, l'écran les multiplie.
 */
public object SlidingTabIndicator {

    public fun widthFraction(count: Int): Float = if (count <= 0) 0f else 1f / count

    public fun startFraction(index: Int, count: Int, isRtl: Boolean): Float {
        if (count <= 0) return 0f
        val clamped = index.coerceIn(0, count - 1)
        val slot = if (isRtl) count - 1 - clamped else clamped
        return slot.toFloat() / count
    }
}
