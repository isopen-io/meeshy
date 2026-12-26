package me.meeshy.sdk.lang

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.dropWhile
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import me.meeshy.sdk.translation.TranslationDisplay
import me.meeshy.sdk.translation.TranslationDisplaySettings
import me.meeshy.sdk.translation.TranslationEngine

/**
 * Les langues qu'un écran a le droit de montrer, sous la forme de préférences : tout résolveur qui descend les
 * préférences d'un lecteur les suit telles quelles. Vide : l'original.
 */
class DisplayedLanguages(val languages: List<String>) : LanguageResolver.ContentLanguagePreferences {
    override val systemLanguage: String? = null
    override val regionalLanguage: String? = null
    override val customDestinationLanguage: String? = null

    override fun equals(other: Any?): Boolean = other is DisplayedLanguages && other.languages == languages
    override fun hashCode(): Int = languages.hashCode()
}

/**
 * **La porte d'AFFICHAGE (#26314) : les langues qu'un écran montre sans geste.**
 *
 * [ReaderPrism.resolve] reste entier : il dit ce que la personne sait lire, donc ce qu'on lui PROPOSE. Ce qu'un écran
 * affiche, joue ou grave descend [displayed] — vide par défaut, et une liste vide fait servir l'original par tous les
 * résolveurs. Des préférences déjà passées par la porte se rendent telles quelles. Miroir de
 * `packages/shared/utils/translation-display-gate.ts`, qui fait foi (vecteurs `translation-display-gate.vectors.json`).
 */
fun ReaderPrism.displayed(
    prefs: LanguageResolver.ContentLanguagePreferences?,
    kind: TranslationDisplay.ContentKind,
    conversationId: String? = null,
): List<String> {
    if (prefs is DisplayedLanguages) return prefs.languages
    val settings = TranslationDisplaySettings.settings(conversationId)
    val readable = prefs?.let { resolve(it, java.util.Locale.getDefault()) }.orEmpty()
    return displayed(readable, kind, settings, TranslationDisplaySettings.interfaceLanguage.value)
}

/** La décision elle-même, pure. */
fun ReaderPrism.displayed(
    readerLanguages: List<String>,
    kind: TranslationDisplay.ContentKind,
    settings: TranslationDisplaySettings.Settings,
    interfaceLanguage: String?,
): List<String> {
    val languages = TranslationDisplay.automaticLanguages(interfaceLanguage, readerLanguages)
    return when (TranslationDisplay.mode(settings.conversation, settings.account).first) {
        TranslationDisplay.Mode.ORIGINAL -> emptyList()
        TranslationDisplay.Mode.TRANSLATED -> languages
        TranslationDisplay.Mode.RULES -> bounded(languages, settings.rules, kind)
    }
}

private fun bounded(languages: List<String>, rules: List<TranslationDisplay.DefaultRule>, kind: TranslationDisplay.ContentKind): List<String> {
    val open = rules.filter { (it.kind == null || it.kind == kind) && (it.engine == null || it.engine == TranslationEngine.MEESHY) }
    if (open.isEmpty()) return emptyList()
    return languages.map { target ->
        PrismRank.bounded(
            target,
            open.filter { LanguageCodeNormalizer.normalizeForDedup(it.target) == target }
                .map { LanguageCodeNormalizer.normalizeForDedup(it.source) },
        )
    }
}

/** Les mêmes préférences, réduites à ce que l'écran a le droit de montrer. */
fun LanguageResolver.ContentLanguagePreferences?.displayed(
    kind: TranslationDisplay.ContentKind,
    conversationId: String? = null,
): DisplayedLanguages = DisplayedLanguages(ReaderPrism.displayed(this, kind, conversationId))

/**
 * Le lecteur, réémis quand ce qu'un écran a le droit de lui montrer change : une projection suivie se refait. Le lecteur
 * présent part tout de suite : la première image d'un écran n'attend rien de plus qu'avant.
 */
fun <U> StateFlow<U>.followingTranslationDisplay(): Flow<U> = flow {
    val seen = Triple(value, TranslationDisplaySettings.state.value, TranslationDisplaySettings.interfaceLanguage.value)
    emit(seen.first)
    emitAll(
        combine(this@followingTranslationDisplay, TranslationDisplaySettings.state, TranslationDisplaySettings.interfaceLanguage, ::Triple)
            .dropWhile { it == seen }
            .map { it.first },
    )
}
