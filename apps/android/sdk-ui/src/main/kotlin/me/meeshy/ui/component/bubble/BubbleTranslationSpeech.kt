package me.meeshy.ui.component.bubble

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration
import me.meeshy.sdk.translation.TranslationAction
import me.meeshy.ui.component.kit.TranslationSpokenOffer
import me.meeshy.ui.component.kit.provenance
import me.meeshy.ui.component.kit.rememberTranslationMarkWords
import me.meeshy.ui.component.kit.rememberTranslationSpokenOffers

/** « en espagnol », « traduit de l'espagnol » (#26430) ; `null` pour un texte de l'interface, voilé, supprimé ou scellé. */
@Composable
internal fun rememberSpokenProvenance(content: BubbleContent): String? {
    val locale = LocalConfiguration.current.locales[0]
    val words = rememberTranslationMarkWords()
    val isRead = !content.isDeleted && !content.isSystem && !content.isEndToEndSealed && content.blurReveal == null && content.emojiOnlyCount == 0
    val displayed = content.textLanguage ?: content.displayedLanguage
    return remember(isRead, displayed, content.originalLanguage, locale, words) {
        if (isRead) words.provenance(displayed, content.originalLanguage, locale) else null
    }
}

/** Le geste de la marque de CE message, en actions nommées de sa bulle : la suite entière garde le sien sur sa marque. */
@Composable
internal fun rememberTranslationActions(content: BubbleContent, callbacks: BubbleCallbacks): List<BubbleAccessibilityAction> {
    val onShow = callbacks.onShowLanguage
    val onExplore = callbacks.onTranslate
    val action = if (onShow != null && content.offersTranslation) content.markedTranslation else TranslationAction.None
    val offers = rememberTranslationSpokenOffers(action, canExplore = onExplore != null, listens = content.listensToTranslation)
    return remember(offers, onShow, onExplore) {
        offers.map { offer ->
            BubbleAccessibilityAction(offer.name) {
                when (val does = offer.does) {
                    is TranslationSpokenOffer.Does.Show -> onShow?.invoke(does.language)
                    TranslationSpokenOffer.Does.Explore -> onExplore?.invoke()
                }
            }
        }
    }
}
