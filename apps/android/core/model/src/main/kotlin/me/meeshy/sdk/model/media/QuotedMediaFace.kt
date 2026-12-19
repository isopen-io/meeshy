package me.meeshy.sdk.model.media

/**
 * La face d'un média cité dans une réponse : une image et une vidéo montrent leur vignette, un fichier son trombone
 * (iOS `BubbleQuotedReply` : `videoPosterSurface` + `playBadge`).
 */
public enum class QuotedMediaFace {
    None,
    Image,
    Video,
    File,
    ;

    /**
     * L'adresse de la vignette citée. Une image retombe sur son fichier ; une vidéo ne montre que son affiche, jamais
     * son fichier, et rien si la pièce elle-même est protégée.
     */
    public fun thumbnail(thumbnailUrl: String?, fileUrl: String?, pieceProtected: Boolean): String? = when (this) {
        Image -> thumbnailUrl ?: fileUrl
        Video -> thumbnailUrl?.takeIf { !pieceProtected }
        File, None -> null
    }

    public companion object {
        public fun of(mimeType: String?): QuotedMediaFace = when {
            mimeType?.startsWith("image/") == true -> Image
            mimeType?.startsWith("video/") == true -> Video
            else -> File
        }

        /** Sans pièce nommée, la pièce qui représente le message cité : une image, sinon une vidéo, sinon la première. */
        public fun representativeIndex(mimeTypes: List<String?>): Int? {
            if (mimeTypes.isEmpty()) return null
            val faces = mimeTypes.map(::of)
            return faces.indexOf(Image).takeIf { it >= 0 } ?: faces.indexOf(Video).takeIf { it >= 0 } ?: 0
        }
    }
}
