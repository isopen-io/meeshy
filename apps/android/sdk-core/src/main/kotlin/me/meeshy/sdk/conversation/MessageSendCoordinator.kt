package me.meeshy.sdk.conversation

import androidx.room.withTransaction
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import java.time.Instant
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.core.database.dao.MessageDao
import me.meeshy.core.database.entity.OutboxEntity
import me.meeshy.sdk.model.EndToEndRegime
import me.meeshy.sdk.model.ContentOrigin
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.media.MediaAdoption
import me.meeshy.sdk.media.MediaBlobStore
import me.meeshy.sdk.media.PendingMediaPreviewing
import me.meeshy.sdk.media.MediaDeadEnd
import me.meeshy.sdk.media.MediaLocationRefusal
import me.meeshy.sdk.model.ConversationWriteRestriction
import me.meeshy.sdk.media.MediaLoss
import me.meeshy.sdk.media.MediaOnlineOnly
import me.meeshy.sdk.media.MediaRefusal
import me.meeshy.sdk.media.MediaServerUnavailable
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.ApiMessageSender
import me.meeshy.sdk.model.LocationKind
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.MessageEffects
import me.meeshy.sdk.model.MessageEffectsEncoder
import me.meeshy.sdk.model.MessageSticker
import me.meeshy.sdk.model.send.AttachmentRightRefusal
import me.meeshy.sdk.model.send.MessageRelation
import me.meeshy.sdk.model.send.OutgoingAttachments
import me.meeshy.sdk.model.send.OutgoingMessage
import me.meeshy.sdk.model.send.SendAttemptContext
import me.meeshy.sdk.model.socket.SendMessageAck
import me.meeshy.sdk.model.socket.acknowledgedBy
import me.meeshy.sdk.model.SharedPlace
import me.meeshy.sdk.model.media.OutgoingAttachmentRules
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.outbox.OutboxEnqueueResult
import me.meeshy.sdk.outbox.OutboxIds
import me.meeshy.sdk.outbox.OutboxKind
import me.meeshy.sdk.outbox.OutboxLanes
import me.meeshy.sdk.outbox.OutboxMutation
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.outbox.OutboxState
import me.meeshy.sdk.outbox.stateEnum
import me.meeshy.sdk.session.AccountClosedException

/**
 * The send lifecycle of one outgoing message (ARCHITECTURE.md §5): the optimistic `SENDING`
 * bubble and its queued `SEND_MESSAGE`, the server ACK that replaces it, the outbox giving up,
 * and the user's retry. One domain — the local `cid_` row from birth to reconciliation.
 */
internal class MessageSendCoordinator(
    private val database: MeeshyDatabase,
    private val messageDao: MessageDao,
    private val outboxRepository: OutboxRepository,
    private val clock: CacheClock,
    /** #13792 — l'accusé d'envoi nourrit le registre des régimes comme tout message servi. */
    private val regime: EndToEndRegimeKeeper? = null,
    /** #14890 — à l'accusé, le fichier local d'un média envoyé rejoint le cache typé sous son adresse canonique. */
    private val adoption: MediaAdoption? = null,
    /** #15104 — l'aperçu local d'un média en attente part avec sa bulle : accusé, annulation, retrait. */
    private val previews: PendingMediaPreviewing? = null,
    /** L'aperçu de la liste suit mon envoi : posé à l'envoi optimiste, recalculé quand la bulle est retirée. */
    listPreviews: SendPreviewSink? = null,
    /** #26580 — les octets scellés des pièces d'une bulle retirée partent avec elle. */
    private val blobs: MediaBlobStore? = null,
) {
    private val stager = OptimisticMessageStager(database, messageDao, listPreviews)
    private val settlement = AcknowledgedBubbleMedia(adoption, previews)

    /**
     * Optimistic send: the message appears instantly as a `SENDING` bubble backed by Room, and a
     * `SEND_MESSAGE` mutation is queued on the conversation's FIFO outbox lane. Returns the
     * bubble's id.
     *
     * **Cet identifiant est un `cid_`, jamais un `cmid_`** (#4624). Il porte QUATRE roles, et ils
     * ne sont pas separables : id de la ligne Room, corps `clientMessageId` envoye au gateway, cle
     * de la ligne d'outbox (que `reconcileSent` reinjecte dans `deleteByIds`) et — le role qui les
     * scelle — identifiant LOCAL par lequel `MessageCacheSource.persist` purge la bulle optimiste,
     * en lisant le `clientMessageId` que le SERVEUR renvoie. Les quatre partagent donc une valeur,
     * et le serveur impose son format : `^cid_<uuid v4 minuscule>` aux trois portes (REST, socket,
     * lien anonyme). `OutboxIds.cmid()` produisait un prefixe que les trois rejetaient en 400 —
     * aucun message ne partait d'Android.
     *
     * [clientMessageId] : un `cid_` fourni par l'appelant (un partage le DERIVE de son geste, destinataire et rang : stable
     * au rejeu). Une bulle deja nee sous ce `cid_` n'est ni reecrite ni remise en file ; un `cid_` mal forme est refuse.
     *
     * Le `cmid` reste la cle des mutations qui ne sont PAS des messages (amis, preferences,
     * televersements de media) : il ne voyage pas sur ce fil-ci.
     */
    suspend fun sendOptimistic(
        conversationId: String,
        content: String,
        originalLanguage: String,
        sender: MeeshyUser,
        replyToId: String? = null,
        storyReplyToId: String? = null,
        forwardedFromId: String? = null,
        forwardedFromConversationId: String? = null,
        effects: MessageEffects = MessageEffects(),
        messageType: String = "text",
        attachmentUploadCmids: List<String> = emptyList(),
        attachments: List<ApiMessageAttachment> = emptyList(),
        location: SharedPlace? = null,
        forwardedAttachmentIds: List<String>? = null,
        sticker: MessageSticker? = null,
        clientMessageId: String? = null,
        attachmentReplyToId: String? = null,
        copyAttachmentsFromMessageId: String? = null,
        origin: ContentOrigin? = null,
        beforeQueueing: (suspend () -> Unit)? = null,
    ): String = enqueueOptimistic(
        conversationId = conversationId,
        content = content,
        originalLanguage = originalLanguage,
        sender = sender,
        replyToId = replyToId,
        storyReplyToId = storyReplyToId,
        forwardedFromId = forwardedFromId,
        forwardedFromConversationId = forwardedFromConversationId,
        effects = effects,
        messageType = messageType,
        attachmentUploadCmids = attachmentUploadCmids,
        attachments = attachments,
        location = location,
        forwardedAttachmentIds = forwardedAttachmentIds,
        sticker = sticker,
        clientMessageId = clientMessageId,
        attachmentReplyToId = attachmentReplyToId,
        copyAttachmentsFromMessageId = copyAttachmentsFromMessageId,
        origin = origin,
        beforeQueueing = beforeQueueing,
    ).cid

    /**
     * [sendOptimistic], qui dit en plus si la ligne est EN FILE (#20182) : une file pleine ou une écriture qui échoue laisse
     * la bulle en échec et rend `isQueued = false` ; un rejeu sous un `cid_` déjà né est en file tant que sa bulle n'a pas échoué.
     */
    suspend fun enqueueOptimistic(
        conversationId: String,
        content: String,
        originalLanguage: String,
        sender: MeeshyUser,
        replyToId: String? = null,
        storyReplyToId: String? = null,
        forwardedFromId: String? = null,
        forwardedFromConversationId: String? = null,
        effects: MessageEffects = MessageEffects(),
        messageType: String = "text",
        attachmentUploadCmids: List<String> = emptyList(),
        attachments: List<ApiMessageAttachment> = emptyList(),
        location: SharedPlace? = null,
        forwardedAttachmentIds: List<String>? = null,
        sticker: MessageSticker? = null,
        clientMessageId: String? = null,
        attachmentReplyToId: String? = null,
        copyAttachmentsFromMessageId: String? = null,
        origin: ContentOrigin? = null,
        beforeQueueing: (suspend () -> Unit)? = null,
    ): QueuedSend {
        require(clientMessageId == null || OutboxIds.isValidCid(clientMessageId)) { "clientMessageId must be a cid_ id" }
        val cid = clientMessageId ?: OutboxIds.cid()
        // A replay of the same share (reopened sheet, retry after a partial series) finds its bubble: nothing is born twice.
        if (clientMessageId != null) messageDao.find(cid)?.let { return QueuedSend(cid, it.sendState != LocalSendState.FAILED.name) }
        val ticket = outboxRepository.currentTicket()
        val now = clock.nowMillis()
        val wire = MessageEffectsEncoder.encode(effects, Instant.ofEpochMilli(now))
        // A queued send references each prerequisite upload by its cmid until the
        // drainer grafts the real gateway id in (MessageMediaWriteBack); an empty
        // list keeps a text-only send exactly as before (null attachmentIds).
        val placeholderIds = attachmentUploadCmids.filter { it.isNotBlank() }.distinct()
        // Fan-out de partage : la cible 2..N dépend de la ligne de son origine (son `cid_`), qui greffe l'id serveur à l'accusé.
        val fanoutOrigin = copyAttachmentsFromMessageId?.takeIf { OutboxIds.isValidCid(it) && it != cid }
        val chosenPieces = forwardedAttachmentIds?.filter { it.isNotBlank() }?.distinct()?.takeIf { it.isNotEmpty() }
        val optimistic = ApiMessage(
            id = cid,
            conversationId = conversationId,
            senderId = sender.id,
            content = content,
            messageType = messageType,
            originalLanguage = originalLanguage,
            replyToId = replyToId,
            storyReplyToId = storyReplyToId,
            createdAt = Instant.ofEpochMilli(now).toString(),
            sender = ApiMessageSender(
                userId = sender.id,
                displayName = sender.displayName,
                username = sender.username,
                avatar = sender.avatar,
            ),
            clientMessageId = cid,
            attachments = attachments,
            location = location,
            locationKind = LocationKind.FIXED.takeIf { location != null },
            sticker = sticker,
            forwardedFromId = forwardedFromId,
            forwardedFromConversationId = forwardedFromConversationId,
            origin = (origin ?: ContentOrigin.FORWARDED.takeIf { !forwardedFromId.isNullOrBlank() })?.wire,
            metadata = SendTrace(
                forwardedAttachmentIds = chosenPieces,
                ephemeralDuration = wire.ephemeralDuration,
                attachmentReplyToId = attachmentReplyToId,
                copyAttachmentsFromMessageId = copyAttachmentsFromMessageId,
            ).stamp(),
            effectFlags = wire.effectFlags,
            isBlurred = wire.isBlurred,
            isViewOnce = wire.isViewOnce,
            expiresAt = wire.expiresAt,
        )
        val outgoing = OutgoingMessage(
            conversationId = conversationId,
            content = content,
            relation = MessageRelation.legacy(
                replyToId, storyReplyToId, forwardedFromId, forwardedFromConversationId, attachmentReplyToId,
            ),
            attachments = OutgoingAttachments(placeholderIds.ifEmpty { null }),
            messageType = messageType,
            location = location,
            sticker = sticker,
            copyAttachmentsFromMessageId = copyAttachmentsFromMessageId,
            forwardedAttachmentIds = chosenPieces,
            origin = origin,
        )
        // #7451 — la requête ne porte que la durée et le bit ; l'échéance locale reste sur la bulle d'affichage.
        val request = outgoing.wireRequest(
            SendAttemptContext(cid, now, effects, originalLanguage, reusesExistingRow = clientMessageId != null),
            content = content,
        )
        stager.stage(optimistic, now)
        try {
            beforeQueueing?.invoke()
            val queued = outboxRepository.tryEnqueue(
                OutboxMutation(
                    kind = OutboxKind.SEND_MESSAGE,
                    lane = OutboxLanes.forMessage(conversationId),
                    targetId = conversationId,
                    payload = MeeshyApi.json.encodeToString(request),
                    dependsOn = placeholderIds.toSet() + listOfNotNull(fanoutOrigin),
                    cmid = cid,
                ),
                ticket,
            )
            if (queued is OutboxEnqueueResult.QueueFull) markSendFailed(cid)
            return QueuedSend(cid, isQueued = queued !is OutboxEnqueueResult.QueueFull)
        } catch (closed: AccountClosedException) {
            stager.withdraw(cid)
            throw closed
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            withContext(NonCancellable) { stager.failEnqueue(cid, failure) }
            return QueuedSend(cid, isQueued = false)
        }
    }

    /**
     * Server ACK for an optimistic send: atomically replaces the local `cmid`
     * row with the authoritative server message — no flicker, no duplicate.
     */
    suspend fun reconcileSent(cmid: String, serverMessage: ApiMessage) {
        val now = clock.nowMillis()
        val optimisticAttachments = optimisticAttachmentsOf(cmid)
        database.withTransaction {
            DedicatedTranslationRows.rekey(database, cmid, serverMessage, optimisticAttachments, now)
            messageDao.deleteByIds(listOf(cmid))
            messageDao.upsertAll(listOf(MessageEntityFactory.cached(serverMessage, now)))
            MessageIdReconciliation.recordAck(database, cmid, serverMessage.id, serverMessage.conversationId, now)
        }
        TranslationLayer.of(database).forget(listOf(cmid))
        regime?.learnFromServed(listOf(serverMessage))
        settlement.settle(optimisticAttachments, serverMessage.attachments)
    }

    /** Le pont `cid_ -> id serveur` écrit à l'accusé ([MessageIdReconciliation.recordAck]) ; `null` tant que non acquitté. */
    suspend fun serverIdOf(localId: String): String? = database.pendingIdDao().byLocalId(localId)?.serverId

    /**
     * Accusé de la SOCKET (repli du REST) : il ne porte que `messageId` et `createdAt`, la bulle optimiste fournit le reste.
     * Même réconciliation atomique que [reconcileSent] — la bulle devient le message serveur, sans doublon. Une bulle déjà
     * remplacée (le `message:new` est arrivé le premier) n'a plus rien à réconcilier.
     */
    suspend fun reconcileAcknowledged(cmid: String, ack: SendMessageAck) {
        val bubble = messageDao.find(cmid)?.let { runCatching { MeeshyApi.json.decodeFromString<ApiMessage>(it.payload) }.getOrNull() } ?: return
        reconcileSent(cmid, bubble.acknowledgedBy(ack))
    }

    /** Retire la bulle [cmid] dont l'envoi est parti dans une autre conversation (#20076) ; l'aperçu de liste suit. */
    suspend fun withdrawLocal(cmid: String) = dropBubble(cmid)

    /** Retire la bulle optimiste [cmid] et, avec elle, les aperçus locaux de ses médias. */
    private suspend fun dropBubble(cmid: String) {
        val optimisticAttachments = previews?.let { optimisticAttachmentsOf(cmid) }.orEmpty()
        stager.withdraw(cmid)
        previews?.release(optimisticAttachments)
    }

    private suspend fun optimisticAttachmentsOf(cmid: String): List<ApiMessageAttachment> =
        messageDao.find(cmid)?.let { row ->
            runCatching { MeeshyApi.json.decodeFromString<ApiMessage>(row.payload).attachments }.getOrNull()
        }.orEmpty()

    /**
     * The outbox exhausted its retries — surface the bubble as retryable. A send refused because a media's
     * location cannot be removed ([MediaLocationRefusal], #13550), or whose media was lost on the device ([MediaLoss], #13554),
     * or whose Kernel piece the server refuses ([MediaRefusal], #26580), keeps that reason on the bubble, which says it. So
     * does a send refused for its attachment right ([AttachmentRightRefusal], #16053), a Kernel piece cut on its way
     * ([MediaOnlineOnly], #26549) or not taken by the server ([MediaServerUnavailable], #26580) — but those bubbles stay
     * retryable by hand: the right may come, the network and the server too.
     */
    suspend fun markSendFailed(cmid: String, reason: String? = null) {
        val row = messageDao.find(cmid)
        if (row == null || !isSaid(reason)) {
            messageDao.updateSendState(cmid, LocalSendState.FAILED.name)
            return
        }
        messageDao.recordSendAttempt(cmid, LocalSendState.FAILED.name, row.retryCount, reason)
    }

    /**
     * User-initiated retry of a failed bubble: flips it back to `SENDING` and
     * revives its outbox row (or re-enqueues from the cached payload when the
     * row is gone). A bubble refused for its location or by the server, or whose media was lost (#13554), is never retried — the
     * same bytes would be refused again: the tap REMOVES it (bubble, outbox row, uploads and their bytes), so the author can
     * pick another file (#13550). Its exhausted uploads are revived with it (#13820): a bubble that gave up waiting for its
     * conversation's mode resends its kept bytes. The new try forgets why the last one failed: the bubble never gives an old
     * reason for a new failure.
     */
    suspend fun retrySend(cmid: String) {
        val row = messageDao.find(cmid) ?: return
        if (isDefinitive(row.lastError)) {
            clearSendMessageRow(cmid)
            return
        }
        messageDao.recordSendAttempt(cmid, LocalSendState.SENDING.name, row.retryCount, null)
        if (outboxRepository.retryWithPrerequisites(cmid)) return
        val message = MeeshyApi.json.decodeFromString<ApiMessage>(row.payload)
        // #22297 — une bulle scellée sans ligne d'envoi n'a que le littéral : il ne se remet jamais en file en clair.
        if (EndToEndRegime.sealsRow(message)) {
            messageDao.updateSendState(cmid, LocalSendState.FAILED.name)
            return
        }
        val trace = SendTrace.read(message)
        if (message.expectsUploadedPiece(trace)) {
            resendFromUploads(cmid, row.retryCount)
            return
        }
        val outgoing = OutgoingMessage(
            conversationId = message.conversationId,
            content = message.content,
            relation = MessageRelation.legacy(
                message.replyToId, message.storyReplyToId, message.forwardedFromId,
                message.forwardedFromConversationId, trace.attachmentReplyToId,
            ),
            messageType = message.messageType,
            location = message.location,
            sticker = message.sticker,
            copyAttachmentsFromMessageId = trace.copyAttachmentsFromMessageId,
            forwardedAttachmentIds = trace.forwardedAttachmentIds,
            origin = ContentOrigin.fromWire(message.origin),
        )
        val effects = message.effects.copy(ephemeralDuration = trace.ephemeralDuration)
        val context = SendAttemptContext(
            cmid, clock.nowMillis(), effects, message.originalLanguage ?: LanguageResolver.FALLBACK_LANGUAGE,
            reusesExistingRow = true,
        )
        outboxRepository.enqueue(
            OutboxMutation(
                kind = OutboxKind.SEND_MESSAGE,
                lane = OutboxLanes.forMessage(message.conversationId),
                targetId = message.conversationId,
                payload = MeeshyApi.json.encodeToString(outgoing.wireRequest(context, content = message.content)),
                cmid = cmid,
            ),
        )
    }

    /**
     * La ligne d'envoi de la bulle [cid] a disparu alors que sa pièce devait être téléversée (arrêt du processus entre les
     * téléversements et l'enfilage du message, #16168) : reposter le corps seul donnerait « message vide ». Les téléversements
     * qui lui restent repartent avec un budget neuf et le message est remis en file derrière eux ; sans eux, la pièce est
     * perdue et la bulle le dit (un second appui la retire).
     */
    private suspend fun resendFromUploads(cid: String, retryCount: Int) {
        val uploads = outboxRepository.uploadsOfMessage(cid)
        if (uploads.isEmpty()) {
            messageDao.recordSendAttempt(cid, LocalSendState.FAILED.name, retryCount, MediaLoss.REASON)
            return
        }
        if (!queueBehind(cid, uploads)) markSendFailed(cid)
    }

    /**
     * Au démarrage (#16168) : la bulle de pièces [cid], toujours à l'envoi mais sans ligne de message, repart derrière les
     * téléversements qui lui survivent. Rend `false` — la bulle reste à marquer en échec — s'il ne lui en reste aucun, si elle
     * a une ligne, ou si elle n'attend pas de pièce. Jamais d'envoi partiel : s'il manque une pièce de la bulle, les
     * téléversements qui restent sont retirés (leurs octets scellés partent au balayage des orphelins) et la bulle échoue.
     */
    suspend fun resumeOrphanedUploads(cid: String): Boolean {
        val row = messageDao.find(cid) ?: return false
        if (outboxRepository.row(cid) != null) return false
        val message = MeeshyApi.json.decodeFromString<ApiMessage>(row.payload)
        if (!message.expectsUploadedPiece(SendTrace.read(message))) return false
        val uploads = outboxRepository.uploadsOfMessage(cid)
        if (uploads.isEmpty()) return false
        if (uploads.size < message.attachments.size) {
            uploads.forEach { outboxRepository.discard(it.cmid) }
            return false
        }
        return queueBehind(cid, uploads)
    }

    /** Les téléversements épuisés de la bulle repartent avec un budget neuf, et son message est mis en file derrière eux. */
    private suspend fun queueBehind(cid: String, uploads: List<OutboxEntity>): Boolean {
        uploads.filter { it.stateEnum == OutboxState.EXHAUSTED }.forEach { outboxRepository.retry(it.cmid) }
        val cmids = uploads.map { it.cmid }
        return sendPostedBubble(cid, cmids, cmids.toSet())
    }

    private fun ApiMessage.expectsUploadedPiece(trace: SendTrace): Boolean =
        sticker == null && location == null &&
            trace.forwardedAttachmentIds.isNullOrEmpty() && trace.copyAttachmentsFromMessageId.isNullOrEmpty() &&
            (attachments.isNotEmpty() || messageType in PIECE_TYPES)

    /**
     * Met en file l'envoi d'une bulle DÉJÀ posée au tap (groupe de pièces, texte, lieu) sous son `cid_` : le message réutilise
     * l'identifiant de la bulle optimiste, sans en créer une seconde. [attachmentIds] sont les identifiants serveur des pièces
     * montées, ou les `cmid` de leurs téléversements durables que le drainer greffera ([dependsOn]). Rend `false` si la bulle
     * a disparu ou si la file est pleine (la bulle passe alors en échec).
     */
    suspend fun sendPostedBubble(cid: String, attachmentIds: List<String> = emptyList(), dependsOn: Set<String> = emptySet()): Boolean {
        val row = messageDao.find(cid) ?: return false
        val message = MeeshyApi.json.decodeFromString<ApiMessage>(row.payload)
        val trace = SendTrace.read(message)
        val placeholders = attachmentIds.filter { it.isNotBlank() }.distinct()
        val outgoing = OutgoingMessage(
            conversationId = message.conversationId,
            content = message.content,
            relation = MessageRelation.legacy(
                message.replyToId, message.storyReplyToId, message.forwardedFromId,
                message.forwardedFromConversationId, trace.attachmentReplyToId,
            ),
            attachments = OutgoingAttachments(placeholders.ifEmpty { null }),
            messageType = message.messageType,
            location = message.location,
            sticker = message.sticker,
            copyAttachmentsFromMessageId = trace.copyAttachmentsFromMessageId,
            forwardedAttachmentIds = trace.forwardedAttachmentIds,
            origin = ContentOrigin.fromWire(message.origin),
        )
        val effects = message.effects.copy(ephemeralDuration = trace.ephemeralDuration)
        val context = SendAttemptContext(
            cid, clock.nowMillis(), effects, message.originalLanguage ?: LanguageResolver.FALLBACK_LANGUAGE,
            reusesExistingRow = true,
        )
        val queued = outboxRepository.tryEnqueue(
            OutboxMutation(
                kind = OutboxKind.SEND_MESSAGE,
                lane = OutboxLanes.forMessage(message.conversationId),
                targetId = message.conversationId,
                payload = MeeshyApi.json.encodeToString(outgoing.wireRequest(context, content = message.content)),
                dependsOn = dependsOn,
                cmid = cid,
            ),
            outboxRepository.currentTicket(),
        )
        if (queued is OutboxEnqueueResult.QueueFull) {
            markSendFailed(cid)
            return false
        }
        return true
    }

    /** Relance la bulle en échec [cmid] — son état repasse à l'envoi, sa ligne et ses téléversements repartent. */
    suspend fun retryByClientMessageId(cmid: String) = retrySend(cmid)

    /** Relance tous les envois en échec du compte : chaque bulle relancée repasse à l'envoi. */
    suspend fun retryAllFailed(): Int {
        val revived = outboxRepository.retryAll()
        revived.forEach { messageDao.updateSendState(it, LocalSendState.SENDING.name) }
        return revived.size
    }

    /**
     * L'utilisateur annule l'envoi EN ATTENTE [cmid] : sa ligne d'outbox ET sa bulle optimiste disparaissent. Un envoi déjà
     * parti (en vol) n'est pas annulé — sa bulle reste.
     */
    suspend fun cancelPendingSend(cmid: String) {
        if (outboxRepository.cancelPendingSend(cmid, ::dropBytes)) dropBubble(cmid)
    }

    /**
     * Retire la bulle d'un envoi échoué, sa ligne d'outbox (quel que soit son état sauf en vol), ses téléversements et leurs
     * octets scellés, tout de suite (#26580) : quitter la conversation aussitôt n'en laisse rien à moitié.
     */
    suspend fun clearSendMessageRow(cmid: String) = withContext(NonCancellable) {
        if (outboxRepository.row(cmid)?.state == OutboxState.INFLIGHT.name) return@withContext
        outboxRepository.clearSendMessageRow(cmid, ::dropBytes)
        dropBubble(cmid)
    }

    private suspend fun dropBytes(upload: String) {
        blobs?.remove(upload)
    }

    /** La bulle garde la raison qu'elle sait dire ; les autres échecs n'en disent aucune. */
    private fun isSaid(reason: String?): Boolean =
        isDefinitive(reason) || AttachmentRightRefusal.isReason(reason) || MediaOnlineOnly.isReason(reason) || MediaServerUnavailable.isReason(reason)

    private fun isDefinitive(reason: String?): Boolean =
        MediaDeadEnd.isReason(reason) || OutgoingAttachmentRules.isDefinitiveReason(reason) || ConversationWriteRestriction.fromReason(reason) != null

    private companion object {
        val PIECE_TYPES = setOf("image", "video", "audio", "file")
    }
}

/** Un envoi optimiste et ce que l'outbox en a fait (#20182) : `isQueued = false`, la bulle est en échec, rien ne partira. */
data class QueuedSend(val cid: String, val isQueued: Boolean)
