package me.meeshy.ui.component.kit

/**
 * **Ce que le défilement choisit.** La vignette arrivée au centre est choisie, sauf pendant un défilement que la bande fait
 * D'ELLE-MÊME (à l'ouverture, ou vers une vignette touchée) : les vignettes qu'elle traverse alors ne sont pas des choix, et y
 * répondre la ferait courir après elle-même. Un tel défilement que le doigt interrompt se solde au repos. Miroir de
 * `MeeshyTileStripFollow` (iOS), mêmes vecteurs. Un état local de la bande, jamais lu en composition.
 */
public class MeeshyTileStripFollow {

    /** Ce que la bande fait en s'arrêtant. */
    public sealed interface Rest {
        public data object Nothing : Rest

        /** Elle repose ailleurs que sur le choix : cette vignette est choisie. */
        public data class Choose(val index: Int) : Rest

        /** Elle n'a pas bougé vers sa cible : elle la rejoint. */
        public data class Rejoin(val index: Int) : Rest
    }

    /** La vignette que la bande rejoint d'elle-même ; `null` : elle suit le doigt. */
    public var target: Int? = null
        private set

    public var centered: Int? = null
        private set

    public var hasBegun: Boolean = false
        private set

    /** Le centre a changé depuis que la cible est posée. */
    private var movedSinceTarget: Boolean = false

    /** La bande s'ouvre en tête, puis rejoint la vignette choisie. */
    public fun begin(chosen: Int?) {
        hasBegun = true
        target = chosen
        movedSinceTarget = false
    }

    /** [index] est arrivée au centre : la vignette à choisir, `null` si rien ne change. */
    public fun centered(index: Int, chosen: Int?, selects: Boolean): Int? {
        val before = centered
        centered = index
        val goal = target ?: return if (selects && index != chosen) index else null
        if (before != null && before != index) movedSinceTarget = true
        if (goal == index) target = null
        return null
    }

    /** Le choix vient de changer : la vignette où défiler, `null` si elle est déjà au centre. Un choix né du défilement ne fait rien défiler. */
    public fun chose(index: Int): Int? {
        movedSinceTarget = false
        if (index == centered) {
            target = null
            return null
        }
        target = index
        return index
    }

    /**
     * La bande s'est arrêtée. Une cible qu'elle n'a pas commencé à rejoindre se rejoint, jamais la première choisie parce que
     * la bande s'est ouverte en tête ; un trajet que le doigt a coupé choisit la vignette où il s'arrête.
     */
    public fun settled(chosen: Int?, selects: Boolean): Rest {
        val goal = target
        if (goal != null && !movedSinceTarget) return Rest.Rejoin(goal)
        target = null
        movedSinceTarget = false
        val index = centered
        return if (selects && index != null && index != chosen) Rest.Choose(index) else Rest.Nothing
    }
}
