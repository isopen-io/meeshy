package me.meeshy.sdk.translation

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.ComposerLanguageState

/**
 * **L'envoi retenu le temps de relire le texte** (#26317). [holds] rend vrai quand l'envoi attend : une autre langue
 * reconnue pose la question par [ask], sinon `resume` relance l'envoi aussitôt. Un second toucher pendant la relecture ne
 * part pas deux fois.
 */
class ComposeLanguageHold(
    private val scope: CoroutineScope,
    private val gate: ComposeLanguageGate,
    private val wording: ComposeLanguagePrompt.Wording,
    private val ask: (ComposeLanguagePrompt?) -> Unit,
) {
    private var reading: Job? = null

    /** Le texte déjà relu : son envoi reprend sans une seconde lecture. */
    private var cleared: String? = null

    fun holds(text: String, language: ComposerLanguageState, resume: () -> Unit): Boolean {
        if (reading?.isActive == true) return true
        val alreadyRead = cleared == text
        cleared = null
        if (alreadyRead || !gate.mayAsk(text, language)) return false
        reading = scope.launch {
            val prompt = gate.question(text, language, wording)
            reading = null
            if (prompt != null) return@launch ask(prompt)
            cleared = text
            resume()
        }
        return true
    }

    /** Répondue ou fermée. */
    fun close() = ask(null)
}
