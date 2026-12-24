package me.meeshy.sdk.share

import android.content.Context
import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import java.io.IOException
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import me.meeshy.core.e2ee.content.E2eeAttachmentTranscript
import me.meeshy.core.e2ee.content.E2eeSealedPlace
import me.meeshy.sdk.R
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.conversation.MessageRepository
import me.meeshy.sdk.e2ee.libsignal.EndToEndContentSending
import me.meeshy.sdk.e2ee.libsignal.EndToEndDraft
import me.meeshy.sdk.e2ee.piece.EndToEndPieceSealing
import me.meeshy.sdk.e2ee.piece.EndToEndPieceStore
import me.meeshy.sdk.e2ee.piece.OpenedPieceStream
import me.meeshy.sdk.e2ee.piece.OpenedPieceUpload
import me.meeshy.sdk.e2ee.piece.SealablePiece
import me.meeshy.sdk.e2ee.piece.SealablePoster
import me.meeshy.sdk.e2ee.piece.ServedOriginals
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.media.MediaUploadQueue
import me.meeshy.sdk.media.OutgoingMediaSanitizer
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.AttachmentMessageType
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.MessageEffects
import me.meeshy.sdk.model.SharedPlace
import me.meeshy.sdk.model.interlocutor
import me.meeshy.sdk.model.share.OutgoingShare
import me.meeshy.sdk.model.share.ShareDeviceCopy
import me.meeshy.sdk.model.share.ShareFailure
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.network.NetworkMonitor

/** Ce qu'un appareil trop ancien pour lire les pièces ou le lieu d'un message chiffré affiche à leur place. */
internal fun interface EndToEndFallbackText {
    fun text(): String
}

/**
 * L'envoi réel de [ShareDeviceSending]. Le clair d'une pièce chiffrée ne quitte jamais la mémoire sans être rechiffré : la file
 * des envois ordinaires scelle ses octets par le Keystore, et la voie chiffrée ne pose que le blob.
 *
 * Modèle de menace : un serveur qui sert une pièce de son choix sous un message chiffré (seule une pièce que le coffre a
 * authentifiée se copie), ou un message chiffré dont une partie n'a pas été ouverte (rien ne part).
 */
@Singleton
internal class ShareDeviceSender @Inject constructor(
    private val conversations: ConversationRepository,
    private val messages: MessageRepository,
    private val uploads: MediaUploadQueue,
    private val opened: EndToEndPieceStore,
    private val originals: ServedOriginals,
    private val sealing: EndToEndPieceSealing,
    private val contents: EndToEndContentSending,
    private val sanitizer: OutgoingMediaSanitizer,
    private val network: NetworkMonitor,
    private val fallback: EndToEndFallbackText,
) : ShareDeviceSending {

    override suspend fun copy(share: OutgoingShare, conversationId: String, sender: MeeshyUser, clientMessageId: String?): ShareFailure? {
        val copy = share.deviceCopy ?: return ShareFailure.SEALED_SOURCE
        val items = copy.pieces.map { openedItem(it) ?: return ShareFailure.SEALED_SOURCE }
        val cmids = mutableListOf<String>()
        return try {
            items.forEach { cmids += uploads.enqueue(it, conversationId = conversationId) }
            messages.sendOptimistic(
                conversationId = conversationId,
                content = share.content,
                originalLanguage = languageOf(share, sender),
                sender = sender,
                forwardedFromId = share.forwardedFromId,
                forwardedFromConversationId = share.forwardedFromConversationId,
                effects = effectsOf(share),
                messageType = copy.pieces.map { AttachmentMessageType.forMime(it.mimeType) }.distinct().let { types ->
                    if (types.isEmpty()) TEXT else types.singleOrNull() ?: AttachmentMessageType.FILE
                },
                attachmentUploadCmids = cmids,
                attachments = copy.pieces.mapIndexed { index, piece -> bubblePiece(cmids[index], piece, share.effectFlags) },
                location = copy.place,
                clientMessageId = clientMessageId,
            )
            null
        } catch (failure: Exception) {
            withContext(NonCancellable) { cmids.forEach { uploads.cancel(it) } }
            if (failure is IOException) unavailable() else throw failure
        }
    }

    override suspend fun seal(share: OutgoingShare, conversationId: String, sender: MeeshyUser, clientMessageId: String?): ShareFailure? {
        val copy = share.deviceCopy
        if (copy == null && share.forwardedFromId != null) return ShareFailure.SEALED_SOURCE
        val pieces = copy?.let { held -> held.pieces.map { sealable(it, held) ?: return ShareFailure.SEALED_SOURCE } }.orEmpty()
        val draft = EndToEndDraft(share.content, languageOf(share, sender), place = copy?.place?.let(::placeOf))
        return deliver(draft, pieces, conversationId, sender, effectsOf(share), clientMessageId)
    }

    override suspend fun sealIncoming(
        text: String,
        files: List<MediaUploadItem>,
        conversationId: String,
        sender: MeeshyUser,
        clientMessageId: String?,
    ): ShareFailure? {
        if (text.isBlank() && files.isEmpty()) return ShareFailure.NOTHING_TO_SEND
        val cleaned = mutableListOf<Pair<MediaUploadItem, MediaUploadItem>>()
        return try {
            files.forEach { file ->
                val clean = when (val result = sanitizer.sanitize(file)) {
                    is NetworkResult.Success -> result.data
                    is NetworkResult.Failure -> return ShareFailure.GENERIC
                }
                cleaned += clean to file
            }
            val pieces = cleaned.map { (clean, _) ->
                SealablePiece(clean.mimeType, clean.fileName, durationMs = clean.durationMs) { clean.source.open() }
            }
            deliver(EndToEndDraft(text, languageOf(null, sender)), pieces, conversationId, sender, MessageEffects(), clientMessageId)
        } finally {
            cleaned.forEach { (clean, file) -> sanitizer.release(clean, file) }
        }
    }

    /** Ce qui interdit l'envoi (groupe, pair inconnu, hors ligne) se juge AVANT de chiffrer : aucun blob ne part pour rien. */
    private suspend fun deliver(
        draft: EndToEndDraft,
        pieces: List<SealablePiece>,
        conversationId: String,
        sender: MeeshyUser,
        effects: MessageEffects,
        clientMessageId: String?,
    ): ShareFailure? {
        val peer = peerOf(conversationId, sender.id) ?: return ShareFailure.SEALED_DESTINATION
        if (pieces.isNotEmpty() && !network.isOnline.value) return ShareFailure.UNREACHABLE
        return try {
            val outgoing = draft.copy(attachments = sealing.seal(pieces), fallback = fallback.text(), mayTurnReadable = false)
            contents.send(conversationId, peer, outgoing, sender, effects, clientMessageId)
            null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: IOException) {
            unavailable()
        }
    }

    private suspend fun peerOf(conversationId: String, readerId: String): String? {
        fun ApiConversation.peer() = interlocutor(readerId)?.userId
        return conversations.cachedById(conversationId)?.peer()
            ?: (conversations.getById(conversationId) as? NetworkResult.Success)?.data?.peer()
    }

    private fun unavailable(): ShareFailure = if (network.isOnline.value) ShareFailure.GENERIC else ShareFailure.UNREACHABLE

    private fun sealable(piece: ApiMessageAttachment, copy: ShareDeviceCopy): SealablePiece? {
        val token = openedToken(piece)
        if (token == null && copy.isRequired) return null
        val type = token?.let { opened.facts(it) }?.contentType ?: piece.mimeType ?: OCTET_STREAM
        val poster = piece.thumbnailUrl?.takeIf { token != null }?.substringAfterLast('/')
        return SealablePiece(
            contentType = type,
            fileName = piece.originalName ?: piece.fileName,
            width = piece.width,
            height = piece.height,
            durationMs = piece.duration?.toLong(),
            thumbHash = piece.thumbHash,
            transcript = piece.transcription?.let { said -> (said.text ?: said.transcribedText)?.let { E2eeAttachmentTranscript(said.language, it) } },
            poster = poster?.let { id -> opened.facts(id)?.let { SealablePoster(it.contentType) { OpenedPieceStream(opened.open(id)) } } },
        ) { if (token != null) OpenedPieceStream(opened.open(token)) else originals.open(piece.id) }
    }

    /** Une pièce que CET appareil a authentifiée et sait rouvrir ; jamais une adresse que le serveur aurait servie. */
    private fun openedToken(piece: ApiMessageAttachment): String? =
        piece.fileUrl?.takeIf { piece.openedOnDevice }?.substringAfterLast('/')?.takeIf { opened.facts(it) != null }

    private fun openedItem(piece: ApiMessageAttachment): MediaUploadItem? {
        val token = openedToken(piece) ?: return null
        val facts = opened.facts(token) ?: return null
        return MediaUploadItem(
            source = OpenedPieceUpload(facts.size) { opened.open(token) },
            fileName = facts.fileName.orEmpty(),
            mimeType = facts.contentType,
            durationMs = piece.duration?.toLong(),
        )
    }

    private fun bubblePiece(cmid: String, piece: ApiMessageAttachment, effectFlags: Long) = ApiMessageAttachment(
        id = cmid,
        fileName = piece.originalName,
        originalName = piece.originalName,
        mimeType = piece.mimeType,
        fileSize = piece.fileSize,
        thumbHash = piece.thumbHash,
        width = piece.width,
        height = piece.height,
        duration = piece.duration,
        effectFlags = effectFlags,
    )

    private fun placeOf(place: SharedPlace) = E2eeSealedPlace(
        address = place.address?.take(E2eeSealedPlace.TEXT_MAX_LENGTH),
        category = place.category?.take(E2eeSealedPlace.TEXT_MAX_LENGTH),
        latitude = place.latitude,
        longitude = place.longitude,
        name = place.name?.take(E2eeSealedPlace.TEXT_MAX_LENGTH),
    )

    private fun effectsOf(share: OutgoingShare) = MessageEffects(flags = share.effectFlags, ephemeralDuration = share.ephemeralDuration)

    private fun languageOf(share: OutgoingShare?, sender: MeeshyUser): String =
        share?.originalLanguage?.takeIf { it.isNotBlank() }
            ?: sender.systemLanguage?.takeIf { it.isNotBlank() }
            ?: LanguageResolver.FALLBACK_LANGUAGE

    private companion object {
        const val TEXT = "text"
        const val OCTET_STREAM = "application/octet-stream"
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface ShareDeviceSendingModule {
    @Binds
    fun bindsShareDeviceSending(impl: ShareDeviceSender): ShareDeviceSending

    companion object {
        @Provides
        fun providesFallbackText(@ApplicationContext context: Context): EndToEndFallbackText =
            EndToEndFallbackText { context.getString(R.string.e2ee_attachment_fallback) }
    }
}
