package me.meeshy.sdk.model.suggestedreplies

import java.text.Normalizer
import java.util.concurrent.ConcurrentHashMap

/**
 * La lecture d'un texte par le plancher des réponses suggérées, miroir de `packages/shared/utils/suggested-replies/text.ts`.
 *
 * NORMALISATION : NFD, retrait des marques combinantes latines (U+0300–U+036F), des voyelles brèves et signes arabes
 * (U+064B–U+065F, U+0670) et du tatweel (U+0640), minuscules (`Locale.ROOT`), puis `œ`→`oe`, `æ`→`ae`, `ٱ`→`ا`, `ى`→`ي`,
 * `ة`→`ه`. MOTS : suites maximales de lettres (L) et de chiffres décimaux (Nd). QUESTION : la dernière suite de ponctuation
 * finale contient un point d'interrogation ; à défaut, le texte commence par `¿`.
 *
 * Les espaces sont ceux de JavaScript (`\s`, `trim()`), pas ceux de Kotlin ni de `java.util.regex` : une espace insécable
 * ou un séparateur de ligne U+2028 se lisent pareil sur les trois plateformes.
 */
public object SuggestedReplyText {

    private val STRIPPED_MARKS = Regex("[\\u0300-\\u036f\\u064b-\\u065f\\u0670\\u0640]")

    private val FOLDED: Map<Char, String> = mapOf('œ' to "oe", 'æ' to "ae", 'ٱ' to "ا", 'ى' to "ي", 'ة' to "ه")

    private val WORD = Regex("[\\p{L}\\p{Nd}]+")

    private val TERMINALS: Set<Char> = setOf('.', '!', '?', '؟', '？', '…', '。', '！')

    private val QUESTION_MARKS: Set<Char> = setOf('?', '؟', '？')

    private val phraseTokens = ConcurrentHashMap<String, List<String>>()

    public fun normalize(text: String): String {
        val lowered = STRIPPED_MARKS.replace(Normalizer.normalize(text, Normalizer.Form.NFD), "").lowercase()
        return buildString(lowered.length) {
            lowered.forEach { character -> append(FOLDED[character] ?: character.toString()) }
        }
    }

    public fun tokens(text: String): List<String> = WORD.findAll(normalize(text)).map { it.value }.toList()

    public fun isQuestion(text: String): Boolean {
        val last = text.indexOfLast { it in TERMINALS }
        if (last < 0) return jsTrimStart(text).startsWith('¿')
        return text.substring(0, last + 1).takeLastWhile { it in TERMINALS }.any { it in QUESTION_MARKS }
    }

    /** Le texte contient-il l'une des expressions, mot pour mot et à la suite ? */
    public fun containsPhrase(textTokens: List<String>, phrases: List<String>): Boolean = phrases.any { phrase ->
        val needle = phraseTokens.getOrPut(phrase) { tokens(phrase) }
        needle.isNotEmpty() && needle.size <= textTokens.size &&
            (0..textTokens.size - needle.size).any { start -> needle.indices.all { textTokens[start + it] == needle[it] } }
    }

    /** Le code de base d'une langue : `pt-BR` → `pt`, `FR` → `fr` ; `null` pour une langue vide. */
    public fun baseLanguage(language: String?): String? =
        jsTrim(language.orEmpty()).lowercase().split('-', '_').first().ifEmpty { null }

    internal fun isJsWhitespace(character: Char): Boolean = when (character) {
        '\u0009', '\u000A', '\u000B', '\u000C', '\u000D', '\uFEFF', '\u2028', '\u2029' -> true
        else -> character.category == CharCategory.SPACE_SEPARATOR
    }

    internal fun jsTrim(text: String): String = text.trim { isJsWhitespace(it) }

    internal fun jsTrimStart(text: String): String = text.trimStart { isJsWhitespace(it) }

    /** `text.replace(/\s+/g, ' ')`. */
    internal fun collapseWhitespace(text: String): String = buildString(text.length) {
        var previousWasSpace = false
        text.forEach { character ->
            val space = isJsWhitespace(character)
            if (!space) append(character) else if (!previousWasSpace) append(' ')
            previousWasSpace = space
        }
    }

    /** `text.split(/\s+/).filter((word) => word.length > 0)`. */
    internal fun words(text: String): List<String> = collapseWhitespace(text).split(' ').filter { it.isNotEmpty() }
}
