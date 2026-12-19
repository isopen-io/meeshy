package me.meeshy.sdk.model.composer

/**
 * **Le doigt tient le micro : la bande d'onde et la rangée deviennent UNE plaque de verre** — miroir d'iOS
 * `ComposerHoldCapsuleLaw` (#24624, #24717 ; Android #24433).
 *
 * Tant que le doigt maintient le micro et que la prise tourne, la bande d'onde, le (+), le champ et le bouton de droite
 * s'effacent sous une plaque translucide de toute la largeur : en haut le spectre et « ● 0:04 » par-dessus, en bas
 * « ↑ 🔒 » au début et « Glisser pour annuler » à la fin (à droite en LTR, à gauche en RTL), qui s'allume à mesure que le
 * doigt s'en approche, et un reflet qui suit le doigt. Verrouillée, envoyée ou annulée, la prise rend la bande et la rangée. La loi décide, les vues lisent.
 */
public object ComposerHoldCapsuleLaw {

    /** À partir de cette part du chemin, l'indice passe à la corbeille : relâcher plus loin jette la prise. */
    public const val ARMED_PROGRESS: Float = 0.75f

    /** La capsule ne vit que pendant le maintien : verrouillée, envoyée ou annulée, la rangée revient. */
    public fun morphs(hold: RecordingGestureTrack): Boolean =
        hold.isFingerDown && hold.phase == RecordingGesturePhase.HOLDING

    /** Et seulement une fois la prise lancée : la bande d'onde est là, la plaque la couvre avec la rangée (#24717). */
    public fun morphs(hold: RecordingGestureTrack, recording: Boolean): Boolean = recording && morphs(hold)

    /** Le reflet se pose sous le doigt : sa position dans la capsule, de 0 à 1, bornée à ses bords. */
    public fun glowCentre(fingerX: Float, start: Float, end: Float): Float {
        val width = end - start
        if (width <= 0f) return 0.5f
        return ((fingerX - start) / width).coerceIn(0f, 1f)
    }

    /**
     * Une fraction de la rangée lue dans le sens de la LECTURE ([glowCentre], [anchor]), rendue à l'écran, qui se dessine
     * toujours de gauche à droite.
     */
    public fun onScreen(fraction: Float, rtl: Boolean): Float = if (rtl) 1f - fraction else fraction

    /** La capsule naît du point où le doigt s'est posé, et y retourne (fraction horizontale de la rangée). */
    public fun anchor(hold: RecordingGestureTrack): Float =
        glowCentre(fingerX = hold.startX, start = hold.rowStart, end = hold.rowEnd)

    /** Au-delà du seuil armé, l'indice montre la corbeille et vire au rouge d'erreur. */
    public fun armed(progress: Float): Boolean = progress >= ARMED_PROGRESS

    /** L'indice grandit d'au plus 15 % en approchant du bord. */
    public fun hintScale(progress: Float): Float = 1f + 0.15f * progress.coerceIn(0f, 1f)
}
