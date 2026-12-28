package me.meeshy.sdk.model

import me.meeshy.sdk.lang.LanguageCodeNormalizer

/**
 * **La transcription d'un vocal** (#26780) : les langues que sa rangée de drapeaux offre, et ce qu'on en lit quand elle est
 * longue. Miroir de `packages/shared/utils/voice-transcript.ts` (jumeau Swift : `VoiceTranscriptLaw`), éprouvé par les
 * vecteurs `voice-languages` et `transcript-fold`. Toute évolution touche les trois.
 */
public object VoiceTranscriptLaw {

    /** Au-delà, une transcription se replie. En unités UTF-16 : un compte de mots ne dirait rien du chinois ni du thaï. */
    public const val LONG_TRANSCRIPT_THRESHOLD: Int = 255

    /** `shown[i]` est le segment `i`, entier ou coupé : son index et ses bornes restent ceux de la transcription. */
    public data class Folded(val isLong: Boolean, val shown: List<String>)

    /**
     * La langue parlée, puis chaque piste traduite, une fois par langue et rangées par langue. Moins de deux langues :
     * aucune, il n'y a rien à choisir.
     */
    public fun languages(origin: String?, tracks: Collection<String>): List<String> {
        if (origin.isNullOrBlank()) return emptyList()
        val spoken = LanguageCodeNormalizer.normalizeForDedup(origin)
        val translated = tracks.filter { it.isNotBlank() }
            .sortedWith(compareBy({ LanguageCodeNormalizer.normalizeForDedup(it) }, { it }))
            .distinctBy { LanguageCodeNormalizer.normalizeForDedup(it) }
            .filter { LanguageCodeNormalizer.normalizeForDedup(it) != spoken }
        return if (translated.isEmpty()) emptyList() else listOf(origin) + translated
    }

    /** Ce qui se lit de la transcription repliée ; courte, elle se rend telle quelle. */
    public fun fold(segments: List<String>): Folded {
        var used = 0
        segments.forEachIndexed { index, segment ->
            val text = segment.trim()
            if (text.isEmpty()) return@forEachIndexed
            val whole = used + separator(used) + text.length
            if (whole > LONG_TRANSCRIPT_THRESHOLD) return Folded(isLong = true, shown = ended(segments.take(index), cut(text, used)))
            used = whole
        }
        return Folded(isLong = false, shown = segments)
    }

    /** Le segment coupé garde ses bornes : le karaoké l'allume et le toucher s'y place comme s'il était entier. */
    public fun excerpt(segments: List<MessageTranscriptionSegment>, shown: List<String>): List<MessageTranscriptionSegment> =
        segments.zip(shown) { segment, text -> if (segment.text == text) segment else segment.copy(text = text) }

    private fun separator(used: Int): Int = if (used == 0) 0 else 1

    private fun ended(whole: List<String>, cut: String): List<String> {
        val kept = if (cut.isEmpty()) whole else whole + cut
        val last = kept.lastOrNull() ?: return kept
        return kept.dropLast(1) + (last.trimEnd() + "\u2026")
    }

    /** Au mot ; net seulement quand il n'y a pas de mot où couper et que presque rien ne se lirait sans lui. */
    private fun cut(text: String, used: Int): String {
        val room = LONG_TRANSCRIPT_THRESHOLD - used - separator(used)
        val words = cutAtWord(text, room)
        return if (words.isEmpty() && used * 2 < LONG_TRANSCRIPT_THRESHOLD) cutClean(text, room) else words
    }

    private fun cutAtWord(text: String, room: Int): String {
        val blank = text.take(maxOf(0, room + 1)).indexOfLast { it.isWhitespace() }
        return text.take(maxOf(0, blank)).trimEnd()
    }

    private fun cutClean(text: String, room: Int): String =
        text.take(if (text[room - 1].isHighSurrogate()) room - 1 else room)
}
