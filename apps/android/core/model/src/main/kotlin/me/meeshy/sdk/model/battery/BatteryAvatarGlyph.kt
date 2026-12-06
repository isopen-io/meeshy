package me.meeshy.sdk.model.battery

/**
 * LE GLYPHE BATTERIE POSÉ SUR L'AVATAR (spec 2026-12-06 § 3) : en haut à gauche, par-dessus l'avatar ; le niveau est
 * écrit DANS l'icône, jamais à côté, sans « % » ; en charge, l'éclair se dessine d'abord et le chiffre par-dessus.
 * Sous [MIN_NUMBER_WIDTH_DP], le chiffre ne se lit plus : l'icône garde son remplissage seul — le libellé accessible dit
 * toujours le niveau. Les chiffres ne se mirent pas en RTL.
 */
public data class BatteryAvatarGlyph(
    val fill: Float,
    val tone: BatteryTone,
    /** Le chiffre écrit dans l'icône (« 64 », jamais « 64 % ») ; `null` sous la taille minimale. */
    val number: String?,
    /** L'éclair de la charge, dessiné sous le chiffre. */
    val bolt: Boolean,
) {
    public companion object {
        /** La largeur d'icône en dessous de laquelle le chiffre n'est plus lisible. */
        public const val MIN_NUMBER_WIDTH_DP: Float = 20f

        /** La hauteur d'icône rapportée à sa largeur. */
        public const val HEIGHT_RATIO: Float = 0.55f

        /** La taille du chiffre rapportée à la hauteur de l'icône. */
        public const val NUMBER_HEIGHT_RATIO: Float = 0.72f

        public fun of(state: BatteryState, widthDp: Float): BatteryAvatarGlyph = BatteryAvatarGlyph(
            fill = BatteryPresentation.fill(state),
            tone = BatteryPresentation.tone(state),
            number = state.level.coerceIn(0, 100).toString().takeIf { widthDp >= MIN_NUMBER_WIDTH_DP && state.phase != BatteryPhase.OFF },
            bolt = state.charging || state.phase == BatteryPhase.CHARGING,
        )

        public fun of(level: BatteryAskLevel, widthDp: Float): BatteryAvatarGlyph =
            of(BatteryAskAnswered("", "", BatteryAskAnswer.YES, level, 0L).asState(), widthDp)

        /** La largeur de l'icône pour un avatar de [avatarDp] : lisible, jamais plus large que la moitié de l'avatar. */
        public fun widthFor(avatarDp: Float): Float = (avatarDp * 0.5f).coerceIn(14f, 30f)
    }
}
