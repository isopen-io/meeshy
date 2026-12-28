package me.meeshy.sdk.translation

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withTimeoutOrNull
import me.meeshy.sdk.lang.LanguageIdentifying
import me.meeshy.sdk.model.ComposerLanguage
import me.meeshy.sdk.model.ComposerLanguageState

/** Ce que l'écran demande : « Ce message semble être en anglais. » */
data class ComposeLanguagePrompt(val detected: String, val declared: String, val wording: Wording) {
    /** Ce qui part : un message ou un commentaire s'envoie, une publication se publie. */
    enum class Wording { MESSAGE, COMMENT, PUBLICATION }
}

/**
 * **Le verrou de l'envoi** (#26317) : relit le texte SUR L'APPAREIL et rend la question à poser, ou `null` et l'envoi part.
 * Un identifieur absent, en échec ou lent ne retient jamais un envoi. Jumeau iOS : `ComposeLanguageGate`.
 */
class ComposeLanguageGate(
    private val identifier: LanguageIdentifying,
    private val interfaceLanguage: () -> String = ComposerLanguage::current,
) {
    /** Faux : rien à relire, l'envoi part dans la même image. */
    fun mayAsk(text: String, language: ComposerLanguageState): Boolean =
        identifier !== LanguageIdentifying.Unavailable &&
            !language.isDeclaredByHand && language.answered == null && ComposeLanguageQuestion.speaksEnough(text)

    suspend fun question(text: String, language: ComposerLanguageState, wording: ComposeLanguagePrompt.Wording): ComposeLanguagePrompt? {
        if (!mayAsk(text, language)) return null
        val declared = language.display(interfaceLanguage())
        val detected = ComposeLanguageQuestion.resolve(
            text = text,
            declared = declared,
            isDeclaredByHand = false,
            wasAnswered = false,
            detected = dominant(text),
        ) ?: return null
        return ComposeLanguagePrompt(detected, declared, wording)
    }

    private suspend fun dominant(text: String): ComposeLanguageQuestion.Detection? = try {
        withTimeoutOrNull(PATIENCE_MS) { identifier.identify(text) }?.let { ComposeLanguageQuestion.Detection(it.code, it.confidence) }
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        null
    }

    companion object {
        const val PATIENCE_MS: Long = 250
    }
}
