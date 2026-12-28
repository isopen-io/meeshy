package me.meeshy.sdk.model.composer

import me.meeshy.sdk.model.ContentOrigin

/**
 * L'origine d'un brouillon du composeur (#21177, miroir de `ComposerPasteInterceptor` sur iOS) : frappé, il est `typed` ;
 * un seul collage le fait passer à `pasted` jusqu'à ce qu'il soit vidé ; un brouillon restauré n'a plus d'origine connue
 * et n'en déclare aucune.
 *
 * Une réponse suggérée touchée (#22909) fait un brouillon `suggested` (D8, #22890), et le texte inséré est retenu à côté :
 * le brouillon le reste tant que son texte est la suggestion, aux blancs près. Toute autre écriture de l'auteur le rend
 * `typed` pour de bon, et l'envoi ne déclare `suggested` que pour la suggestion exacte.
 */
object ComposerDraftOrigin {

    val EMPTY: ContentOrigin = ContentOrigin.TYPED

    fun afterTyping(current: ContentOrigin?, text: String, suggestion: String? = null): ContentOrigin? =
        if (text.isBlank()) EMPTY else keptOrTyped(current, text, suggestion)

    fun afterPaste(): ContentOrigin = ContentOrigin.PASTED

    fun afterSuggestion(text: String): ContentOrigin = if (text.isBlank()) EMPTY else ContentOrigin.SUGGESTED

    fun afterReplace(current: ContentOrigin?, text: String, restored: Boolean, suggestion: String? = null): ContentOrigin? = when {
        text.isBlank() -> EMPTY
        restored -> null
        else -> keptOrTyped(current, text, suggestion)
    }

    /** La suggestion à garder à côté du brouillon : seulement tant qu'il est `suggested`. */
    fun retained(origin: ContentOrigin?, suggestion: String?): String? = suggestion.takeIf { origin == ContentOrigin.SUGGESTED }

    fun declared(current: ContentOrigin?, text: String, suggestion: String? = null): ContentOrigin? =
        if (text.isBlank()) null else keptOrTyped(current, text, suggestion)

    private fun keptOrTyped(current: ContentOrigin?, text: String, suggestion: String?): ContentOrigin? =
        if (current == ContentOrigin.SUGGESTED && !isUnmodified(text, suggestion)) ContentOrigin.TYPED else current

    private fun isUnmodified(text: String, suggestion: String?): Boolean = suggestion != null && text.trim() == suggestion.trim()
}
