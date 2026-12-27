package me.meeshy.app.stories

import androidx.compose.runtime.Immutable
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.lang.LanguageResolver.ContentLanguagePreferences
import me.meeshy.sdk.lang.ReaderPrism
import me.meeshy.sdk.lang.displayed
import me.meeshy.sdk.model.StoryDerivedContent
import me.meeshy.sdk.model.StoryItem
import me.meeshy.sdk.translation.TranslationDisplay.ContentKind

/** A story slide's text resolved through the Prisme Linguistique. */
@Immutable
data class ResolvedStoryText(
    val content: String,
    val isTranslated: Boolean,
    val languageCode: String? = null,
)

private data class StoryTranslationLike(
    override val targetLanguage: String,
    override val translatedContent: String,
) : LanguageResolver.TranslationLike

/**
 * Prisme Linguistique resolution for a story slide's text.
 *
 * Rule 1: when no translation targets a preferred language, the ORIGINAL content
 * is shown ([isTranslated] = false) — never an arbitrary translation.
 * Rule 3: the slide's original language competes at its own RANK — a French story read by
 * `["fr", "en"]` stays French even when an English translation exists.
 *
 * [overrideLanguage] is the ephemeral "Exploration" pick from the language
 * bar (iOS `sessionLanguageOverride` parity): it is tried FIRST, without
 * removing the user's preference chain — an override with no matching
 * translation falls back to the normal Prisme resolution.
 */
object StoryContentResolver {

    /** Les langues que la story montre sans geste ; vide : l'original est servi. */
    fun readerLanguages(prefs: ContentLanguagePreferences): List<String> =
        ReaderPrism.displayed(prefs, ContentKind.STORY)

    /**
     * Ce que la scène rend en légende : une légende dérivée des objets texte (l'index de recherche
     * de la passerelle) n'est jamais rendue, la scène la montre déjà.
     */
    fun resolve(
        item: StoryItem,
        prefs: ContentLanguagePreferences,
        overrideLanguage: String? = null,
    ): ResolvedStoryText {
        val resolved = resolveContent(item, prefs, overrideLanguage)
        val overlayTexts = item.storyEffects?.textObjects.orEmpty().map { it.text }
        val caption = StoryDerivedContent.caption(item.content, resolved.content, overlayTexts).orEmpty()
        return resolved.copy(content = caption)
    }

    private fun resolveContent(
        item: StoryItem,
        prefs: ContentLanguagePreferences,
        overrideLanguage: String?,
    ): ResolvedStoryText {
        val original = item.content.orEmpty()
        if (StoryLanguageOverride.isOriginal(overrideLanguage)) {
            return ResolvedStoryText(content = original, isTranslated = false, languageCode = null)
        }
        val candidates = item.translations.orEmpty().map {
            StoryTranslationLike(targetLanguage = it.language, translatedContent = it.content)
        }
        val overrideMatch = overrideLanguage?.let { override ->
            candidates.firstOrNull {
                it.targetLanguage.equals(override, ignoreCase = true) &&
                    it.translatedContent.isNotBlank()
            }
        }
        val match = overrideMatch ?: LanguageResolver.preferredTranslation(candidates, prefs, item.originalLanguage, ContentKind.STORY)
        return if (match != null) {
            ResolvedStoryText(
                content = match.translatedContent,
                isTranslated = true,
                languageCode = match.targetLanguage,
            )
        } else {
            ResolvedStoryText(content = original, isTranslated = false, languageCode = null)
        }
    }
}
