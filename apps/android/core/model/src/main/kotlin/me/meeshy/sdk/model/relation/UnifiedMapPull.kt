package me.meeshy.sdk.model.relation

import kotlin.math.abs

/**
 * UN GLISSEMENT QUI SUIT LE DOIGT (#22683), iso `UnifiedMapPull` (iOS, `apps/ios/CLAUDE.md` « Les gestes de glissement
 * sont PROGRESSIFS ») : ce qu'on tire bouge pendant le geste, et relâché avant les trois quarts de sa course il revient
 * sans effet. Seul un geste surtout vertical tire : un balayage horizontal appartient à la rangée de fiches.
 */
public object UnifiedMapPull {
    public const val TRAVEL: Double = 80.0
    public const val COMMIT_SHARE: Double = 0.75

    /** Le décalage vers le bas que le doigt donne ; vers le haut ou de côté, rien. */
    public fun offset(translationX: Double, translationY: Double): Double =
        if (translationY > 0 && translationY > abs(translationX)) translationY else 0.0

    public fun progress(offset: Double): Double = (offset / TRAVEL).coerceIn(0.0, 1.0)

    public fun commits(offset: Double): Boolean = offset >= TRAVEL * COMMIT_SHARE
}

/**
 * LE CLAVIER DE LA CARTE (#22683), iso `UnifiedMapKeys` (iOS, #22642, planche « Grand écran ») : Ctrl+1 densité, Ctrl+2
 * épingles, Ctrl+3 liste (⌘ sur iOS) ; ↑ et ↓ passent à la personne voisine du rail.
 */
public object UnifiedMapKeys {
    public enum class Arrow { UP, DOWN }

    public fun mode(digit: Int): MapPublicationMode? = when (digit) {
        1 -> MapPublicationMode.DENSITY
        2 -> MapPublicationMode.PINS
        3 -> MapPublicationMode.LIST
        else -> null
    }

    public fun step(arrow: Arrow): UnifiedMapRail.Direction = when (arrow) {
        Arrow.UP -> UnifiedMapRail.Direction.PREVIOUS
        Arrow.DOWN -> UnifiedMapRail.Direction.NEXT
    }
}
