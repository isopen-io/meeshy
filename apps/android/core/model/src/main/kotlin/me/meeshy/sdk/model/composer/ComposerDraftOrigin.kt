package me.meeshy.sdk.model.composer

import me.meeshy.sdk.model.ContentOrigin

/**
 * L'origine d'un brouillon du composeur (#21177, miroir de `ComposerPasteInterceptor` sur iOS) : frappé, il est `typed` ;
 * un seul collage le fait passer à `pasted` jusqu'à ce qu'il soit vidé ; un brouillon restauré n'a plus d'origine connue
 * et n'en déclare aucune.
 */
object ComposerDraftOrigin {

    val EMPTY: ContentOrigin = ContentOrigin.TYPED

    fun afterTyping(current: ContentOrigin?, text: String): ContentOrigin? = if (text.isBlank()) EMPTY else current

    fun afterPaste(): ContentOrigin = ContentOrigin.PASTED

    fun afterReplace(current: ContentOrigin?, text: String, restored: Boolean): ContentOrigin? = when {
        text.isBlank() -> EMPTY
        restored -> null
        else -> current
    }

    fun declared(current: ContentOrigin?, text: String): ContentOrigin? = current.takeIf { text.isNotBlank() }
}
