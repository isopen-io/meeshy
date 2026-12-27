package me.meeshy.ui.component.kit

import me.meeshy.sdk.lang.LanguageCodeNormalizer
import java.text.Normalizer
import java.util.Locale

/**
 * **Le nom d'une langue, accordé pour la marque de traduction** : « de l'italien » / « en italien », « from Italian » / « in
 * Italian ». La marque reçoit ce nom déjà accordé et ne le recompose jamais (K51). C'est de la grammaire, pas du texte de
 * produit : le nom vient du système. Jumeau iOS : `TranslationLanguagePhrase`.
 */
internal object TranslationLanguagePhrase {

    enum class Role {
        /** « Traduit de l'italien ». */
        SOURCE,

        /** « Original en italien ». */
        ORIGINAL,
    }

    fun phrase(code: String, role: Role, locale: Locale): String {
        val name = MeeshyTranslationSheetMetrics.spokenLanguage(code, locale)
        val isSource = role == Role.SOURCE
        return when (locale.language) {
            "fr" -> name.lowercase(locale).let { if (!isSource) "en $it" else if (it.startsWithVowel()) "de l'$it" else "du $it" }
            "it" -> name.lowercase(locale).let { if (!isSource) "in $it" else if (it.startsWithVowel()) "dall'$it" else "dal $it" }
            "es" -> name.lowercase(locale).let { if (isSource) "del $it" else "en $it" }
            "pt" -> name.lowercase(locale).let { if (isSource) "do $it" else "em $it" }
            "de" -> if (isSource) "aus dem ${if (name.endsWith("isch")) name + "en" else name}" else "auf $name"
            "ar" -> if (isSource) "من $name" else "ب$name"
            else -> if (isSource) "from $name" else "in $name"
        }
    }

    private fun String.startsWithVowel(): Boolean =
        Normalizer.normalize(this, Normalizer.Form.NFD).firstOrNull()?.lowercaseChar()?.let { it in "aeiou" } == true
}

/**
 * Ce que la bulle dit de sa langue (#26430) : « en espagnol » pour un original, « traduit de l'espagnol » pour une
 * traduction ; `null` quand l'original est déjà dans la langue de l'interface, ou que rien n'est connu.
 */
internal fun MeeshyTranslationMarkWords.provenance(displayed: String?, original: String?, locale: Locale): String? {
    if (original.isNullOrBlank()) return null
    val isTranslated = displayed != null && !displayed.isSameLanguage(original)
    return when {
        isTranslated ->
            mention(MeeshyTranslationMarkMode.Translated, TranslationLanguagePhrase.phrase(original, TranslationLanguagePhrase.Role.SOURCE, locale))
                .replaceFirstChar { it.lowercase(locale) }
        original.isSameLanguage(locale.language) -> null
        else -> TranslationLanguagePhrase.phrase(original, TranslationLanguagePhrase.Role.ORIGINAL, locale)
    }
}

private fun String.isSameLanguage(other: String): Boolean =
    LanguageCodeNormalizer.normalizeForDedup(this) == LanguageCodeNormalizer.normalizeForDedup(other)
