package me.meeshy.sdk.model.chrome

import me.meeshy.sdk.model.layout.PointDp

/**
 * Ou les disques se garent quand la tete d'un ecran (le rail de stories et les filtres de la liste) occupe encore le
 * haut (#21994). La zone de parcage d'iOS est « sous la bande de stories » (`FloatingButtonSafeZone`) : une hauteur
 * FIXE, juste pour la tete d'iOS. Sur Android la tete est plus haute (bandeau du jeu au-dessus de l'en-tete), et le
 * defaut tombait sur « Tout », « Globales » et « Votre story ». La tete publie donc son bas MESURE, et un disque qui
 * tomberait dessus se pose juste sous elle ; a mesure qu'elle sort au defilement, il remonte a sa place.
 *
 * Rien n'est ecrit : la position persistee reste celle que l'utilisateur a choisie, cette loi ne fait que la lire.
 */
public object FloatingRestingFloor {

    /** [layout] gare sous [headBottom] (dp, repere de l'ecran) ; `NaN` = aucune tete publiee, rien ne bouge. */
    public fun apply(geometry: FloatingButtonGeometry, layout: FloatingButtonsLayout, headBottom: Float): FloatingButtonsLayout {
        if (headBottom.isNaN()) return layout
        val floor = headBottom + FloatingButtonGeometry.VERTICAL_MARGIN + FloatingButtonGeometry.BUTTON_SIZE / 2f
        val feed = layout.feed.atLeast(floor, geometry.maxY)
        val menu = layout.menu.atLeast(floor, geometry.maxY)
        if (feed.x != menu.x) return FloatingButtonsLayout(feed = feed, menu = menu)
        val separation = FloatingButtonGeometry.MINIMUM_SEPARATION
        return if (layout.menu.y >= layout.feed.y) {
            FloatingButtonsLayout(feed = feed, menu = menu.atLeast(feed.y + separation, geometry.maxY))
        } else {
            FloatingButtonsLayout(feed = feed.atLeast(menu.y + separation, geometry.maxY), menu = menu)
        }
    }

    private fun PointDp.atLeast(y: Float, ceiling: Float): PointDp = copy(y = maxOf(this.y, minOf(y, ceiling)))
}
