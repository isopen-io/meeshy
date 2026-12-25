package me.meeshy.core.e2ee.render

import me.meeshy.core.e2ee.attachment.E2eeAttachmentSecret
import me.meeshy.core.e2ee.content.E2eeAttachmentPointer
import me.meeshy.core.e2ee.content.E2eeAttachmentProtection
import me.meeshy.core.e2ee.content.E2eeContent
import me.meeshy.core.e2ee.content.E2eeSealedPlace
import me.meeshy.sdk.model.ApiAttachmentTranscription
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.SharedPlace

/**
 * L'adresse LOCALE sous laquelle cet appareil rend le clair d'un blob, après vérification du condensat et sans jamais
 * l'écrire en clair. `null` : cet appareil ne sait pas le rouvrir.
 */
public fun interface EndToEndPieceAddresses {
    public fun addressOf(blobId: String, contentType: String, fileName: String?, secret: E2eeAttachmentSecret): String?
}

/**
 * **Les pièces et le lieu qu'un contenu chiffré montre** (#13047, #12526). Une pièce ne se rend que si le contenu la décrit,
 * que l'appareil sait la rouvrir ET que la ligne servie rattache son blob : une pièce retirée du serveur ne laisse rien, un
 * blob que personne ne décrit ne se rend pas, une affiche n'est jamais une pièce de plus.
 *
 * Une seule pièce illisible ici (schéma ultérieur, clé hors format) rend le texte de REPLI, qui dit de mettre à jour :
 * jamais une bulle de fichier sans nom. Rien de ce que la ligne servie dit de la nature d'une pièce (nom, type, taille,
 * dimensions, durée) n'est repris ; sa protection est l'union de celle du contenu scellé et de celle de la ligne servie
 * (#26446).
 */
internal data class EndToEndPiecesProjection(
    val text: String?,
    val attachments: List<ApiMessageAttachment>,
    val place: SharedPlace?,
) {
    companion object {
        fun of(content: E2eeContent, served: List<ApiMessageAttachment>, addresses: EndToEndPieceAddresses?): EndToEndPiecesProjection {
            val place = content.location?.let(::placeOf)
            val pointers = content.attachments.orEmpty().distinctBy { it.id }
            val rows = served.associateBy { it.id }
            val attached = pointers.filter { it.id in rows }
            val opened = attached.mapNotNull { opened(it, rows.getValue(it.id), rows.keys, addresses) }
            val everythingReads = opened.size == attached.size && pointers.all { it.isReadable }
            val shown = if (everythingReads) content.displayText.orEmpty() else content.text
            val nothingToShow = opened.isEmpty() && place == null && shown.isNullOrBlank()
            return EndToEndPiecesProjection(if (nothingToShow) content.text else shown, opened, place)
        }

        private fun opened(
            pointer: E2eeAttachmentPointer,
            row: ApiMessageAttachment,
            attachedIds: Set<String>,
            addresses: EndToEndPieceAddresses?,
        ): ApiMessageAttachment? {
            if (addresses == null || !pointer.isReadable) return null
            val url = pointer.secret?.let { addresses.addressOf(pointer.id, pointer.contentType, pointer.fileName, it) } ?: return null
            val poster = pointer.thumbnail?.takeIf { it.id in attachedIds }?.let { thumbnail ->
                thumbnail.secret?.let { addresses.addressOf(thumbnail.id, thumbnail.contentType, null, it) }
            }
            val protection = E2eeAttachmentProtection.effective(
                pointer.protection, row.isViewOnce, row.maxViewOnceCount, row.isBlurred, row.effectFlags,
            )
            return ApiMessageAttachment(
                id = pointer.id,
                originalName = pointer.fileName,
                mimeType = pointer.contentType,
                fileSize = pointer.size.toIntOrNull(),
                fileUrl = url,
                thumbnailUrl = poster,
                thumbHash = pointer.thumbHash,
                width = pointer.width?.toIntOrNull(),
                height = pointer.height?.toIntOrNull(),
                duration = pointer.durationMs?.toIntOrNull(),
                transcription = pointer.transcript?.let {
                    ApiAttachmentTranscription(text = it.text, language = it.language, durationMs = pointer.durationMs?.toIntOrNull())
                },
                messageId = row.messageId,
                uploadedBy = row.uploadedBy,
                createdAt = row.createdAt,
                isViewOnce = protection.isViewOnce,
                maxViewOnceCount = protection.maxViewOnceCount,
                viewOnceCount = row.viewOnceCount,
                isBlurred = protection.isBlurred,
                effectFlags = protection.effectFlags,
                isEncrypted = false,
                reactionSummary = row.reactionSummary,
                currentUserReactions = row.currentUserReactions,
                currentUserConsumption = row.currentUserConsumption,
                deliveredToAllAt = row.deliveredToAllAt,
                viewedByAllAt = row.viewedByAllAt,
                downloadedByAllAt = row.downloadedByAllAt,
                listenedByAllAt = row.listenedByAllAt,
                watchedByAllAt = row.watchedByAllAt,
                viewedCount = row.viewedCount,
                downloadedCount = row.downloadedCount,
                consumedCount = row.consumedCount,
                openedOnDevice = true,
                sealedProtectionUnknown = pointer.protection == null,
            )
        }

        private fun placeOf(place: E2eeSealedPlace): SharedPlace =
            SharedPlace(place.latitude, place.longitude, place.name, place.address, place.category)

        private fun Long.toIntOrNull(): Int? = takeIf { it in 0..Int.MAX_VALUE }?.toInt()
    }
}
