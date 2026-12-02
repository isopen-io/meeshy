package me.meeshy.ui.component.kit

import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

/**
 * La loi d'une piste de coupe : bornage de la plage, non-croisement, plancher et plafond de durée, tête, échelle de
 * précision. Pure, sans vue : les temps sont des secondes de la SOURCE, [duration] est la source entière. Pendant iOS :
 * `MeeshyTrimTrackRule`, et mêmes vecteurs.
 */
public class MeeshyTrimTrackRule(duration: Double, minimumSpan: Double, maximumSpan: Double? = null) {
    public val duration: Double = max(duration, 0.0)
    public val minimumSpan: Double = max(minimumSpan, TOLERANCE)
    public val maximumSpan: Double? = maximumSpan?.takeIf { it > 0.0 }?.let { max(it, this.minimumSpan) }

    /** Une source qui ne dépasse pas la durée minimale ne se coupe pas. */
    public val canTrim: Boolean get() = this.duration > this.minimumSpan

    private val fullRange: ClosedFloatingPointRange<Double> get() = 0.0..this.duration

    /** La plage ramenée dans la source, jamais plus courte que le plancher ni plus longue que le plafond. */
    public fun clamped(range: ClosedFloatingPointRange<Double>): ClosedFloatingPointRange<Double> {
        if (!canTrim) return fullRange
        val lower = min(max(range.start, 0.0), duration - minimumSpan)
        val widest = maximumSpan?.let { min(lower + it, duration) } ?: duration
        val upper = min(max(range.endInclusive, lower + minimumSpan), widest)
        return lower..upper
    }

    /** Le début suit le doigt : il ne passe ni sous zéro, ni à moins du plancher de la fin, ni à plus du plafond d'elle. */
    public fun movingStart(time: Double, range: ClosedFloatingPointRange<Double>): ClosedFloatingPointRange<Double> {
        if (!canTrim) return fullRange
        val upper = range.endInclusive
        val lowest = max(0.0, maximumSpan?.let { upper - it } ?: 0.0)
        val highest = max(lowest, upper - minimumSpan)
        return rounded(min(max(time, lowest), highest))..upper
    }

    /** La fin suit le doigt, symétrique : la borne opposée ne bouge jamais. */
    public fun movingEnd(time: Double, range: ClosedFloatingPointRange<Double>): ClosedFloatingPointRange<Double> {
        if (!canTrim) return fullRange
        val lower = range.start
        val lowest = lower + minimumSpan
        val highest = max(lowest, min(duration, maximumSpan?.let { lower + it } ?: duration))
        return lower..rounded(min(max(time, lowest), highest))
    }

    public fun moving(part: MeeshyTrimTrackPart, time: Double, range: ClosedFloatingPointRange<Double>): ClosedFloatingPointRange<Double> =
        when (part) {
            MeeshyTrimTrackPart.Start -> movingStart(time, range)
            MeeshyTrimTrackPart.End -> movingEnd(time, range)
            MeeshyTrimTrackPart.Playhead -> range
        }

    /** La butée que [requested] atteint ou dépasse : le bord de la source, le plancher ou le plafond de durée. */
    public fun stop(part: MeeshyTrimTrackPart, requested: Double, range: ClosedFloatingPointRange<Double>): MeeshyTrimTrackStop? {
        if (!canTrim) return null
        return when (part) {
            MeeshyTrimTrackPart.Start -> startStop(requested, range)
            MeeshyTrimTrackPart.End -> endStop(requested, range)
            MeeshyTrimTrackPart.Playhead -> null
        }
    }

    private fun startStop(requested: Double, range: ClosedFloatingPointRange<Double>): MeeshyTrimTrackStop? {
        val upper = range.endInclusive
        val widest = maximumSpan?.let { upper - it } ?: 0.0
        return when {
            widest > 0.0 && requested <= widest + TOLERANCE -> MeeshyTrimTrackStop.Ceiling
            requested <= TOLERANCE -> MeeshyTrimTrackStop.Edge
            requested >= upper - minimumSpan - TOLERANCE -> MeeshyTrimTrackStop.Floor
            else -> null
        }
    }

    private fun endStop(requested: Double, range: ClosedFloatingPointRange<Double>): MeeshyTrimTrackStop? {
        val lower = range.start
        val widest = maximumSpan?.let { lower + it } ?: duration
        return when {
            widest < duration && requested >= widest - TOLERANCE -> MeeshyTrimTrackStop.Ceiling
            requested >= duration - TOLERANCE -> MeeshyTrimTrackStop.Edge
            requested <= lower + minimumSpan + TOLERANCE -> MeeshyTrimTrackStop.Floor
            else -> null
        }
    }

    /** Un cran du lecteur d'écran, du clavier ou d'un balayage : la poignée ou la tête, de [step]. */
    public fun adjusted(
        part: MeeshyTrimTrackPart,
        up: Boolean,
        step: Double,
        range: ClosedFloatingPointRange<Double>,
        playhead: Double,
        selection: MeeshyTrimTrackSelection = MeeshyTrimTrackSelection.Kept,
    ): MeeshyTrimTrackPosition {
        val delta = if (up) step else -step
        return when (part) {
            MeeshyTrimTrackPart.Start -> MeeshyTrimTrackPosition(movingStart(range.start + delta, range), playhead)
            MeeshyTrimTrackPart.End -> MeeshyTrimTrackPosition(movingEnd(range.endInclusive + delta, range), playhead)
            MeeshyTrimTrackPart.Playhead -> MeeshyTrimTrackPosition(range, playhead(playhead + delta, range, selection))
        }
    }

    /** La tête ne sort jamais de la plage gardée ; en retrait, de la source. */
    public fun playhead(
        time: Double,
        range: ClosedFloatingPointRange<Double>,
        selection: MeeshyTrimTrackSelection = MeeshyTrimTrackSelection.Kept,
    ): Double {
        val bounds = if (selection == MeeshyTrimTrackSelection.Kept) range else fullRange
        return rounded(min(bounds.endInclusive, max(bounds.start, time)))
    }

    /** L'échelle de la loupe, depuis celle de la piste entière. */
    public fun preciseScale(pointsPerSecond: Float): Float = max(pointsPerSecond * PRECISE_ZOOM, MINIMUM_PRECISE_POINTS_PER_SECOND)

    /** En précision, la règle suit le doigt sous le trait fixe : vers la droite, un instant antérieur passe sous le trait. */
    public fun preciseTime(anchor: Double, translation: Float, pointsPerSecond: Float): Double {
        if (pointsPerSecond <= 0f) return anchor
        return anchor - translation.toDouble() / pointsPerSecond.toDouble()
    }

    /** Ce que la loupe montre : la fenêtre de temps qui tient dans la piste autour du trait fixe. */
    public fun precisionWindow(anchor: Double, width: Float, pointsPerSecond: Float): ClosedFloatingPointRange<Double> {
        if (pointsPerSecond <= 0f || width <= 0f) return anchor..anchor
        val half = width.toDouble() / 2.0 / pointsPerSecond.toDouble()
        return (anchor - half)..(anchor + half)
    }

    /** Au plus un changement par image, et seulement si la plage bornée change. */
    public fun shouldEmit(previous: ClosedFloatingPointRange<Double>, next: ClosedFloatingPointRange<Double>): Boolean =
        clamped(previous) != clamped(next)

    override fun equals(other: Any?): Boolean =
        other is MeeshyTrimTrackRule && other.duration == duration && other.minimumSpan == minimumSpan && other.maximumSpan == maximumSpan

    override fun hashCode(): Int = 31 * (31 * duration.hashCode() + minimumSpan.hashCode()) + (maximumSpan?.hashCode() ?: 0)

    public companion object {
        /** Le balayage du lecteur d'écran sur la tête, Page préc. / suiv. : une seconde. */
        public const val COARSE_STEP: Double = 1.0

        /** Maj + flèche : un centième de seconde. */
        public const val FINE_STEP: Double = 0.01

        /** Le pas d'une flèche et d'un balayage de poignée : un dixième de seconde. */
        public const val DEFAULT_STEP: Double = 0.1

        /** Le facteur de la loupe de précision. */
        public const val PRECISE_ZOOM: Float = 40f

        /** Le plancher de l'échelle de précision : un point n'y vaut jamais plus de deux millisecondes. */
        public const val MINIMUM_PRECISE_POINTS_PER_SECOND: Float = 500f

        /** Les temps se posent à la milliseconde : 0,1 + 0,2 vaut 0,3. */
        public const val RESOLUTION: Double = 1000.0

        private const val TOLERANCE: Double = 1e-9
        private const val HALF: Double = 0.5

        internal fun rounded(time: Double): Double {
            val magnitude = floor(abs(time) * RESOLUTION + HALF) / RESOLUTION
            return if (time < 0.0) -magnitude else magnitude
        }
    }
}

/**
 * Où la piste pose le temps : le contenu occupe [width], en retrait de [inset] de chaque côté — la place d'une poignée, qui
 * se tient HORS de la plage. Pendant iOS : `MeeshyTrimTrackGeometry(totalWidth:inset:duration:)`.
 */
public class MeeshyTrimTrackGeometry(totalWidth: Float, public val inset: Float, public val duration: Double) {
    public val width: Float = max(1f, totalWidth - inset * 2f)

    public val pointsPerSecond: Float get() = if (duration > 0.0) width / duration.toFloat() else 0f

    /** L'abscisse d'un instant dans le contenu, depuis son bord gauche. */
    public fun offset(forTime: Double): Float = min(max(forTime, 0.0), duration).toFloat() * pointsPerSecond

    /** L'abscisse d'un instant dans la piste entière. */
    public fun x(forTime: Double): Float = inset + offset(forTime)

    /** L'instant sous une abscisse de la piste entière, borné à la source. */
    public fun time(atX: Float): Double {
        if (pointsPerSecond <= 0f) return 0.0
        return min(max(0.0, ((atX - inset) / pointsPerSecond).toDouble()), duration)
    }

    override fun equals(other: Any?): Boolean =
        other is MeeshyTrimTrackGeometry && other.width == width && other.inset == inset && other.duration == duration

    override fun hashCode(): Int = 31 * (31 * width.hashCode() + inset.hashCode()) + duration.hashCode()
}
