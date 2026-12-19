package me.meeshy.ui.component.kit

import androidx.compose.runtime.Immutable
import kotlin.math.ceil
import kotlin.math.floor

/**
 * **La fenêtre VISIBLE de la frise** : la portion du temps de la scène que la largeur montre. Entière par défaut ; le
 * pincement la resserre jusqu'à `minimumSpan`, le glissé du fond la fait défiler. Toujours dans la scène. Loi copiée de
 * `FriseViewport` (`:core:model`), en `Double` et à plancher réglable, tenue égale par le fichier de vecteurs jusqu'à
 * l'intégration. Miroir de `MeeshyTimelineFriseViewport` (iOS).
 */
@Immutable
public data class MeeshyTimelineFriseViewport(val start: Double, val span: Double) {

    public val end: Double get() = start + span

    /** La même fenêtre ramenée dans une scène de [duration] secondes, jamais plus étroite que [minimumSpan] (ni que la scène). */
    public fun clamped(duration: Double, minimumSpan: Double = DEFAULT_MINIMUM_SPAN): MeeshyTimelineFriseViewport {
        val total = maxOf(if (duration.isFinite()) duration else 0.0, 0.0)
        val width = minOf(maxOf(if (span.isFinite()) span else total, minOf(minimumSpan, total)), total)
        val first = minOf(maxOf(if (start.isFinite()) start else 0.0, 0.0), total - width)
        return MeeshyTimelineFriseViewport(first, width)
    }

    /** La position de [seconds] dans la fenêtre : 0 au bord gauche, 1 au bord droit, hors de [0, 1] quand l'instant n'est pas visible. */
    public fun fraction(seconds: Double): Double = if (span <= 0 || !seconds.isFinite()) 0.0 else (seconds - start) / span

    public fun time(atFraction: Double): Double = start + (if (atFraction.isFinite()) atFraction else 0.0).coerceIn(0.0, 1.0) * span

    public fun isShowing(seconds: Double): Boolean = seconds.isFinite() && seconds >= start && seconds <= end

    /** **Pincer** : la fenêtre se resserre ([scale] > 1) ou s'élargit autour de [anchor], qui garde sa place à l'écran. */
    public fun zoomed(
        scale: Double,
        anchor: Double,
        duration: Double,
        minimumSpan: Double = DEFAULT_MINIMUM_SPAN,
    ): MeeshyTimelineFriseViewport {
        if (!scale.isFinite() || scale <= 0 || span <= 0) return clamped(duration, minimumSpan)
        val pivot = (if (anchor.isFinite()) anchor else start).coerceIn(start, end)
        val place = (pivot - start) / span
        val width = MeeshyTimelineFriseViewport(0.0, span / scale).clamped(duration, minimumSpan).span
        return MeeshyTimelineFriseViewport(pivot - place * width, width).clamped(duration, minimumSpan)
    }

    /** **Défiler** de [fraction] de largeur : un glissé vers la droite (fraction positive) montre ce qui précède. */
    public fun panned(fraction: Double, duration: Double, minimumSpan: Double = DEFAULT_MINIMUM_SPAN): MeeshyTimelineFriseViewport =
        MeeshyTimelineFriseViewport(start - (if (fraction.isFinite()) fraction else 0.0) * span, span).clamped(duration, minimumSpan)

    /** La fenêtre qui montre [seconds] : inchangée s'il est visible, sinon la page qui commence (ou finit) à lui. */
    public fun showing(seconds: Double, duration: Double, minimumSpan: Double = DEFAULT_MINIMUM_SPAN): MeeshyTimelineFriseViewport {
        if (!seconds.isFinite() || seconds in start..end) return clamped(duration, minimumSpan)
        val first = if (seconds < start) seconds else seconds - span
        return MeeshyTimelineFriseViewport(first, span).clamped(duration, minimumSpan)
    }

    /** Zoomée quand elle montre moins que la scène entière. */
    public fun isZoomed(duration: Double): Boolean = span < duration - 1e-9

    public companion object {
        /** La fenêtre la plus étroite par défaut : trois secondes. */
        public const val DEFAULT_MINIMUM_SPAN: Double = 3.0

        public fun whole(duration: Double): MeeshyTimelineFriseViewport = MeeshyTimelineFriseViewport(0.0, maxOf(duration, 0.0))
    }
}

/**
 * **La règle graduée** : un pas MAJEUR choisi sur une échelle lisible (1 s → 1 h) pour que deux libellés gardent au moins
 * `labelGap` entre eux et qu'il n'y en ait jamais plus de douze, et des graduations mineures tant qu'elles restent à six dp
 * l'une de l'autre. Loi copiée de `FriseRuler` (`:core:model`) ; les libellés sont à l'hôte (`timeText`). Largeurs en dp :
 * la loi ignore la densité de l'écran. Miroir de `MeeshyTimelineFriseRuler` (iOS).
 */
public object MeeshyTimelineFriseRuler {

    @Immutable
    public data class Tick(val time: Double, val isMajor: Boolean)

    private data class Step(val seconds: Double, val divisions: Int)

    private val scale = listOf(
        Step(1.0, 5), Step(2.0, 4), Step(5.0, 5), Step(10.0, 5), Step(15.0, 3), Step(30.0, 3),
        Step(60.0, 4), Step(120.0, 4), Step(300.0, 5), Step(600.0, 5), Step(900.0, 3), Step(1800.0, 3), Step(3600.0, 4),
    )

    public const val DEFAULT_LABEL_GAP: Float = 44f
    public const val MAXIMUM_LABELS: Double = 12.0
    public const val MINIMUM_MINOR_GAP: Float = 6f

    /** Ce qu'on ajoute à la largeur du plus large libellé pour qu'il respire. */
    public const val LABEL_BREATHING: Float = 8f

    /** L'avance d'un chiffre à chasse fixe, en fraction de la taille de la police. */
    public const val MONOSPACED_ADVANCE: Float = 0.62f

    /** L'écart entre deux libellés : 44, ou la largeur du plus large plus 8. */
    public fun labelGap(widestLabel: Float): Float =
        maxOf(DEFAULT_LABEL_GAP, (if (widestLabel.isFinite()) widestLabel else 0f) + LABEL_BREATHING)

    /** La largeur d'un libellé à chasse fixe de [characters] signes, avant de le dessiner : elle choisit le pas, la police comprise. */
    public fun estimatedLabelWidth(characters: Int, fontSize: Float): Float =
        maxOf(characters, 0) * maxOf(fontSize, 0f) * MONOSPACED_ADVANCE

    public fun majorStep(span: Double, widthDp: Float, labelGap: Float = DEFAULT_LABEL_GAP): Double =
        chosen(span, widthDp, labelGap).seconds

    /** Les graduations de la seule fenêtre VISIBLE. */
    public fun ticks(viewport: MeeshyTimelineFriseViewport, widthDp: Float, labelGap: Float = DEFAULT_LABEL_GAP): List<Tick> {
        if (viewport.span <= 0 || !viewport.span.isFinite() || !viewport.start.isFinite() || widthDp <= 0f) return emptyList()
        val choice = chosen(viewport.span, widthDp, labelGap)
        val minor = choice.seconds / choice.divisions
        val withMinors = (minor / viewport.span * widthDp).toFloat() >= MINIMUM_MINOR_GAP
        val pitch = if (withMinors) minor else choice.seconds
        val perMajor = if (withMinors) choice.divisions else 1
        val first = ceil(viewport.start / pitch - 0.0001).toInt()
        val last = floor(viewport.end / pitch + 0.0001).toInt()
        if (first > last) return emptyList()
        return (first..last).map { rank ->
            val time = minOf(viewport.end, (rank / perMajor) * choice.seconds + (rank % perMajor) * minor)
            Tick(time, rank % perMajor == 0)
        }
    }

    /** La tête a-t-elle franchi une graduation majeure entre deux images ? */
    public fun crossesMajor(origin: Double, target: Double, step: Double): Boolean {
        if (step <= 0 || !origin.isFinite() || !target.isFinite()) return false
        return floor(origin / step) != floor(target / step)
    }

    private fun chosen(span: Double, widthDp: Float, labelGap: Float): Step {
        if (span <= 0 || widthDp <= 0f) return scale.first()
        return scale.firstOrNull { (it.seconds / span * widthDp).toFloat() >= labelGap && span / it.seconds <= MAXIMUM_LABELS }
            ?: scale.last()
    }
}
