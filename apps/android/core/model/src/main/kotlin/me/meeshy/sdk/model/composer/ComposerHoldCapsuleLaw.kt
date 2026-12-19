package me.meeshy.sdk.model.composer

/**
 * **Le doigt tient le micro : la rangée devient UNE longue barre de verre** — miroir d'iOS `ComposerHoldCapsuleLaw`
 * (#24624 ; Android #24433).
 *
 * Tant que le doigt maintient le micro, le (+), le champ et le bouton de droite s'effacent sous une capsule translucide
 * de toute la largeur : « ↑ 🔒 » à gauche, « Glisser pour annuler » au bord droit, qui s'allume à mesure que le doigt
 * s'en approche, et un reflet qui suit le doigt. Verrouillée, envoyée ou annulée, la prise rend la rangée telle qu'elle
 * était. La loi décide, les vues lisent.
 */
public object ComposerHoldCapsuleLaw {

    /** À partir de cette part du chemin, l'indice passe à la corbeille : relâcher plus loin jette la prise. */
    public const val ARMED_PROGRESS: Float = 0.75f

    /** La capsule ne vit que pendant le maintien : verrouillée, envoyée ou annulée, la rangée revient. */
    public fun morphs(hold: RecordingGestureTrack): Boolean =
        hold.isFingerDown && hold.phase == RecordingGesturePhase.HOLDING

    /** Le reflet se pose sous le doigt : sa position dans la capsule, de 0 à 1, bornée à ses bords. */
    public fun glowCentre(fingerX: Float, start: Float, end: Float): Float {
        val width = end - start
        if (width <= 0f) return 0.5f
        return ((fingerX - start) / width).coerceIn(0f, 1f)
    }

    /** La capsule naît du point où le doigt s'est posé, et y retourne (fraction horizontale de la rangée). */
    public fun anchor(hold: RecordingGestureTrack): Float =
        glowCentre(fingerX = hold.startX, start = hold.rowStart, end = hold.rowEnd)

    /** Au-delà du seuil armé, l'indice montre la corbeille et vire au rouge d'erreur. */
    public fun armed(progress: Float): Boolean = progress >= ARMED_PROGRESS

    /** L'indice grandit d'au plus 15 % en approchant du bord. */
    public fun hintScale(progress: Float): Float = 1f + 0.15f * progress.coerceIn(0f, 1f)
}
