package me.meeshy.sdk.model

/**
 * Le sticker qu'une ligne de commentaire dessine (#23512), et la pièce jointe qu'il CONSOMME : le PNG de repli d'un sticker
 * hérité (#22970) se dessine par le sticker, jamais une seconde fois comme photo. `null` : la ligne est un commentaire ordinaire.
 */
data class CommentStickerPart(val spec: BubbleStickerSpec, val pictureMediaId: String?)

/**
 * La loi des bulles ([BubbleStickerSpec.resolve]) appliquée à un commentaire : sa recette, et sa première image jointe comme
 * image de repli. Un média de fournisseur garde son titre pour ligne : un commentaire ne le dessine pas encore (#22993). [resolveUrl] rend absolue l'adresse servie.
 */
fun ApiPostComment.stickerPart(resolveUrl: (String) -> String = { it }): CommentStickerPart? =
    commentStickerPart(sticker, media.orEmpty(), resolveUrl)

/** La même loi sur un commentaire de story (#24744) : la ligne du calque dessine son sticker comme celle du fil. */
fun StoryComment.stickerPart(resolveUrl: (String) -> String = { it }): CommentStickerPart? =
    commentStickerPart(sticker, media, resolveUrl)

private fun commentStickerPart(sticker: MessageSticker?, media: List<ApiPostMedia>, resolveUrl: (String) -> String): CommentStickerPart? {
    val image = media.sortedBy { it.order ?: 0 }.firstOrNull { it.isStickerPicture }
    val picture = image?.fileUrl?.takeIf { it.isNotBlank() }?.let {
        StickerPicture(fileUrl = resolveUrl(it), thumbnailUrl = image.thumbnailUrl?.takeIf(String::isNotBlank)?.let(resolveUrl), thumbHash = image.thumbHash)
    }
    val spec = BubbleStickerSpec.resolve(sticker, picture)?.takeUnless { it.source is StickerRenderSource.Provider } ?: return null
    return CommentStickerPart(spec, image?.id?.takeIf { spec.picture != null })
}

/** Le sticker voyage par sa RÉFÉRENCE : la passerelle refuse d'en modifier le texte (`STICKER_CONTENT_NOT_EDITABLE`). */
val ApiPostComment.carriesStickerReference: Boolean
    get() = sticker?.ref != null

private val ApiPostMedia.isStickerPicture: Boolean
    get() = mimeType?.startsWith("image/") ?: true
