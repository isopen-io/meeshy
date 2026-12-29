package me.meeshy.app.chat

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import me.meeshy.sdk.model.ContentOrigin
import me.meeshy.sdk.model.SentimentAnalyzer
import me.meeshy.sdk.model.composer.ComposerDraftOrigin
import me.meeshy.sdk.model.SentimentLevel

/**
 * Le texte du composeur, SORTI de [ChatUiState] : une frappe n'en change pas l'égalité, donc la
 * liste de messages ne se recompose pas à chaque caractère (miroir d'iOS
 * `ConversationComposerTextModel`, lu par son seul hôte). [revision] ne bouge que lorsque le
 * texte est remplacé de l'extérieur (envoi, édition, brouillon restauré, mention) : le champ
 * se resynchronise alors, sans jamais écraser ce que l'utilisateur est en train de taper.
 */
@Immutable
data class ComposerTextState(
    val text: String = "",
    val revision: Int = 0,
    /** Monte quand une invite demande le champ (« dis-lui salut », #16338) : la barre se déplie et prend le focus. */
    val focusRequest: Int = 0,
    /** Comment le brouillon est né (#21177) : `typed`, `pasted` après un collage, `suggested` inséré, `null` restauré. */
    val origin: ContentOrigin? = ComposerDraftOrigin.EMPTY,
    /** La réponse suggérée insérée (D8, #22890), retenue tant que le brouillon est `suggested`. */
    val suggestion: String? = null,
) {
    val hasText: Boolean get() = text.isNotBlank()

    /** Le glyphe de sentiment du texte courant ; absent pour un champ vide. */
    val sentiment: SentimentLevel?
        get() = text.takeIf { it.isNotBlank() }?.let { SentimentLevel.from(SentimentAnalyzer.score(it)) }
}

/** Le détenteur du [ComposerTextState] d'une conversation : un flux à lui, hors de l'état d'écran. */
internal class ComposerTextHolder(initial: String = "") {

    private val source = MutableStateFlow(
        ComposerTextState(text = initial, origin = ComposerDraftOrigin.afterReplace(ComposerDraftOrigin.EMPTY, initial, restored = true)),
    )

    val flow: StateFlow<ComposerTextState> = source.asStateFlow()

    val state: ComposerTextState get() = source.value

    val text: String get() = source.value.text

    /** La frappe de l'utilisateur : le texte change, la révision non. */
    fun typed(value: String) {
        source.update { it.drafted(value, ComposerDraftOrigin.afterTyping(it.origin, value, it.suggestion)) }
    }

    /** Un remplacement venu de l'extérieur : le champ doit se resynchroniser ; un brouillon [restored] perd son origine. */
    fun replace(value: String, restored: Boolean = false) {
        source.update { it.drafted(value, ComposerDraftOrigin.afterReplace(it.origin, value, restored, it.suggestion), it.revision + 1) }
    }

    /**
     * Une réponse suggérée touchée (#22909) remplace le brouillon et le champ se resynchronise : il est `suggested` tant que
     * son texte reste la suggestion (D8, #22890).
     */
    fun suggested(value: String) {
        source.update { it.drafted(value, ComposerDraftOrigin.afterSuggestion(value), it.revision + 1, suggestion = value) }
    }

    /** Un texte vient d'être collé dans le champ : le brouillon passe à `pasted` jusqu'à ce qu'il soit vidé. */
    fun pasted() {
        source.update { it.drafted(it.text, ComposerDraftOrigin.afterPaste()) }
    }

    fun clear() = replace("")

    /** Le champ est demandé : la barre de composition se déplie et prend le focus. */
    fun requestFocus() {
        source.update { it.copy(focusRequest = it.focusRequest + 1) }
    }
}

private fun ComposerTextState.drafted(
    text: String,
    origin: ContentOrigin?,
    revision: Int = this.revision,
    suggestion: String? = this.suggestion,
): ComposerTextState = copy(text = text, revision = revision, origin = origin, suggestion = ComposerDraftOrigin.retained(origin, suggestion))
