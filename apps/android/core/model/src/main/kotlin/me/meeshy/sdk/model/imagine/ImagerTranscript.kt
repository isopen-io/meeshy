package me.meeshy.sdk.model.imagine

import me.meeshy.sdk.model.AudioTranscriptCue

/**
 * **Ce que dit un son sur la carte** : la transcription de la piste SERVIE, en phrases minutées. Sans aucun minutage, chaque
 * phrase reçoit une part de la durée proportionnelle à sa longueur. Miroir de `MessageCardTranscript` (iOS).
 */
class ImagerTranscript private constructor(val cues: List<AudioTranscriptCue>) {

    val isUntimed: Boolean get() = cues.all { it.start == null }

    fun timed(totalSeconds: Double?): List<AudioTranscriptCue> {
        if (!isUntimed || totalSeconds == null || !totalSeconds.isFinite() || totalSeconds <= 0) return cues
        val weights = cues.map { maxOf(1, it.text.length).toDouble() }
        val bounds = weights.runningFold(0.0) { elapsed, weight -> elapsed + weight }.map { totalSeconds * it / weights.sum() }
        return cues.mapIndexed { index, cue -> cue.copy(start = bounds[index], end = bounds[index + 1]) }
    }

    /** Les phrases qui se disent dans [window], à cheval comprises ; une phrase sans minutage suit la précédente. */
    fun within(window: CardClipWindow?, totalSeconds: Double?): List<AudioTranscriptCue> {
        val timed = timed(totalSeconds)
        if (window == null) return timed
        val starts = timed.runningFold(0.0) { previous, cue -> cue.start ?: previous }.drop(1)
        return timed.filterIndexed { index, cue ->
            val end = cue.end ?: timed.drop(index + 1).firstNotNullOfOrNull { it.start } ?: totalSeconds ?: Double.POSITIVE_INFINITY
            end > window.start && starts[index] < window.end
        }
    }

    override fun equals(other: Any?): Boolean = other is ImagerTranscript && other.cues == cues

    override fun hashCode(): Int = cues.hashCode()

    companion object {
        /** `null` quand il n'y a rien à lire. */
        fun of(text: String?, segments: List<AudioTranscriptCue> = emptyList()): ImagerTranscript? {
            val spoken = segments.filter { it.text.isNotBlank() }
            val words = spoken.ifEmpty {
                text.orEmpty().split(BLANKS).filter { it.isNotEmpty() }.mapIndexed { index, word -> AudioTranscriptCue(index, word) }
            }
            return AudioTranscriptCue.phrases(words).takeIf { it.isNotEmpty() }?.let(::ImagerTranscript)
        }

        private val BLANKS = Regex("\\s+")
    }
}
