package me.meeshy.sdk.model.share

import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.ContentExitLaw
import me.meeshy.sdk.model.MessageEffectFlags
import me.meeshy.sdk.model.SharedPlace
import me.meeshy.sdk.model.contentExitSubject
import me.meeshy.sdk.model.isCopyableFromDevice
import me.meeshy.sdk.model.isSealedFromServer
import me.meeshy.sdk.model.piece.PieceSealing

/**
 * Ce que CET appareil sait recopier d'un message (#26305) : le message entier, ou sa seule pièce [attachmentId], qui part
 * sans le texte ni le lieu. Vers une conversation que le serveur lit, la passerelle recopie elle-même une source qu'elle
 * lit ; une source chiffrée ([isRequired]) n'est lisible qu'ici. Vers une conversation chiffrée, tout part d'ici.
 */
data class ShareDeviceCopy(val source: ApiMessage, val attachmentId: String? = null) {
    val isRequired: Boolean get() = source.isSealedFromServer
    val pieces: List<ApiMessageAttachment> get() = source.attachments.filter { attachmentId == null || it.id == attachmentId }
    val place: SharedPlace? get() = source.location.takeIf { attachmentId == null }
}

/** Un message à poster dans UNE conversation de destination. */
data class OutgoingShare(
    val content: String,
    val originalLanguage: String?,
    /** L'origine d'un transfert (`forwardedFromId`) ; nul pour un texte, un lien ou une légende. */
    val forwardedFromId: String?,
    val forwardedFromConversationId: String?,
    val effectFlags: Long,
    val ephemeralDuration: Int?,
    /** Les seules pièces de [forwardedFromId] à recopier (#9914) ; nul ⇒ tout le lot. Une pièce seule part SANS le texte de son message. */
    val forwardedAttachmentIds: List<String>? = null,
    /** Ce que l'appareil recopie à la place de la passerelle ; nul pour un texte, un lien ou une légende. */
    val deviceCopy: ShareDeviceCopy? = null,
) {
    /** La passerelle ne peut pas recopier les pièces ou le lieu de cette source : cet appareil les envoie. */
    val leavesFromDevice: Boolean
        get() = deviceCopy?.let { it.isRequired && (it.pieces.isNotEmpty() || it.place != null) } == true
}

/** Ce que le partage va poster, ou pourquoi il ne poste rien. */
sealed interface ShareOutgoingResult {
    data class Ready(val messages: List<OutgoingShare>) : ShareOutgoingResult

    data class Refused(val failure: ShareFailure) : ShareOutgoingResult
}

/**
 * **Ce qui part vers un destinataire** (#13469) — pur, rejoué à l'identique pour chacun.
 *
 * - Un message est RE-posté avec ses références `forwardedFrom` ; la copie emporte la protection
 *   de sa source (loi de sortie : la durée d'une flamme est bornée par celle de la source, le
 *   flou passe à la copie). Un message que la loi refuse ne part pas ; si rien ne reste, rien ne part.
 * - Une source chiffrée de bout en bout ne part que si cet appareil l'a ouverte EN ENTIER ([isCopyableFromDevice],
 *   #26305) : il en envoie une nouvelle copie. Sinon elle ne part pas — jamais le chiffré posé comme texte.
 * - La légende d'un transfert part en message à part, juste après la copie (D4), avec la
 *   protection de ce qu'elle légende.
 * - Une PIÈCE seule part comme un transfert de son message, limité à elle (`forwardedAttachmentIds`) et sans le
 *   texte du message ; scellée, non ouverte ici ou hors de son message, elle ne part jamais (échec fermé).
 * - Un texte, un lien ou une carte part comme UN message de texte (légende jointe).
 */
object ShareOutgoingBuilder {

    fun build(
        subject: ShareSubject,
        removedMessageIds: Set<String>,
        caption: String,
        chosenDurationSeconds: Int?,
    ): ShareOutgoingResult = when (subject) {
        is ShareSubject.Messages -> forwards(
            sources = subject.messages.filter { it.id !in removedMessageIds },
            sourceConversationId = subject.sourceConversationId,
            conversationIsEncrypted = subject.conversationIsEncrypted,
            caption = caption,
            chosenDurationSeconds = chosenDurationSeconds,
        )
        is ShareSubject.Piece -> piece(subject, caption, chosenDurationSeconds)
        is ShareSubject.Incoming -> {
            val text = subject.composedText(caption)
            when {
                !text.isNullOrBlank() -> ShareOutgoingResult.Ready(listOf(plainText(text, ContentExitLaw.CopyProtection(0L, false, null))))
                subject.media.isNotEmpty() -> ShareOutgoingResult.Ready(emptyList())
                else -> ShareOutgoingResult.Refused(ShareFailure.NOTHING_TO_SEND)
            }
        }
        is ShareSubject.Text, is ShareSubject.Link, is ShareSubject.Card -> {
            val text = subject.composedText(caption)
            if (text.isNullOrBlank()) {
                ShareOutgoingResult.Refused(ShareFailure.NOTHING_TO_SEND)
            } else {
                ShareOutgoingResult.Ready(listOf(plainText(text, ContentExitLaw.CopyProtection(0L, false, null))))
            }
        }
    }

    private fun piece(subject: ShareSubject.Piece, caption: String, chosenDurationSeconds: Int?): ShareOutgoingResult {
        val message = subject.message
        val piece = message.attachments.firstOrNull { it.id == subject.attachmentId }
            ?: return ShareOutgoingResult.Refused(ShareFailure.NOTHING_TO_SEND)
        if (!mayLeave(message, subject.conversationIsEncrypted) || PieceSealing.isSealed(piece)) {
            return ShareOutgoingResult.Refused(ShareFailure.SEALED_SOURCE)
        }
        val chosen = message.shareMessage().exitSubject(listOf(piece.shareMedia))
        val protection = ContentExitLaw.forwardedCopyProtection(
            chosen, ContentExitLaw.CopyRequest(ephemeralDuration = chosenDurationSeconds?.toDouble()),
        ) ?: return ShareOutgoingResult.Refused(ShareFailure.NOTHING_TO_SEND)
        val copy = OutgoingShare(
            content = "", originalLanguage = message.originalLanguage, forwardedFromId = message.id,
            forwardedFromConversationId = subject.sourceConversationId, effectFlags = protection.effectFlags,
            ephemeralDuration = protection.ephemeralDuration, forwardedAttachmentIds = listOf(piece.id),
            deviceCopy = ShareDeviceCopy(message, piece.id),
        )
        val trimmed = caption.trim()
        if (trimmed.isEmpty()) return ShareOutgoingResult.Ready(listOf(copy))
        return ShareOutgoingResult.Ready(listOf(copy, plainText(trimmed, captionProtection(listOf(protection)))))
    }

    /** Un message que le serveur ne lit pas ne sort que par la copie de l'appareil ; un clair reçu dans un fil chiffré ne prouve rien. */
    private fun mayLeave(message: ApiMessage, conversationIsEncrypted: Boolean): Boolean =
        if (message.isSealedFromServer) message.isCopyableFromDevice else !conversationIsEncrypted && !message.shareMessage().encrypted

    private fun plainText(text: String, protection: ContentExitLaw.CopyProtection) = OutgoingShare(
        content = text, originalLanguage = null, forwardedFromId = null, forwardedFromConversationId = null,
        effectFlags = protection.effectFlags, ephemeralDuration = protection.ephemeralDuration,
    )

    private fun forwards(
        sources: List<ApiMessage>,
        sourceConversationId: String?,
        conversationIsEncrypted: Boolean,
        caption: String,
        chosenDurationSeconds: Int?,
    ): ShareOutgoingResult {
        val leaving = sources.filter { mayLeave(it, conversationIsEncrypted) }
        if (leaving.isEmpty() && sources.isNotEmpty()) return ShareOutgoingResult.Refused(ShareFailure.SEALED_SOURCE)
        val request = ContentExitLaw.CopyRequest(ephemeralDuration = chosenDurationSeconds?.toDouble())
        val copies = leaving.mapNotNull { source ->
            ContentExitLaw.forwardedCopyProtection(source.contentExitSubject, request)?.let { source to it }
        }
        if (copies.isEmpty()) return ShareOutgoingResult.Refused(ShareFailure.NOTHING_TO_SEND)
        val posts = copies.map { (source, protection) ->
            OutgoingShare(
                content = source.content, originalLanguage = source.originalLanguage, forwardedFromId = source.id,
                forwardedFromConversationId = sourceConversationId, effectFlags = protection.effectFlags,
                ephemeralDuration = protection.ephemeralDuration, deviceCopy = ShareDeviceCopy(source),
            )
        }
        val trimmed = caption.trim()
        if (trimmed.isEmpty()) return ShareOutgoingResult.Ready(posts)
        return ShareOutgoingResult.Ready(posts + plainText(trimmed, captionProtection(copies.map { it.second })))
    }

    /** La légende ne survit pas à une flamme (durée la plus courte) et se floute avec un flouté. */
    private fun captionProtection(copies: List<ContentExitLaw.CopyProtection>): ContentExitLaw.CopyProtection {
        val shortest = copies.mapNotNull { it.ephemeralDuration }.minOrNull()
        val blurred = copies.any { it.isBlurred }
        val flags = copies.fold(0L) { acc, c -> acc or c.effectFlags } and
            (MessageEffectFlags.BLURRED or MessageEffectFlags.EPHEMERAL or MessageEffectFlags.EPHEMERAL_AFTER_READ)
        return ContentExitLaw.CopyProtection(
            effectFlags = if (shortest == null) flags and MessageEffectFlags.BLURRED else flags,
            isBlurred = blurred,
            ephemeralDuration = shortest,
        )
    }
}
