package me.meeshy.ui.component.kit

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.stringResource
import kotlinx.coroutines.flow.Flow
import me.meeshy.sdk.translation.TranslationAction
import me.meeshy.sdk.translation.TranslationNews
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.AccessibilityAnnouncer

/**
 * **Le geste de la marque, en actions nommées** (#26430, loi 8) : « Voir en français », « Voir l'original », « Explorer les
 * langues ». Ce qu'un toucher ne peut pas faire (une demande qui court ou qui attend le réseau) ne s'offre pas. Jumeau iOS :
 * `TranslationAccessibilityActions`.
 */
internal data class TranslationSpokenOffer(val name: String, val does: Does) {
    sealed interface Does {
        /** [language] `null` : l'original. */
        data class Show(val language: String?) : Does
        data object Explore : Does
    }

    companion object {
        /** [explore] : le nom de la feuille ; `null` quand elle ne s'ouvre pas ici. */
        fun of(
            action: TranslationAction,
            words: MeeshyTranslationMarkWords,
            explore: String?,
            listens: Boolean = false,
            spoken: (String) -> String,
        ): List<TranslationSpokenOffer> {
            val reading = TranslationMarkReading.of(action, words, listens, spoken) ?: return emptyList()
            val show = (reading.tap as? TranslationMarkReading.Tap.Show)?.let {
                TranslationSpokenOffer(reading.verb ?: words.toggle(MeeshyTranslationMarkMode.Translated), Does.Show(it.language))
            }
            return listOfNotNull(show, explore?.let { TranslationSpokenOffer(it, Does.Explore) })
        }
    }
}

@Composable
internal fun rememberTranslationSpokenOffers(action: TranslationAction, canExplore: Boolean, listens: Boolean = false): List<TranslationSpokenOffer> {
    val locale = LocalConfiguration.current.locales[0]
    val words = rememberTranslationMarkWords()
    val explore = stringResource(R.string.kit_translation_mark_explore).takeIf { canExplore }
    return remember(action, words, explore, listens, locale) {
        TranslationSpokenOffer.of(action, words, explore, listens) { MeeshyTranslationSheetMetrics.spokenLanguage(it, locale) }
    }
}

/** « Traduit en français », « original affiché », ou l'état de la demande, avec les mots de la marque. */
internal fun MeeshyTranslationMarkWords.said(news: TranslationNews, shownIn: (String) -> String, spoken: (String) -> String): String? = when (news) {
    TranslationNews.OriginalShown -> toggleValue(MeeshyTranslationMarkMode.Original)
    is TranslationNews.Shown -> shownIn(spoken(news.language))
    is TranslationNews.Status -> TranslationMarkReading.of(news.action, this, spoken = spoken)?.verb
}

/** Dit à voix haute ce que donnent les gestes de traduction d'un écran, sans déplacer le focus. */
@Composable
public fun TranslationNewsAnnouncer(news: Flow<TranslationNews>) {
    val view = LocalView.current
    val locale = LocalConfiguration.current.locales[0]
    val resources = LocalContext.current.resources
    val words = rememberTranslationMarkWords()
    LaunchedEffect(news, view, words, resources, locale) {
        val announcer = AccessibilityAnnouncer.forView(view)
        news.collect { said ->
            words.said(
                said,
                shownIn = { resources.getString(R.string.a11y_translation_shown_in, it) },
                spoken = { MeeshyTranslationSheetMetrics.spokenLanguage(it, locale) },
            )?.let { announcer.announce(it) }
        }
    }
}
