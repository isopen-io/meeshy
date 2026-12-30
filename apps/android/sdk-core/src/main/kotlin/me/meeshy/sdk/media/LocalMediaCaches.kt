package me.meeshy.sdk.media

import java.io.Closeable
import java.io.File
import java.io.InputStream
import me.meeshy.sdk.model.MimeTypeResolver
import me.meeshy.sdk.model.mediacache.MediaCacheCategory

/**
 * Un média ENTIER que l'appareil a déjà, lu en flux : [length] est sa taille exacte. [close] ferme le flux puis rend ce
 * qui le retenait dans son cache ([release]).
 */
public class CachedMedia(
    public val stream: InputStream,
    public val length: Long,
    private val release: () -> Unit = {},
) : Closeable {
    override fun close() {
        try {
            stream.close()
        } finally {
            release()
        }
    }
}

/** Ouvre le média de [url] s'il est ENTIER dans un cache local ; `null` : il n'y est pas. Ne touche jamais le réseau. */
public fun interface CachedMediaSource {
    public fun open(url: String, mimeHint: String?): CachedMedia?
}

/**
 * **La source UNIQUE des médias déjà sur l'appareil** (#24642, #25143) : « Enregistrer » et « Ajouter au Kernel » la lisent
 * avant le réseau. L'app, qui seule connaît les caches (Coil pour les images, Media3 pour les vidéos et les sons), pose
 * [source] au démarrage ; `null` : tout vient du réseau.
 */
public object LocalMediaCaches {
    @Volatile
    public var source: CachedMediaSource? = null

    public fun open(url: String, mimeHint: String?): CachedMedia? = source?.open(url, mimeHint)

    /** Copie dans [target] le média de [url] s'il est déjà là, entier. */
    public fun copyInto(url: String, mimeHint: String?, target: File): Boolean = source?.copyInto(url, mimeHint, target) == true

    /**
     * Le cache où chercher [url] : la nature annoncée d'abord, sinon l'extension. Une nature connue qui n'est ni image, ni
     * vidéo, ni son est un document ; sans aucun indice, une image.
     */
    public fun categoryOf(url: String, mimeHint: String?): MediaCacheCategory {
        val named = MimeTypeResolver.mimeTypeForFilename(url.substringBefore('?').substringBefore('#').substringAfterLast('/'))
        val isDocument = !mimeHint.isNullOrBlank() || named != MimeTypeResolver.OCTET_STREAM
        return category(mimeHint) ?: category(named) ?: if (isDocument) MediaCacheCategory.DOCUMENTS else MediaCacheCategory.IMAGES
    }

    private fun category(mimeType: String?): MediaCacheCategory? = when (mimeType?.trim()?.substringBefore('/')?.lowercase()) {
        "image" -> MediaCacheCategory.IMAGES
        "video" -> MediaCacheCategory.VIDEO
        "audio" -> MediaCacheCategory.AUDIO
        else -> null
    }
}

/** Copie dans [target] le média de [url] s'il est déjà là, entier ; `false` : rien d'utilisable n'est dans [target]. */
internal fun CachedMediaSource.copyInto(url: String, mimeHint: String?, target: File): Boolean {
    val media = open(url, mimeHint) ?: return false
    val copied = media.use { cached -> target.outputStream().use { out -> cached.stream.copyTo(out) } }
    return copied > 0L && copied == media.length
}
