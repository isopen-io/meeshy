package me.meeshy.app.chat.export

import me.meeshy.sdk.model.AudioTranscriptCue
import me.meeshy.sdk.model.SizedImage
import me.meeshy.sdk.model.imagine.ImagerTranscript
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
    val durationSeconds: Double? = null,
    val author: CardMediaAuthor? = null,
    /** La photo à la largeur de la carte (#26656), quand la passerelle en sert des variantes ; `null` : [url]. */
    val sized: SizedImage? = null,
) {
    companion object {
        /** Le plus grand côté, en pixels, d'une image peinte sur une carte. */
        const val MAX_SIDE_PX = 1080
    }
}

/**
 * **CE QU'UNE CARTE PEINT D'UN MESSAGE** (#14330, iOS `MessageCardSubject.paintableMedia`) : ses photos puis ses vidéos,
 * jamais une pièce chiffrée ni une pièce protégée — et une pièce protégée protège son message entier ([isProtected]).
 */
object CardMediaPicking {

    fun paintable(bubble: BubbleContent): List<CardMedia> {
        val sealed = bubble.sealedPieceIds.toSet()
        val photos = bubble.images
            .filter { !it.isProtected && it.attachmentId !in sealed && it.url.isNotBlank() }
            .map { photo ->
                CardMedia(
                    photo.attachmentId, CardMediaKind.IMAGE, photo.url, aspect = aspectOf(photo.width, photo.height),
                    sized = photo.variants.takeIf { it.isNotEmpty() }
                        ?.let { SizedImage(photo.url, photo.width, it, CardMedia.MAX_SIDE_PX) },
                )
            }
        val lengths = bubble.videos.associate { it.attachmentId to it.durationSeconds?.toDouble() }
        val videos = bubble.files
            .filter { it.isVideo && !it.isSealed && !it.isProtected && it.attachmentId !in sealed }
            .mapNotNull { file ->
                CardText.nonBlank(file.url)?.let { url ->
                    CardMedia(
                        file.attachmentId, CardMediaKind.VIDEO, url, CardText.nonBlank(file.thumbnailUrl), aspectOf(file.width, file.height),
                        durationSeconds = lengths[file.attachmentId],
                    )
                }
            }
        return photos + videos
    }

    /** Le premier son qui se joue : la piste SERVIE et la transcription de cette piste, jamais l'une sans l'autre. */
    fun sound(bubble: BubbleContent): CardSound? {
        val sealed = bubble.sealedPieceIds.toSet()
        return bubble.audios.firstOrNull { !it.isProtected && it.attachmentId !in sealed && it.isPlayable }?.let { audio ->
            CardSound(
                id = audio.attachmentId, url = audio.url, name = CardText.nonBlank(audio.fileName),
                durationSeconds = audio.durationSeconds?.takeIf { it > 0 }?.toDouble(),
                transcript = ImagerTranscript.of(
                    audio.transcriptionText,
                    audio.transcriptionSegments.mapIndexed { index, segment -> AudioTranscriptCue(index, segment.text, segment.startTime, segment.endTime) },
                ),
            )
        }
    }

    /** Une pièce protégée (vue unique, floutée, éphémère, retenue) rend le message entier inexportable ; une pièce chiffrée ne se peint pas, sans plus. */
    fun isProtected(bubble: BubbleContent): Boolean {
        val sealed = bubble.sealedPieceIds.toSet()
        return bubble.images.any { it.isProtected && it.attachmentId !in sealed } ||
            bubble.files.any { it.isProtected && !it.isSealed && it.attachmentId !in sealed } ||
            bubble.audios.any { it.isProtected && it.attachmentId !in sealed }
    }

    internal fun aspectOf(width: Int?, height: Int?): Double? =
        if (width == null || height == null || width <= 0 || height <= 0) null else width.toDouble() / height
}
