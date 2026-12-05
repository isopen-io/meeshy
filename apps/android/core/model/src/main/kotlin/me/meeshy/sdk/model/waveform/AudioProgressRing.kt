package me.meeshy.sdk.model.waveform

/**
 * L'anneau d'avancement d'un lecteur (directive porteur du 2026-12-04, #21523) : il entoure le bouton lecture/pause, part
 * de midi à 0 %, tourne dans le sens horaire et revient à midi à 100 %. Le pourcentage se lit à midi, posé sur
 * l'anneau sans couvrir le bouton. Pur : l'écran ne fait que dessiner ce que cette loi décide, et tous les lecteurs lisent le même arrondi.
 */
public object AudioProgressRing {
    public const val START_DEGREES: Float = -90f
    public const val FULL_TURN_DEGREES: Float = 360f

    /** Ce dont l'anneau déborde le disque, de chaque côté. */
    public const val OUTSET_DP: Float = 4f
    public const val TRACK_ALPHA: Float = 0.2f
    public const val LABEL_HEIGHT_DP: Float = 14f
    public const val LABEL_MIN_WIDTH_DP: Float = 32f
    public const val LABEL_FONT_SP: Float = 9f

    private const val STROKE_DP: Float = 2.5f
    private const val LARGE_STROKE_DP: Float = 3f
    private const val LARGE_DISC_DP: Float = 48f
    private const val RESTING_ARC_ALPHA: Float = 0.4f

    public fun fraction(raw: Double): Double = if (raw.isNaN()) 0.0 else raw.coerceIn(0.0, 1.0)

    public fun sweepDegrees(raw: Double): Float = (fraction(raw) * FULL_TURN_DEGREES).toFloat()

    public fun percent(raw: Double): Int = Math.round(fraction(raw) * 100).toInt()

    public fun diameterDp(discDp: Float): Float = discDp + OUTSET_DP * 2f

    public fun strokeDp(discDp: Float): Float = if (discDp >= LARGE_DISC_DP) LARGE_STROKE_DP else STROKE_DP

    /** Le rayon de l'axe du trait : le trait reste entier dans l'encombrement de l'anneau. */
    public fun radiusDp(discDp: Float): Float = diameterDp(discDp) / 2f - strokeDp(discDp) / 2f

    /**
     * Le libellé se pose AU-DESSUS de l'anneau, à midi, et ne chevauche jamais le disque : un libellé posé sur le bouton
     * prendrait son toucher. Le disque commence donc sous le libellé et la marge de l'anneau.
     */
    public const val DISC_TOP_DP: Float = LABEL_HEIGHT_DP + OUTSET_DP

    /** La hauteur du lecteur cerclé : le libellé puis l'anneau. */
    public fun stackHeightDp(discDp: Float): Float = LABEL_HEIGHT_DP + diameterDp(discDp)

    /** L'arc est franc pendant la lecture, atténué quand il montre la consommation au repos. */
    public fun arcAlpha(isLive: Boolean): Float = if (isLive) 1f else RESTING_ARC_ALPHA
}

/**
 * Le compteur d'avancement (temps écoulé) : un texte à contour dessiné par-dessus la forme d'onde, au centre du lecteur.
 * Le contour le garde lisible sur une barre jouée comme sur une barre à venir.
 */
public object AudioCounterPlacement {
    public const val CENTER_FRACTION: Float = 0.5f
    public const val OUTLINE_DP: Float = 2f
    private const val FONT_SP: Float = 11f
    private const val COMPACT_FONT_SP: Float = 10f

    public fun fontSp(isCompact: Boolean): Float = if (isCompact) COMPACT_FONT_SP else FONT_SP
}
