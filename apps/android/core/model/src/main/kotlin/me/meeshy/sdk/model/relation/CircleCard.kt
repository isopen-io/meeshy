package me.meeshy.sdk.model.relation

/**
 * La carte « Notre cercle » de la page « Réglages » (planche R2, L1, L2) : le niveau commun et sa date, ce que chacun accorde,
 * ce que ce cercle ouvre, ce que le suivant ajouterait, et le cran que l'on peut demander maintenant. Tout se lit dans
 * [OurCircleView] ; la feuille de « Tout voir » garde la liste entière.
 */
public data class CircleCard(
    val grants: RelationGrants,
    val since: String?,
    val opens: List<RelationFeature>,
    val next: RelationLevel?,
    val adds: List<RelationFeature>,
    val raise: RelationLevel?,
    val pending: RelationLevel?,
) {
    val level: RelationLevel get() = grants.common

    public companion object {
        private const val SHOWN = 6

        public fun of(circle: ProfileCircle): CircleCard {
            val view = OurCircleView.of(circle.link)
            return CircleCard(
                grants = view.grants,
                since = circle.link.since,
                opens = shown(view),
                next = view.next,
                adds = view.locked,
                raise = circle.offeredRaise,
                pending = circle.pending,
            )
        }

        /** Ce que CE niveau ouvre d'abord, puis les outils des niveaux d'avant ; la présence, que l'on voit déjà, en dernier. */
        private fun shown(view: OurCircleView): List<RelationFeature> {
            val (own, earlier) = view.open.partition { RelationOpenings.opensAt(it) == view.level }
            val ranked = earlier.sortedWith(compareBy<RelationFeature> { it.isPresence }.thenByDescending { RelationOpenings.opensAt(it) })
            return (own + ranked).take(SHOWN)
        }
    }
}
