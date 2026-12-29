package me.meeshy.app.chat

import android.net.Uri
import kotlinx.coroutines.flow.StateFlow
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.model.share.ShareMedia

/**
 * Une pièce qu'une autre app remet (#26812) : sa tuile se montre dès son adresse [source], elle part quand sa copie [file]
 * est prête. [copied] est la part copiée (`null` : taille inconnue, ou copie pas encore commencée) ; c'est un flux pour que
 * seul le cercle de la tuile se redessine à chaque pour cent.
 */
data class IncomingSharePiece(
    val rank: Int,
    val source: Uri,
    /** Le type annoncé, le temps que la copie donne le sien. */
    val mimeType: String,
    val copied: StateFlow<Float?>,
    val file: MediaUploadItem? = null,
) {
    /** Le rang d'origine, jamais la place à l'écran : l'ordre et les retraits de l'utilisateur ne la changent pas. */
    val key: String get() = keyOf(rank)

    val media: ShareMedia get() = ShareMedia(id = key, mimeType = file?.mimeType ?: mimeType, bytes = file?.sizeBytes)

    companion object {
        fun keyOf(rank: Int): String = "incoming:$rank"
    }
}
