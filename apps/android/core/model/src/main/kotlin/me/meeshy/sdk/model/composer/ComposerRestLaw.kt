package me.meeshy.sdk.model.composer

/**
 * **La barre de saisie se fait petite au repos** (#25394, directive porteur du 2026-12-21) — jumelle de
 * `ComposerRestLaw` (iOS `ComposerRestPlate.swift`, #25386) et de `composerAtRest` (web). Sans focus, sans contenu,
 * sans prise, sans panneau ni bandeau, elle n'est plus qu'un champ compact au centre, flanqué de portes rondes qui
 * flottent — (+) à gauche, la caméra et le micro à droite. Au focus, la ligne redevient UN composant sur toute la
 * largeur. Écart assumé avec iOS et le web : Android garde la porte emoji DANS le champ au palier court, là où les deux
 * autres posent le sticker à droite ; l'action est la même (la rangée d'emojis).
 */
public object ComposerRestLaw {
    public data class Context(
        /** Le champ a le focus, ou un menu de la ligne le retient. */
        val engaged: Boolean = false,
        val hasContent: Boolean = false,
        val recording: Boolean = false,
        val panelOpen: Boolean = false,
        /** Une réponse, une modification ou un aperçu de pièces jointes accompagne le message. */
        val accompanied: Boolean = false,
        /** Une bande se tient au-dessus de la ligne : emojis, baguette, protection armée. */
        val bandOpen: Boolean = false,
    )

    public fun isAtRest(context: Context): Boolean =
        !(context.engaged || context.hasContent || context.recording || context.panelOpen || context.accompanied || context.bandOpen)

    /** Au repos, le champ prend au plus la moitié de la largeur offerte. */
    public const val FIELD_SHARE: Float = 0.5f

    public fun fieldFraction(atRest: Boolean): Float = if (atRest) FIELD_SHARE else 1f
}
