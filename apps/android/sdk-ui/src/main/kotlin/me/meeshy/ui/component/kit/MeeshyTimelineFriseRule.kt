package me.meeshy.ui.component.kit

import androidx.compose.runtime.Immutable
import kotlin.math.abs
import me.meeshy.sdk.model.composer.timeline.SnapCandidate
import me.meeshy.sdk.model.composer.timeline.SnapEngine
import me.meeshy.sdk.model.composer.timeline.TimelineGeometry

/**
 * **La loi pure de la frise** : où va une fenêtre qu'on glisse ou qu'on tire, à quoi elle s'aimante et avec quelle tolérance,
 * ce qu'un pas du lecteur d'écran lui fait, et où vivent les zones des poignées. L'aimant est `SnapEngine` et sa tolérance
 * `TimelineGeometry` (`:core:model`), APPELÉS, jamais recopiés ; `Float` n'existe qu'à cette frontière. Miroir de
 * `MeeshyTimelineFriseRule` (iOS).
 */
@Immutable
public data class MeeshyTimelineFriseRule(val duration: Double, val minimumSpan: Double) {

    /**
     * **La fenêtre après un glissé de [delta] secondes.** Déplacer garde la durée et reste dans la scène ; une poignée ne
     * franchit jamais l'autre (`minimumSpan` les sépare) ni les bords.
     */
    public fun dragged(range: ClosedRange<Double>, part: MeeshyTimelineFrisePart, delta: Double): ClosedRange<Double> {
        val step = if (delta.isFinite()) delta else 0.0
        val floor = minOf(minimumSpan, duration)
        return when (part) {
            MeeshyTimelineFrisePart.Playhead -> range
            MeeshyTimelineFrisePart.Move -> {
                val length = minOf(range.endInclusive - range.start, duration)
                val first = maxOf(0.0, minOf(range.start + step, duration - length))
                first..(first + length)
            }
            MeeshyTimelineFrisePart.Start -> {
                val first = maxOf(0.0, minOf(range.start + step, range.endInclusive - floor))
                minOf(first, range.endInclusive)..range.endInclusive
            }
            MeeshyTimelineFrisePart.End -> {
                val last = minOf(duration, maxOf(range.endInclusive + step, range.start + floor))
                range.start..maxOf(last, range.start)
            }
        }
    }

    /**
     * **Le glissé AIMANTÉ** : le bord qui bouge — début, fin, ou le plus proche des deux pour la barre entière — s'accroche
     * au candidat élu par `SnapEngine` dans la tolérance, puis la fenêtre est bornée comme un glissé libre.
     */
    public fun snapped(
        range: ClosedRange<Double>,
        part: MeeshyTimelineFrisePart,
        delta: Double,
        candidates: List<SnapCandidate>,
        tolerance: Double,
    ): MeeshyTimelineFriseDrag {
        val step = if (delta.isFinite()) delta else 0.0
        val engine = SnapEngine(if (tolerance.isFinite()) tolerance.toFloat() else 0f)
        val correction: Double?
        val byTheEnd: Boolean
        when (part) {
            MeeshyTimelineFrisePart.Playhead -> return MeeshyTimelineFriseDrag(range, null)
            MeeshyTimelineFrisePart.Start -> {
                correction = gap(engine, range.start + step, candidates)
                byTheEnd = false
            }
            MeeshyTimelineFrisePart.End -> {
                correction = gap(engine, range.endInclusive + step, candidates)
                byTheEnd = true
            }
            MeeshyTimelineFrisePart.Move -> {
                val head = gap(engine, range.start + step, candidates)
                val tail = gap(engine, range.endInclusive + step, candidates)
                correction = listOfNotNull(head, tail).minByOrNull { abs(it) }
                byTheEnd = correction != null && correction != head
            }
        }
        val result = dragged(range, part, step + (correction ?: 0.0))
        return MeeshyTimelineFriseDrag(
            range = result,
            snappedTime = if (correction == null) null else if (byTheEnd) result.endInclusive else result.start,
        )
    }

    /** Les points d'accroche d'une piste : la tête, les bords de la scène, les bords et les images clés des AUTRES pistes — jamais les siens. */
    public fun candidates(tracks: List<MeeshyTimelineFriseTrack>, excluding: String, playhead: Double?): List<SnapCandidate> {
        val others = tracks.filter { it.id != excluding }
        val edges = others.flatMap {
            listOf(
                SnapCandidate(SnapCandidate.Kind.CLIP_START, it.range.start.toFloat()),
                SnapCandidate(SnapCandidate.Kind.CLIP_END, it.range.endInclusive.toFloat()),
            )
        }
        val keys = others.flatMap { track -> track.keyframes.map { SnapCandidate(SnapCandidate.Kind.KEYFRAME, it.time.toFloat()) } }
        val scene = listOf(
            SnapCandidate(SnapCandidate.Kind.SLIDE_START, 0f),
            SnapCandidate(SnapCandidate.Kind.SLIDE_END, duration.toFloat()),
        )
        val head = playhead?.let { listOf(SnapCandidate(SnapCandidate.Kind.PLAYHEAD, it.toFloat())) }.orEmpty()
        return scene + head + edges + keys
    }

    /** Un pas de [step] secondes sur la partie : plus tard ([up]) ou plus tôt. */
    public fun adjusted(range: ClosedRange<Double>, part: MeeshyTimelineFrisePart, up: Boolean, step: Double): ClosedRange<Double> {
        val size = abs(if (step.isFinite()) step else 0.0)
        return dragged(range, part, if (up) size else -size)
    }

    /** Début et Fin : la butée la plus lointaine de la partie. */
    public fun jumped(range: ClosedRange<Double>, part: MeeshyTimelineFrisePart, toStart: Boolean): ClosedRange<Double> =
        dragged(range, part, if (toStart) -duration - 1 else duration + 1)

    private fun gap(engine: SnapEngine, raw: Double, candidates: List<SnapCandidate>): Double? {
        val result = engine.snap(raw.toFloat(), candidates)
        return if (result.matched == null) null else result.snappedTime.toDouble() - raw
    }

    /** Ce qu'une poignée prend de la barre (au plus 14, toujours 16 de corps laissés au doigt) et hors d'elle (30), en dp. */
    @Immutable
    public data class HandleZone(val inside: Float, val outside: Float)

    public companion object {
        /** Le pas fin du clavier (Maj + ← →). */
        public const val FINE_STEP: Double = 0.1

        /** La cible d'une poignée : 44 de large, dont 14 dans la barre et 30 dehors. */
        public const val HANDLE_INSIDE: Float = 14f
        public const val HANDLE_OUTSIDE: Float = 30f

        /** La zone d'un losange : 32 de large, le plus proche gagne. */
        public const val KEYFRAME_ZONE: Float = 32f

        /** Ce qu'il reste toujours de la barre au doigt entre ses deux poignées. */
        public const val MINIMUM_BODY: Float = 16f

        private fun cleaned(value: Double): Double = maxOf(if (value.isFinite()) value else 0.0, 0.0)

        /** La loi d'une scène : durée et écart plancher assainis. */
        public fun of(duration: Double, minimumSpan: Double): MeeshyTimelineFriseRule =
            MeeshyTimelineFriseRule(cleaned(duration), cleaned(minimumSpan))

        /**
         * Huit dp de doigt à l'échelle RENDUE, plafonnés à un quart de seconde : la tolérance de `TimelineGeometry`, celle de
         * l'atelier et d'iOS.
         */
        public fun tolerance(span: Double, widthDp: Float): Double {
            if (span <= 0 || !span.isFinite() || widthDp <= 0f) return 0.0
            val zoom = widthDp / (TimelineGeometry.BASE_PIXELS_PER_SECOND * span.toFloat())
            return TimelineGeometry(zoom).dragSnapToleranceSeconds.toDouble()
        }

        public fun handleZone(barWidth: Float): HandleZone {
            val width = maxOf(if (barWidth.isFinite()) barWidth else 0f, 0f)
            return HandleZone(minOf(HANDLE_INSIDE, maxOf(0f, (width - MINIMUM_BODY) / 2)), HANDLE_OUTSIDE)
        }

        /** Le losange touché : le plus proche dans sa zone de 32, ou aucun. */
        public fun keyframe(near: Double, keys: List<MeeshyTimelineFriseKey>, pointsPerSecond: Float): MeeshyTimelineFriseKey? {
            if (pointsPerSecond <= 0f || !near.isFinite()) return null
            val reach = (KEYFRAME_ZONE / 2 / pointsPerSecond).toDouble()
            return keys.filter { abs(it.time - near) <= reach }.minByOrNull { abs(it.time - near) }
        }
    }
}
