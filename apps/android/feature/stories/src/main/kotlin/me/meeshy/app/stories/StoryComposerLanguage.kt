package me.meeshy.app.stories

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.graphics.Color
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.sdk.translation.ComposeLanguageDraft
import me.meeshy.ui.component.composer.ComposeLanguageQuestionSheet
import me.meeshy.ui.component.composer.ComposerLanguagePill
import me.meeshy.ui.theme.MeeshyPalette

/**
 * Ce que l'auteur a écrit sans en dire la langue (#26317) : le texte du post, les légendes, les textes posés. Un texte dont
 * la langue a été choisie à la main garde la sienne et ne fait poser aucune question.
 */
internal fun StoryComposerUiState.undeclaredText(): String {
    val scene = deck.slides.flatMap { slide -> listOf(slide.text) + slide.elements.filter { it.sourceLanguage == null }.map { it.text } }
    return (listOfNotNull(postText.takeIf { writesPostText }) + scene).filter(String::isNotBlank).joinToString("\n")
}

/** Le brouillon garde aussi la langue choisie à la pastille. */
internal fun StoryComposerUiState.formatDraft(language: ComposeLanguageDraft): StoryDraftFormat =
    formatDraft().copy(language = language.state.value.language.chosen)

/** « Ce texte semble être en anglais. » : répondre publie aussitôt, fermer rend la main à la scène. */
@Composable
internal fun StoryComposerLanguageQuestion(viewModel: StoryComposerViewModel) {
    val spoken by viewModel.language.state.collectAsStateWithLifecycle()
    ComposeLanguageQuestionSheet(
        prompt = spoken.question,
        onAnswer = { code ->
            viewModel.language.answer(code)
            viewModel.publish()
        },
        onDismiss = viewModel.language::close,
    )
}

/** La pastille de langue au bout du champ collé au clavier. */
@Composable
internal fun StoryTypingLanguagePill(viewModel: StoryComposerViewModel) {
    val spoken by viewModel.language.state.collectAsStateWithLifecycle()
    ComposerLanguagePill(spoken.code, tint = Color.White, accentColor = MeeshyPalette.Indigo500, onPick = viewModel.language::pick)
}
