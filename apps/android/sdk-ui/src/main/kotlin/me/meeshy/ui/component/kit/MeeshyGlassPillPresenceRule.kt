package me.meeshy.ui.component.kit

/**
 * **La loi du retrait** : la pilule sort par son bord (toute sa hauteur mesurée plus sa marge) et fond, en 250 ms ; elle
 * répond jusqu'au TERME du fondu, car un bouton encore vu doit encore répondre. « Réduire les animations » : un fondu de
 * 150 ms, rien ne se déplace. Miroir de `MeeshyGlassPillPresenceRule` (iOS).
 */
public object MeeshyGlassPillPresenceRule {

    public fun durationMillis(reduceMotion: Boolean): Int =
        if (reduceMotion) MeeshyGlassPillRecipe.REDUCED_STOW_MILLIS else MeeshyGlassPillRecipe.STOW_MILLIS

    /** La durée en secondes, l'unité des vecteurs. */
    public fun duration(reduceMotion: Boolean): Double = durationMillis(reduceMotion) / MILLIS_PER_SECOND

    public fun leavesByItsEdge(presence: MeeshyGlassPillPresence, reduceMotion: Boolean): Boolean =
        presence.isStowed && !reduceMotion

    /** Une hauteur pas encore mesurée, négative ou infinie ne compte pas. */
    public fun travel(extent: Float, margin: Float): Float = (if (extent.isFinite()) maxOf(extent, 0f) else 0f) + margin

    /**
     * Un intervalle négatif ou indéfini ne prolonge jamais la grâce : il dit que l'horloge n'est pas fiable, et le retrait
     * est tenu pour achevé.
     */
    public fun acceptsTouches(presence: MeeshyGlassPillPresence, stowedFor: Double, reduceMotion: Boolean = false): Boolean {
        if (!presence.isStowed) return true
        return stowedFor >= 0.0 && stowedFor < duration(reduceMotion)
    }

    /**
     * Le temps écoulé depuis le retrait, lu sur l'horloge MONOTONE (`System.nanoTime`) : une heure murale qui recule ne le
     * rend pas négatif. Jamais rangée : infini.
     */
    public fun stowedFor(sinceNanos: Long?, nowNanos: Long): Double =
        if (sinceNanos == null) Double.POSITIVE_INFINITY else (nowNanos - sinceNanos) / NANOS_PER_SECOND

    private const val MILLIS_PER_SECOND: Double = 1000.0
    private const val NANOS_PER_SECOND: Double = 1_000_000_000.0
}
