package me.meeshy.sdk.model.media

import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

/**
 * La FORME de la piste d'un lecteur selon la nature de l'audio (directive porteur du 2026-12-05, #21701) : un talkie
 * montre un spectre de l'instant, un vocal et une messagerie l'onde coloriée qui avance, un fichier une capsule qui se
 * remplit et décompte le temps restant. Une forme par nature, jamais une annotation posée sur un lecteur commun.
 */
enum class AudioTrackShape {
    WAVE,
    SPECTRUM,
    CAPSULE,
    ;

    /**
     * Seule l'onde porte son compteur (la durée, qui décompte en lecture) en son centre. Le spectre garde son centre
     * libre (sa barre centrale est l'instant) et porte ses deux horloges à ses bords ([AudioTalkieClocks]) ; la capsule
     * porte son propre horodateur.
     */
    val showsCenteredCounter: Boolean get() = this == WAVE

    companion object {
        fun of(presentation: AudioPresentation): AudioTrackShape = when (presentation) {
            AudioPresentation.VOICE, AudioPresentation.VOICEMAIL -> WAVE
            AudioPresentation.TALKIE -> SPECTRUM
            AudioPresentation.FILE -> CAPSULE
        }
    }
}

/**
 * Le spectre du talkie : quelques barres symétriques qui représentent le son joué À L'INSTANT, lues dans une fenêtre
 * d'échantillons autour de la tête de lecture. Statique : il ne bouge que si la position bouge.
 */
object TalkieSpectrum {
    const val BAR_COUNT: Int = 11
    const val MIN_BAR_DP: Float = 3f
    const val MAX_BAR_DP: Float = 22f
    const val BAR_WIDTH_DP: Float = 4f
    const val BAR_GAP_DP: Float = 3f

    private const val WINDOW_FRACTION = 0.06
    private const val EDGE_FLOOR = 0.35
    private const val CURVE_EXPONENT = 0.65
    private const val FALLBACK_LEVEL = 0.35f

    /**
     * Le spectre EN DIRECT d'un message talkie qui joue (#21856) : le niveau du son émis par le lecteur, lu à chaque image,
     * posé en miroir par la loi de l'onde du talkie direct ([me.meeshy.sdk.model.relation.TalkieWaveLaw.mirroredBarHeights]).
     */
    fun liveHeightsDp(level: Float, timeSeconds: Double): List<Float> =
        me.meeshy.sdk.model.relation.TalkieWaveLaw.mirroredBarHeights(level, BAR_COUNT, timeSeconds, MIN_BAR_DP, MAX_BAR_DP)

    fun heightsDp(samples: List<Float>, fraction: Double): List<Float> {
        val half = BAR_COUNT / 2
        val position = if (fraction.isNaN()) 0.0 else fraction.coerceIn(0.0, 1.0)
        val side = List(half + 1) { distance -> barDp(sampleAt(samples, position, distance, half), distance, half) }
        return side.drop(1).reversed() + side
    }

    private fun sampleAt(samples: List<Float>, position: Double, distance: Int, half: Int): Float {
        if (samples.isEmpty()) return FALLBACK_LEVEL
        val offset = WINDOW_FRACTION * distance / max(1, half)
        val ahead = samples[indexOf(samples.size, position + offset)]
        val behind = samples[indexOf(samples.size, position - offset)]
        return ((ahead + behind) / 2f).coerceIn(0f, 1f)
    }

    private fun indexOf(size: Int, at: Double): Int = min(size - 1, max(0, (at.coerceIn(0.0, 1.0) * size).toInt()))

    private fun barDp(level: Float, distance: Int, half: Int): Float {
        val envelope = 1.0 - (1.0 - EDGE_FLOOR) * distance / max(1, half)
        val curved = level.toDouble().pow(CURVE_EXPONENT) * envelope
        return (MIN_BAR_DP + (MAX_BAR_DP - MIN_BAR_DP) * curved).toFloat().coerceIn(MIN_BAR_DP, MAX_BAR_DP)
    }
}

/**
 * La capsule d'un fichier audio : un cercle allongé qui se remplit avec l'avancement et porte le titre ; son
 * horodateur annonce la durée au repos puis DÉCROÎT pendant la lecture.
 */
object AudioFileCapsule {
    const val HEIGHT_DP: Float = 28f
    const val COMPACT_HEIGHT_DP: Float = 26f
    const val TITLE_FONT_SP: Float = 12f
    const val CLOCK_FONT_SP: Float = 11f
    private const val MINUS = "−"

    fun cornerRadiusDp(isCompact: Boolean = false): Float = heightDp(isCompact) / 2f

    fun heightDp(isCompact: Boolean): Float = if (isCompact) COMPACT_HEIGHT_DP else HEIGHT_DP

    fun remainingSeconds(durationSeconds: Double, elapsedSeconds: Double): Double {
        val elapsed = if (elapsedSeconds.isNaN()) 0.0 else elapsedSeconds
        return max(0.0, durationSeconds - elapsed)
    }

    fun clockLabel(durationSeconds: Double, elapsedSeconds: Double): String? {
        if (durationSeconds.isNaN() || durationSeconds.isInfinite()) return null
        val started = !elapsedSeconds.isNaN() && elapsedSeconds > 0.0
        if (!started) return formatLongMediaDuration(durationSeconds)
        return formatLongMediaDuration(remainingSeconds(durationSeconds, elapsedSeconds))?.let { MINUS + it }
    }
}
