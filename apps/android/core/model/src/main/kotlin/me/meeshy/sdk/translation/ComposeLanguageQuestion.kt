package me.meeshy.sdk.translation

import me.meeshy.sdk.lang.LanguageCodeNormalizer
import me.meeshy.sdk.model.LanguageData

/**
 * La question de langue à l'envoi : « Ce message semble être en anglais. » (#26317)
 *
 * Miroir de `packages/shared/utils/compose-language-question.ts`, qui fait foi ; vecteurs
 * `fixtures/reading-modes/compose-language-question.vectors.json`. Une détection ne change
 * jamais la langue en silence : elle pose une question, une fois par brouillon.
 */
object ComposeLanguageQuestion {
    const val CONFIDENCE = 0.9
    const val MINIMUM_LETTERS = 12

    /** Une lettre chinoise, japonaise, coréenne ou thaïe porte plus qu'une lettre latine. */
    const val MINIMUM_DENSE_LETTERS = 6

    private val EMAILS = Regex("[^\\s@]+@[^\\s@]+\\.[^\\s@]+")
    private val LINKS = Regex("(?i)(?:https?://|www\\.)\\S+")
    private val HANDLES = Regex("[@#][\\p{L}\\p{N}_.-]+")
    private val DENSE_SCRIPTS = setOf(
        Character.UnicodeScript.HAN,
        Character.UnicodeScript.HIRAGANA,
        Character.UnicodeScript.KATAKANA,
        Character.UnicodeScript.HANGUL,
        Character.UnicodeScript.THAI,
    )

    data class Detection(val language: String, val confidence: Double)

    /** La langue à proposer, ou `null` : on envoie sans rien demander. */
    fun resolve(text: String, declared: String, isDeclaredByHand: Boolean, wasAnswered: Boolean, detected: Detection?): String? {
        if (isDeclaredByHand || wasAnswered || detected == null || detected.confidence < CONFIDENCE) return null
        val language = LanguageCodeNormalizer.normalize(detected.language) ?: return null
        if (language !in LanguageData.supportedCodeSet || language == LanguageCodeNormalizer.normalize(declared)) return null
        return language.takeIf { speaksEnough(text) }
    }

    /** Liens, adresses, mentions, mots-dièse, emojis et chiffres ne disent rien d'une langue. */
    fun speaksEnough(text: String): Boolean {
        val spoken = listOf(EMAILS, LINKS, HANDLES).fold(text) { left, silent -> silent.replace(left, " ") }
        val points = spoken.codePoints().toArray()
        return points.count { Character.UnicodeScript.of(it) in DENSE_SCRIPTS } >= MINIMUM_DENSE_LETTERS ||
            points.count(Character::isLetter) >= MINIMUM_LETTERS
    }
}
