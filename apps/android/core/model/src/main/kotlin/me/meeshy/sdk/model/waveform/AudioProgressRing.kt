package me.meeshy.sdk.model.waveform

import me.meeshy.sdk.model.media.AudioAvailability
import me.meeshy.sdk.model.media.formatLongMediaDuration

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

    /** L'écart entre le cercle de l'anneau et le haut du pourcentage posé dessous (iOS `percentGap`). */
    public const val BELOW_LABEL_GAP_DP: Float = 2f

    /** Le pourcentage posé sous l'anneau s'écrit en petit, en texte contouré, sans pastille (iOS `percentFontSize`, #21749). */
    public const val BELOW_LABEL_FONT_SP: Float = 9f

    /** La ligne du pourcentage écrit sous l'anneau : serrée sur sa police, pour ne pas creuser de vide avant la suite (#21856). */
    public const val BELOW_LABEL_HEIGHT_DP: Float = 11f

    /**
     * Le lecteur d'une bulle pose son pourcentage SOUS l'anneau, centré, hors de son cercle (iOS `percentTop`, #21749) :
     * le haut de ses glyphes est à cette distance du centre du disque, il ne chevauche ni le trait ni le bouton.
     */
    /** Ce que le libellé posé sous l'anneau descend sous le disque : le débord de l'anneau, l'écart, la ligne. */
    public const val BELOW_DISC_DEPTH_DP: Float = OUTSET_DP + BELOW_LABEL_GAP_DP + BELOW_LABEL_HEIGHT_DP

    /**
     * **La rangée reste compacte** (iOS `rowBottomReserve`, #21889) : le pourcentage se pose dans la marge [clearanceDp] que
     * l'hôte laisse sous la rangée ; la rangée ne garde de marge que ce que le libellé n'occupe pas déjà.
     */
    public fun rowPaddingUnderPercentDp(clearanceDp: Float): Float = (clearanceDp - BELOW_DISC_DEPTH_DP).coerceAtLeast(0f)

    public fun percentBelowTopDp(discDp: Float): Float = discDp / 2f + OUTSET_DP + BELOW_LABEL_GAP_DP

    /**
     * L'anneau de lecture entoure le bouton prêt ou à télécharger (iOS `AudioProgressRingRecipe.voice` : `.playback`) ;
     * pendant un transfert, l'arc du téléchargement parle seul.
     */
    public fun showsPlaybackRing(availability: AudioAvailability): Boolean = availability !is AudioAvailability.Downloading

    /**
     * La fraction que le pourcentage écrit (iOS `AudioProgressRingRecipe.shownPercent`) : ce qui AVANCE. Le transfert
     * pendant un téléchargement qui a commencé à compter, sinon la lecture vive (en cours ou en pause). Au repos comme à la
     * fin, rien : la part écoutée teinte l'anneau, elle ne s'écrit pas (#21889). L'hôte garde la place du libellé.
     */
    public fun shownFraction(availability: AudioAvailability, isLive: Boolean, playbackFraction: Double): Double? = when {
        availability is AudioAvailability.Downloading && availability.progress > 0.0 -> availability.progress
        isLive -> playbackFraction
        else -> null
    }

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

/**
 * **Le compteur posé au centre de l'onde** (iOS `AudioWaveformChipLaw.label`, #21526, #21749) : la durée totale au repos,
 * en heures au-delà d'une heure ; dès que la lecture est partie, cette durée DÉCOMPTE. Un seul compteur, jamais le temps
 * lu : le pourcentage dit déjà l'avancement, sous l'anneau. `null` quand la durée est inconnue (jamais « 0:00 »).
 */
public object AudioWaveformCounter {
    public fun label(durationSeconds: Double, elapsedSeconds: Double, fraction: Double): String? {
        if (durationSeconds.isNaN() || durationSeconds.isInfinite() || durationSeconds <= 0.0) return null
        if (!isCountingDown(elapsedSeconds, fraction)) return formatLongMediaDuration(durationSeconds)
        return formatLongMediaDuration(remainingSeconds(durationSeconds, elapsedSeconds))
    }

    private fun isCountingDown(elapsedSeconds: Double, fraction: Double): Boolean =
        (!fraction.isNaN() && fraction > 0.0) || (!elapsedSeconds.isNaN() && elapsedSeconds > 0.0)

    private fun remainingSeconds(durationSeconds: Double, elapsedSeconds: Double): Double {
        val elapsed = if (elapsedSeconds.isNaN() || elapsedSeconds < 0.0) 0.0 else elapsedSeconds
        return (durationSeconds - elapsed).coerceAtLeast(0.0)
    }
}
