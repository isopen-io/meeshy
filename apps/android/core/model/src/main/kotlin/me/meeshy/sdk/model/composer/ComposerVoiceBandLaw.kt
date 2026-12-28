package me.meeshy.sdk.model.composer

/**
 * **Le vocal vit dans la bande, et la ligne reste vivante** — miroir d'iOS `ComposerVoiceBandLaw` (section I de
 * `docs/product/barre-de-saisie-une-ligne/README.md` ; Android #24433).
 *
 * Pendant une prise, la bande au-dessus du champ porte un spectre en miroir d'un bord à l'autre, et le compteur posé
 * par-dessus (#24717) : un point rouge tant que le doigt tient le micro (I1), un ■ qui arrête et joint l'audio quand la
 * prise est mains libres (I2, I7). La ligne ne
 * disparaît plus : (+) reste (+), le ■ du spectre suffit (#24927), le champ reste libre (I4), la photo vient de la
 * photothèque (I5) et Envoyer paraît à droite, clavier présent ou non, pour arrêter et tout emporter (I6, I8). La loi
 * décide, les vues lisent.
 */
public object ComposerVoiceBandLaw {

    /** Ce que porte le compteur au centre. */
    public enum class Mark {
        /** Le doigt tient le micro : relâcher envoie (I1). */
        DOT,

        /** Mains libres : toucher arrête et joint l'audio au message (I2, I7). */
        STOP,
    }

    /** Ce que fait la porte de la fin du champ pendant une prise. */
    public enum class PhotoDoor {
        CAMERA,

        /** La caméra prendrait le micro : la photo vient de la photothèque (I5). */
        LIBRARY,
    }

    /** La hauteur de la bande : celle d'une cible tactile, le ■ compris. */
    public const val HEIGHT_DP: Float = 44f

    /** Le disque rouge du ■, dans sa cible tactile. */
    public const val STOP_DIAMETER_DP: Float = 28f

    /** L'onde qu'on voit sous « Réduire les animations », ou quand l'hôte ne relaie pas le micro (I11). */
    public val STILL_PROFILE: List<Float> = listOf(0.22f, 0.4f, 0.62f, 0.48f, 0.8f, 0.56f, 0.7f, 0.36f, 0.5f, 0.28f)

    public fun mark(fingerDown: Boolean, phase: RecordingGesturePhase): Mark =
        if (fingerDown && phase == RecordingGesturePhase.HOLDING) Mark.DOT else Mark.STOP

    /**
     * Le bord extérieur de l'anneau du temps qui reste (iOS `ComposerCountdownRingLaw`, #26781) : il longe le ■ mains
     * libres ; pendant le maintien, c'est un cercle plus grand autour du point rouge.
     */
    public fun ringDiameterDp(mark: Mark): Float = when (mark) {
        Mark.STOP -> 38f
        Mark.DOT -> 42f
    }

    /** Les niveaux lus par l'onde : vivants, ou le profil fixe (I11). */
    public fun levels(live: List<Float>, reduceMotion: Boolean): List<Float> =
        if (reduceMotion || live.isEmpty()) STILL_PROFILE else live

    /** L'onde en MIROIR : le plus récent touche le compteur des deux côtés, le plus ancien part vers les bords (I1). */
    public fun mirrored(levels: List<Float>): Pair<List<Float>, List<Float>> = levels to levels.asReversed()

    /** Le miroir d'un seul tenant, d'un bord à l'autre : le compteur se pose PAR-DESSUS, il ne le coupe pas (#24717). */
    public fun spanning(levels: List<Float>): List<Float> = mirrored(levels).let { (leading, trailing) -> leading + trailing }

    /** Sous la durée minimale, rien ne part et rien ne se joint (I11). */
    public fun outlasts(seconds: Double): Boolean = seconds >= RecordingGestureTrack.MINIMUM_HOLD_SECONDS

    /**
     * Envoyer paraît pendant toute la prise, clavier présent ou non : il arrête et emporte l'audio, le texte et les
     * pièces jointes (I6, I8, #24927).
     */
    public fun sendsWhileRecording(recording: Boolean): Boolean = recording

    public fun photoDoor(recording: Boolean): PhotoDoor = if (recording) PhotoDoor.LIBRARY else PhotoDoor.CAMERA
}
