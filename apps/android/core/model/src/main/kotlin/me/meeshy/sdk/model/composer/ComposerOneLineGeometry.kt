package me.meeshy.sdk.model.composer

/**
 * **La géométrie de la ligne de saisie, en une seule source** : la loi [ComposerOneLineLayout.fit] la compte et les vues
 * la posent (`ComposerInputRow`, `ComposerInputCapsule`, `ComposerOneLineDoors`, `MessageComposerCapsule`,
 * `MessageComposerSendButton`). Une porte qui change de taille dans la vue change donc aussi ce que la loi lui réserve.
 */
public object ComposerOneLineGeometry {
    /** La marge horizontale de la ligne, de chaque côté. */
    public const val ROW_INSET_DP: Float = 12f

    /** L'écart entre la colonne de (+), le champ et le bouton de droite. */
    public const val GAP_DP: Float = 12f

    /** Une porte hors du champ : (+), et le bouton de droite (sticker, Envoyer, coche). */
    public const val SIDE_DOOR_DP: Float = 44f

    /** L'écart entre le champ et la porte ronde posée à côté de lui, et entre deux de ces portes (caméra, micro, #25394). */
    public const val BESIDE_GAP_DP: Float = 4f

    /** Une porte du champ : baguette, emoji, @. Le micro et la caméra sont posés à côté de lui (#25394). */
    public const val FIELD_DOOR_DP: Float = 44f

    /** Le retrait du texte contre une porte du champ. */
    public const val DOOR_TEXT_INSET_DP: Float = 2f

    /** Le retrait du texte contre le bord nu du champ. */
    public const val BARE_TEXT_INSET_DP: Float = 16f

    /**
     * La pastille de langue et sa marge, à la taille de police 1 : elle est dimensionnée en sp, donc la vue la MESURE et
     * remet sa largeur à [ComposerOneLineLayout.Room.languagePillDp] ; cette valeur ne sert qu'avant la mesure.
     */
    public const val LANGUAGE_PILL_DP: Float = 64f
}
