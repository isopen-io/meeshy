package me.meeshy.app.chat

import me.meeshy.sdk.translation.TranslationAction
import me.meeshy.ui.component.audio.AudioFullscreenSource
import me.meeshy.ui.component.audio.AudioFullscreenTranscriptPort
import me.meeshy.ui.component.bubble.BubbleContent

/**
 * **Le port de transcription et de traduction du plein écran audio du fil.** La transcription vient du [transcription] (le
 * modèle Hilt de l'écran) ; la traduction est celle de la bulle : le même geste, la même feuille, donc texte, karaoké et voix
 * suivent UNE langue. Un vocal protégé n'offre rien.
 *
 * Une conversation chiffrée de bout en bout n'offre aucune transcription : le serveur ne lit pas le clair, et rien ne part de
 * l'appareil (fail-closed).
 */
internal class ChatAudioFullscreenTranscripts(
    private val transcription: AudioFullscreenTranscriptPort,
    private val isEndToEnd: Boolean,
    private val thread: () -> List<BubbleContent>,
    private val onShowLanguage: (messageId: String, language: String?) -> Unit,
    private val onTranslate: (messageId: String) -> Unit,
) : AudioFullscreenTranscriptPort by transcription {

    override fun offersTranscription(source: AudioFullscreenSource): Boolean =
        !isEndToEnd && transcription.offersTranscription(source)

    override fun translation(source: AudioFullscreenSource): TranslationAction = bubbleOf(source)?.translation ?: TranslationAction.None

    override fun listens(source: AudioFullscreenSource): Boolean = bubbleOf(source)?.listensToTranslation == true

    private fun bubbleOf(source: AudioFullscreenSource): BubbleContent? = thread().firstOrNull { it.messageId == source.carrierId }

    override fun showLanguage(source: AudioFullscreenSource, language: String?) = onShowLanguage(source.carrierId, language)

    override fun openLanguages(source: AudioFullscreenSource) = onTranslate(source.carrierId)
}
