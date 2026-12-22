package me.meeshy.sdk.model.composer

/**
 * **La barre de saisie est transparente, au repos comme au focus** (#25712, directive porteur) — miroir d'iOS
 * `ComposerPlateLaw`. Ses boutons ronds et son champ flottent, chacun dans son verre ; la plaque ne paraît que pour porter
 * ce qui s'ouvre avec la ligne : un bandeau au-dessus d'elle, la bande du vocal, un avis, ou le panneau du (+).
 */
public object ComposerPlateLaw {
    public data class Context(
        val recording: Boolean = false,
        val panelOpen: Boolean = false,
        /** Une réponse ou une modification. */
        val quoted: Boolean = false,
        /** Des pièces en attente ou un collage. */
        val attached: Boolean = false,
        /** La bande au-dessus de la ligne est occupée : emojis, effets, détail d'une protection. */
        val bandOpen: Boolean = false,
        /** La barre de mise en forme de la sélection. */
        val formatting: Boolean = false,
        /** Un avis se lit dans la barre : conversation fermée, mode lent. */
        val notice: Boolean = false,
    )

    public fun isShown(context: Context): Boolean = with(context) {
        recording || panelOpen || quoted || attached || bandOpen || formatting || notice
    }
}
