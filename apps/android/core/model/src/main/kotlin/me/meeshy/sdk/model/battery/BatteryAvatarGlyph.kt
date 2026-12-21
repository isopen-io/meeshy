package me.meeshy.sdk.model.battery

import me.meeshy.sdk.model.avatar.AvatarBadgeLayout

/**
 * LE GLYPHE BATTERIE POSÉ SUR L'AVATAR (spec 2026-12-06 § 3) : en haut côté début, par-dessus l'avatar ; le niveau est
 * écrit DANS l'icône, jamais à côté, sans « % » ; en charge, l'éclair se dessine d'abord et le chiffre par-dessus.
 * La largeur de la pile, sa hauteur, son débord et le droit d'y écrire le niveau sont ceux de la loi des ornements
 * ([AvatarBadgeLayout.battery], [AvatarBadgeLayout.batteryShowsLevel]) : sous la largeur lisible, l'icône garde son
 * remplissage seul — le libellé accessible dit toujours le niveau. Les chiffres ne se mirent pas en RTL.
 */
public data class BatteryAvatarGlyph(
    val fill: Float,
    val tone: BatteryTone,
    /** Le chiffre écrit dans l'icône (« 64 », jamais « 64 % ») ; `null` quand la loi ne l'écrit pas à cette taille. */
    val number: String?,
    /** L'éclair de la charge, dessiné sous le chiffre. */
    val bolt: Boolean,
) {
    public companion object {
        /** La taille du chiffre rapportée à la hauteur de l'icône. */
        public const val NUMBER_HEIGHT_RATIO: Float = 0.72f

        /** Le glyphe de [state] sur une EMPREINTE d'avatar de [avatarDp] dp. */
        public fun of(state: BatteryState, avatarDp: Float): BatteryAvatarGlyph = BatteryAvatarGlyph(
            fill = BatteryPresentation.fill(state),
            tone = BatteryPresentation.tone(state),
            number = state.level.coerceIn(0, 100).toString().takeIf {
                AvatarBadgeLayout(avatarDp).batteryShowsLevel && state.phase != BatteryPhase.OFF
            },
            bolt = state.charging || state.phase == BatteryPhase.CHARGING,
        )

        public fun of(level: BatteryAskLevel, avatarDp: Float): BatteryAvatarGlyph =
            of(BatteryAskAnswered("", "", BatteryAskAnswer.YES, level, 0L).asState(), avatarDp)
    }
}
