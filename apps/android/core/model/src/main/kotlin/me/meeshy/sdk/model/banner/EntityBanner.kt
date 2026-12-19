// GÉNÉRÉ — ne pas éditer ; source : packages/shared/utils/entity-banner.ts
// Régénérer : `cd packages/shared && bun run entity-banner:generate`.
// Fraîcheur gardée par packages/shared/__tests__/entity-banner-mirrors.test.ts ;
// comportement gardé par packages/shared/design/appearance/entity-banner-fixtures.json (vitest, Swift ET Kotlin).

package me.meeshy.sdk.model.banner

/** La classe de surface qui porte la bannière : elle ne fixe que les bornes de sa hauteur. */
public enum class EntityBannerSurface(public val wire: String) {
    RIBBON("ribbon"),
    STRIP("strip"),
    LINK("link"),
    CARD("card"),
    HERO("hero"),
}

/**
 * LA BANNIÈRE D'UNE ENTITÉ A UNE HAUTEUR PAR SURFACE, ET C'EST ICI QU'ELLE SE DÉCIDE (#22624).
 *
 * Une personne, une communauté, une conversation se présentent sous une bannière, et elle s'AFFICHE au rapport où
 * elle est RECADRÉE, 3:1 (`EntityImageFormat`) : sa hauteur est le tiers de sa LARGEUR, et la surface ne fixe que les
 * bornes entre lesquelles ce tiers reste lisible. `strip` : en-tête d'une petite carte d'entité ; `link` : carte de
 * profil, de groupe ou de lien dans une conversation ; `card` : bannière d'une fiche, posée en bloc. Aux deux bouts
 * la bannière est un FOND, à hauteur fixe : `ribbon`, le ruban en tête d'une ligne de liste, et `hero`, le héros
 * immersif du profil, à la hauteur du kit. L'avatar qui chevauche une bannière y mord de la moitié de son empreinte.
 */
public data class EntityBanner(
    val height: Double,
    val minHeight: Double,
    val maxHeight: Double,
    /** Le rapport largeur / hauteur que la bannière vise entre ses bornes. */
    val aspect: Double,
    /** De combien l'avatar mord sur le bas de la bannière. */
    val avatarOverlap: Double,
) {
    /** Les constantes de la loi, lues dans `ENTITY_BANNER_LAW`. */
    public object Law {
        public const val FRAME_ASPECT: Double = 3.0
        public const val AVATAR_BITE: Double = 0.5
        public const val RIBBON_MIN: Double = 44.0
        public const val RIBBON_MAX: Double = 44.0
        public const val STRIP_MIN: Double = 44.0
        public const val STRIP_MAX: Double = 64.0
        public const val LINK_MIN: Double = 64.0
        public const val LINK_MAX: Double = 96.0
        public const val CARD_MIN: Double = 96.0
        public const val CARD_MAX: Double = 176.0
        public const val HERO_MIN: Double = 318.0
        public const val HERO_MAX: Double = 318.0
    }

    public companion object {
        public fun resolve(surface: EntityBannerSurface, width: Double, avatar: Double? = null): EntityBanner {
            val (low, high) = bounds(surface)
            val ideal = if (usable(width)) width / Law.FRAME_ASPECT else low
            return EntityBanner(
                height = minOf(high, maxOf(low, ideal)),
                minHeight = low,
                maxHeight = high,
                aspect = Law.FRAME_ASPECT,
                avatarOverlap = if (avatar != null && usable(avatar)) avatar * Law.AVATAR_BITE else 0.0,
            )
        }

        private fun bounds(surface: EntityBannerSurface): Pair<Double, Double> = when (surface) {
            EntityBannerSurface.RIBBON -> Law.RIBBON_MIN to Law.RIBBON_MAX
            EntityBannerSurface.STRIP -> Law.STRIP_MIN to Law.STRIP_MAX
            EntityBannerSurface.LINK -> Law.LINK_MIN to Law.LINK_MAX
            EntityBannerSurface.CARD -> Law.CARD_MIN to Law.CARD_MAX
            EntityBannerSurface.HERO -> Law.HERO_MIN to Law.HERO_MAX
        }

        private fun usable(value: Double): Boolean = value.isFinite() && value > 0.0
    }
}
