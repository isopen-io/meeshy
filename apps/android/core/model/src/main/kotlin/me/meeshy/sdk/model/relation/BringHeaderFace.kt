package me.meeshy.sdk.model.relation

/**
 * Ce que montre le bouton Bring de l'en-tête d'un direct (#17442, #21523) : la bascule allumée tant que ça sonne, inactif
 * pendant l'envoi (le kit l'atténue lui-même), atténué mais touchable quand le quota est épuisé, pour le dire.
 */
public data class BringHeaderFace(
    val isOn: Boolean,
    val enabled: Boolean,
    val dimmed: Boolean,
) {
    /** L'opacité vers laquelle l'écran anime le bouton. */
    val alpha: Float get() = if (dimmed) DIMMED_ALPHA else 1f

    public companion object {
        public const val DIMMED_ALPHA: Float = 0.55f

        public fun of(ringing: Boolean, exhausted: Boolean, sending: Boolean): BringHeaderFace = BringHeaderFace(
            isOn = ringing,
            enabled = !sending,
            dimmed = exhausted && !ringing,
        )
    }
}
