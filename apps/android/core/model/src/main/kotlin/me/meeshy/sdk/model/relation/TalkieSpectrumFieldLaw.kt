package me.meeshy.sdk.model.relation

/**
 * LE CHAMP SPECTRAL DU TALKIE (#24075), iso `TalkieSpectrumFieldLaw` (iOS) : pendant que je parle à quelqu'un, le spectre de
 * ma voix occupe TOUT le bloc qui porte le geste — la fiche de la carte, le bloc du profil — en fond, derrière son contenu.
 */
public object TalkieSpectrumFieldLaw {
    /** Animations coupées : un niveau fixe, dessiné une fois. */
    public const val REDUCED_LEVEL: Float = 0.5f

    /** Le voile à l'accent, du silence à la pleine voix. */
    public const val VEIL_AT_SILENCE: Float = 0.06f
    public const val VEIL_AT_FULL_VOICE: Float = 0.22f
    public const val RIBBON_OPACITY: Float = 0.4f

    /** Le champ naît petit, depuis le bouton que le doigt tient, et s'agrandit jusqu'au bloc entier. */
    public const val ENTRANCE_SCALE: Float = 0.3f

    /** Le champ ne se montre que pour MA voix vers CETTE personne, une fois le micro parti. */
    public fun shows(userId: String, phase: TalkieSendPhase): Boolean = when (phase) {
        is TalkieSendPhase.Talking -> phase.toUserId == userId
        is TalkieSendPhase.RecordingCopy -> phase.toUserId == userId
        is TalkieSendPhase.Starting, TalkieSendPhase.Idle -> false
    }

    /** Le niveau dessiné : celui du micro, ou le niveau fixe quand rien ne doit bouger. */
    public fun level(measured: Float, isStill: Boolean): Float = if (isStill) REDUCED_LEVEL else measured

    public fun veilOpacity(level: Float): Float {
        if (!level.isFinite()) return VEIL_AT_SILENCE
        return VEIL_AT_SILENCE + (VEIL_AT_FULL_VOICE - VEIL_AT_SILENCE) * level.coerceIn(0f, 1f)
    }
}
