package me.meeshy.sdk.translation

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import me.meeshy.sdk.lang.LanguageIdentifying
import me.meeshy.sdk.model.ComposerLanguage
import me.meeshy.sdk.model.ComposerLanguageState

/**
 * La langue d'un texte écrit hors d'une conversation (réponse à une humeur ou à une story, publication), et sa question
 * (#26317).
 */
class ComposeLanguageDraft(scope: CoroutineScope, identifier: LanguageIdentifying, wording: ComposeLanguagePrompt.Wording) {

    data class State(val language: ComposerLanguageState = ComposerLanguageState(), val question: ComposeLanguagePrompt? = null) {
        /** Ce que la pastille affiche, et ce qui part. */
        val code: String get() = language.display(ComposerLanguage.current())
    }

    private val mutableState = MutableStateFlow(State())
    val state: StateFlow<State> = mutableState.asStateFlow()

    private val hold = ComposeLanguageHold(scope, ComposeLanguageGate(identifier), wording) { question ->
        mutableState.update { it.copy(question = question) }
    }

    fun holds(text: String, resume: () -> Unit): Boolean = hold.holds(text, mutableState.value.language, resume)

    /** Un brouillon rouvert reprend la langue choisie pour lui ; la question peut encore se poser. */
    fun restored(code: String?) = change { ComposerLanguageState(chosen = code) }

    fun pick(code: String) = change { it.withManualPick(code) }

    fun answer(code: String) {
        hold.close()
        change { it.withAnswer(code) }
    }

    fun close() = hold.close()

    fun typed(text: String) = change { it.onDraftChanged(text) }

    fun sent() = change { it.forNextDraft() }

    private fun change(transform: (ComposerLanguageState) -> ComposerLanguageState) =
        mutableState.update { it.copy(language = transform(it.language)) }
}
