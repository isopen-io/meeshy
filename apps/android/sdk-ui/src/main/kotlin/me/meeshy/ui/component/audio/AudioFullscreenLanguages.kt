package me.meeshy.ui.component.audio

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import me.meeshy.sdk.translation.TranslationAction
import me.meeshy.ui.component.kit.TranslationActionMark

/** L'étiquette de test du geste de traduction. */
public const val AUDIO_FULLSCREEN_TRANSLATE_TAG: String = "audioFullscreenTranslate"

/** Le geste de traduction existe-t-il pour [source] ? Sinon aucun pied vide. */
internal fun audioFullscreenShowsLanguages(source: AudioFullscreenSource, transcripts: AudioFullscreenTranscriptPort?): Boolean =
    transcripts != null && transcripts.translation(source) != TranslationAction.None

/**
 * **Le geste de traduction, au pied du plein écran** (#26314) : le même que sous la bulle, l'appui long ouvre la feuille.
 * Montrer une version change la piste jouée sans quitter la page ni perdre la file, et la fait jouer ([onLanguageChosen]) ;
 * une version demandée, elle, ne part jamais toute seule à son arrivée.
 */
@Composable
internal fun AudioFullscreenLanguages(
    source: AudioFullscreenSource,
    transcripts: AudioFullscreenTranscriptPort?,
    accent: Color,
    onInteraction: () -> Unit,
    modifier: Modifier = Modifier,
    onLanguageChosen: () -> Unit = {},
) {
    val action = transcripts?.translation(source) ?: return
    if (action == TranslationAction.None) return
    val isReady = (action as? TranslationAction.Translate)?.state.let { it == null || it == TranslationAction.State.READY }
    Box(modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        TranslationActionMark(
            action = action,
            onToggle = { language ->
                onInteraction()
                if (isReady) onLanguageChosen()
                transcripts.showLanguage(source, language)
            },
            modifier = Modifier.semantics { testTag = AUDIO_FULLSCREEN_TRANSLATE_TAG },
            tint = accent,
            onExplore = {
                onInteraction()
                transcripts.openLanguages(source)
            },
            listens = transcripts.listens(source),
        )
    }
}
