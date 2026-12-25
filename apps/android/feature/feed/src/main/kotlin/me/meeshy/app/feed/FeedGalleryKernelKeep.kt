package me.meeshy.app.feed

import me.meeshy.core.kernel.keep.KernelKeepAddress
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.core.kernel.keep.KernelKeepSource
import me.meeshy.sdk.model.GalleryPage
import me.meeshy.sdk.model.GalleryPageKind
import me.meeshy.ui.component.kernel.kernelKeepRequest

/**
 * « Ajouter au Kernel » au plein écran d'une publication et de ses commentaires (#24654), sous la même garde
 * qu'« Enregistrer ». Une page de la publication suit la loi de la publication (`PublicationKernelKeep`) : la scène d'un
 * autre, montrée en pages, n'offre rien. Une pièce jointe d'un commentaire est un fichier simple : elle se garde.
 */
internal object FeedGalleryKernelKeep {
    fun request(gallery: FeedGallery, page: GalleryPage): KernelKeepRequest? {
        if (!page.isExportable) return null
        val postMediaId = page.postMediaId
        if (postMediaId != null) return gallery.kernelKeep?.whole?.firstOrNull { it.id == postMediaId }?.kernelKeepRequest()
        if (gallery.pages.any { it.url == page.url }) return null
        return requestOf(page.url, page.kind == GalleryPageKind.VIDEO, durationMillis = page.durationMillis)
    }

    fun request(piece: CommentMediaPreview): KernelKeepRequest? =
        requestOf(piece.url, piece.isVideo, piece.fileName, piece.width, piece.height, piece.durationMillis)

    private fun requestOf(
        url: String?,
        isVideo: Boolean,
        name: String? = null,
        width: Int? = null,
        height: Int? = null,
        durationMillis: Int? = null,
    ): KernelKeepRequest? = url?.takeIf(KernelKeepAddress::isFetchable)?.let {
        KernelKeepRequest(
            url = it,
            source = KernelKeepSource.PUBLICATION,
            name = name?.takeIf(String::isNotBlank),
            mimeType = if (isVideo) "video/*" else "image/*",
            width = width,
            height = height,
            durationMs = durationMillis?.toLong(),
        )
    }
}
