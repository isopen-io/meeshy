package me.meeshy.sdk.model.banner

/**
 * LA HAUTEUR D'UNE BANNIÈRE D'ENTITÉ ET LA MORSURE DE SON AVATAR, EN DP (#22624) : la projection d'[EntityBanner.resolve]
 * pour ce qu'Android peint. Un écran déclare sa SURFACE et la largeur qu'on lui donne ; il ne garde ni hauteur ni
 * morsure à lui. C'est le SEUL appelant de la loi générée : tout ce qui peint la bannière d'une personne, d'une
 * communauté ou d'une conversation lit ses cotes ICI.
 */
public object EntityBannerLayout {

    /** Le rapport largeur / hauteur où une bannière est recadrée, donc celui où elle s'affiche entre ses bornes. */
    public const val FRAME_ASPECT: Float = EntityBanner.Law.FRAME_ASPECT.toFloat()

    /**
     * La hauteur de la bannière d'une [surface] large de [widthDp] : le tiers de sa largeur, entre les bornes de la
     * surface. Une largeur inconnue (non bornée, nulle) rend le plancher.
     */
    public fun height(surface: EntityBannerSurface, widthDp: Float): Float = law(surface, widthDp).height.toFloat()

    /** Le plancher de la [surface] : la hauteur d'une bannière dont on ne connaît pas encore la largeur. */
    public fun minHeight(surface: EntityBannerSurface): Float = law(surface).minHeight.toFloat()

    public fun maxHeight(surface: EntityBannerSurface): Float = law(surface).maxHeight.toFloat()

    /** De combien un avatar d'empreinte [avatarDp] mord sur le bas de la bannière qu'il chevauche. */
    public fun avatarOverlap(avatarDp: Float): Float =
        EntityBanner.resolve(EntityBannerSurface.CARD, UNKNOWN_WIDTH, avatar = avatarDp.toDouble()).avatarOverlap.toFloat()

    private fun law(surface: EntityBannerSurface, widthDp: Float = 0f): EntityBanner =
        EntityBanner.resolve(surface, widthDp.toDouble())

    private const val UNKNOWN_WIDTH: Double = 0.0
}
