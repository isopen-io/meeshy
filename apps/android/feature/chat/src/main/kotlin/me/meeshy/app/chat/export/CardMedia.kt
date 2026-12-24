package me.meeshy.app.chat.export

import me.meeshy.sdk.model.AudioTranscriptCue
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
    /** Ce média est un DOCUMENT, dont la carte peint la première page (#26305). */
    val document: CardDocumentKind? = null,
)

/**
 * **CE QU'UNE CARTE PEINT D'UN MESSAGE** (#14330, iOS `MessageCardSubject.paintableMedia`) : ses photos, ses vidéos, puis la
 * première page de ses documents. Une pièce chiffrée se peint si CET appareil l'a ouverte (#26305) ; une pièce protégée ne se
 * peint jamais, et protège son message entier ([isProtected]).
 */
object CardMediaPicking {

    fun paintable(bubble: BubbleContent): List<CardMedia> {
        val sealed = bubble.sealedPieceIds.toSet()
        val opened = bubble.openedPieceIds.toSet()
        val photos = bubble.images
            .filter { (!it.isProtected || it.attachmentId in opened) && it.attachmentId !in sealed && it.url.isNotBlank() }
            .map { CardMedia(it.attachmentId, CardMediaKind.IMAGE, it.url, aspect = aspectOf(it.width, it.height)) }
        val lengths = bubble.videos.associate { it.attachmentId to it.durationSeconds?.toDouble() }
        val videos = bubble.files
            .filter { it.isVideo && !it.isSealed && (!it.isProtected || it.attachmentId in opened) && it.attachmentId !in sealed }
            .mapNotNull { file ->
                CardText.nonBlank(file.url)?.let { url ->
                    CardMedia(
                        file.attachmentId, CardMediaKind.VIDEO, url, CardText.nonBlank(file.thumbnailUrl), aspectOf(file.width, file.height),
                        durationSeconds = lengths[file.attachmentId],
                    )
                }
            }
        return photos + videos + documents(bubble, sealed, opened)
    }

    private fun documents(bubble: BubbleContent, sealed: Set<String>, opened: Set<String>): List<CardMedia> = bubble.files
        .filter { !it.isVideo && !it.isContactCard && !it.isSealed && (!it.isProtected || it.attachmentId in opened) && it.attachmentId !in sealed }
        .mapNotNull { file ->
            val kind = CardDocumentKind.of(file.mimeType) ?: return@mapNotNull null
            CardText.nonBlank(file.url)?.let { CardMedia(file.attachmentId, CardMediaKind.IMAGE, it, aspect = CardDocumentKind.PAGE_ASPECT, document = kind) }
        }

    /** Le premier son qui se joue : la piste SERVIE et la transcription de cette piste, jamais l'une sans l'autre. */
    fun sound(bubble: BubbleContent): CardSound? {
        val sealed = bubble.sealedPieceIds.toSet()
        val opened = bubble.openedPieceIds.toSet()
        return bubble.audios.firstOrNull { (!it.isProtected || it.attachmentId in opened) && it.attachmentId !in sealed && it.isPlayable }?.let { audio ->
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
        val spared = bubble.sealedPieceIds.toSet() + bubble.openedPieceIds
        return bubble.images.any { it.isProtected && it.attachmentId !in spared } ||
            bubble.files.any { it.isProtected && !it.isSealed && it.attachmentId !in spared } ||
            bubble.audios.any { it.isProtected && it.attachmentId !in spared }
    }

    internal fun aspectOf(width: Int?, height: Int?): Double? =
        if (width == null || height == null || width <= 0 || height <= 0) null else width.toDouble() / height
}
