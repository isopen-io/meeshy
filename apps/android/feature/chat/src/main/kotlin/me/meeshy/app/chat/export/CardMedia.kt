package me.meeshy.app.chat.export

import me.meeshy.ui.component.bubble.BubbleContent

enum class CardMediaKind { IMAGE, VIDEO }

/**
 * Un média qu'une carte a le droit de peindre (miroir visuel de `MessageCardSubjectMedia`) : une photo, ou la première image
 * d'une vidéo. [url] est le fichier, [posterUrl] l'image d'attente d'une vidéo ; [aspect] largeur / hauteur, `null` inconnu.
 */
data class CardMedia(
    val id: String,
    val kind: CardMediaKind,
    val url: String,
    val posterUrl: String? = null,
    val aspect: Double? = null,
)

/**
 * **CE QU'UNE CARTE PEINT D'UN MESSAGE** (#14330, iOS `MessageCardSubject.paintableMedia`) : ses photos puis ses vidéos,
 * jamais une pièce chiffrée ni une pièce protégée — et une pièce protégée protège son message entier ([isProtected]).
 */
object CardMediaPicking {

    fun paintable(bubble: BubbleContent): List<CardMedia> {
        val sealed = bubble.sealedPieceIds.toSet()
        val photos = bubble.images
            .filter { !it.isProtected && it.attachmentId !in sealed && it.url.isNotBlank() }
            .map { CardMedia(it.attachmentId, CardMediaKind.IMAGE, it.url, aspect = aspectOf(it.width, it.height)) }
        val videos = bubble.files
            .filter { it.isVideo && !it.isSealed && !it.isProtected && it.attachmentId !in sealed }
            .mapNotNull { file ->
                CardText.nonBlank(file.url)?.let { url ->
                    CardMedia(file.attachmentId, CardMediaKind.VIDEO, url, CardText.nonBlank(file.thumbnailUrl), aspectOf(file.width, file.height))
                }
            }
        return photos + videos
    }

    /** Une pièce protégée (vue unique, floutée, éphémère, retenue) rend le message entier inexportable ; une pièce chiffrée ne se peint pas, sans plus. */
    fun isProtected(bubble: BubbleContent): Boolean {
        val sealed = bubble.sealedPieceIds.toSet()
        return bubble.images.any { it.isProtected && it.attachmentId !in sealed } ||
            bubble.files.any { it.isProtected && !it.isSealed && it.attachmentId !in sealed }
    }

    internal fun aspectOf(width: Int?, height: Int?): Double? =
        if (width == null || height == null || width <= 0 || height <= 0) null else width.toDouble() / height
}
