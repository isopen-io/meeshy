package me.meeshy.sdk.conversation

import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.withContext
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.core.database.dao.MessageDao
import me.meeshy.sdk.e2ee.PlaintextErasureLedger
import me.meeshy.core.database.dao.SyncMetaDao
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.cache.CachePolicy
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.identity.SurfaceIdentities
import me.meeshy.sdk.media.MediaAdoption
import me.meeshy.sdk.media.MediaBlobStore
import me.meeshy.sdk.media.PendingMediaPreviewing
import me.meeshy.sdk.mediahub.ConversationMediaHubIndex
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ContentOrigin
import me.meeshy.sdk.model.socket.SendMessageAck
import me.meeshy.sdk.model.sync.LiveReceiptsContinuity
import me.meeshy.sdk.model.ReadStatusSummary
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.MessageEffects
import me.meeshy.sdk.model.MessageSticker
import me.meeshy.sdk.model.SharedPlace
import me.meeshy.sdk.model.TranscriptionSegment
import me.meeshy.sdk.model.outbox.DeletionRefusal
import me.meeshy.sdk.model.outbox.RefusedDeletionSettlement
import me.meeshy.sdk.model.outbox.RefusedDeletionVerdict
import me.meeshy.sdk.model.search.ConversationSearchResults
import me.meeshy.sdk.net.api.MessageApi
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.session.AccountFence
import me.meeshy.sdk.session.AccountTicket
import me.meeshy.sdk.session.withAccountTicket

/**
 * The messages of a conversation, offline-first (ARCHITECTURE.md §4, §5): Room is the single
 * source, every mutation is optimistic and rides the outbox.
 *
 * A facade — every member delegates to the one collaborator that owns its domain, so the
 * offline work evolves one domain at a time:
 *  - [MessageHistoryReader] — the cache-first stream, refresh, peek and backwards pagination;
 *  - [MessageSendCoordinator] — the optimistic send, its ACK reconciliation, failure and retry;
 *  - [MessageMutationWriter] — optimistic reactions, edit, delete and pin;
 *  - [MessageEnrichmentWriter] — translations, transcriptions and audio translations;
 *  - [MessageReceiptWriter] — delivery and read receipts.
 */
@Singleton
class MessageRepository internal constructor(
    private val history: MessageHistoryReader,
    private val sends: MessageSendCoordinator,
    private val mutations: MessageMutationWriter,
    private val enrichment: MessageEnrichmentWriter,
    private val receipts: MessageReceiptWriter,
    private val erasures: PlaintextErasureLedger? = null,
    private val searches: MessageSearchReader? = null,
) : OrphanedUploadResumer {
    @Inject
    constructor(
        messageApi: MessageApi,
        database: MeeshyDatabase,
        messageDao: MessageDao,
        syncMetaDao: SyncMetaDao,
        outboxRepository: OutboxRepository,
        clock: CacheClock,
        /** #13792 — chaque message servi (REST, accusé d'envoi) nourrit le registre des régimes : jamais absent. */
        regime: EndToEndRegimeKeeper,
        fence: AccountFence? = null,
        /** Les événements arrivés avant leur message : gardés par les écrivains, rejoués par l'ingestion. */
        events: MessageEventBuffer? = null,
        /** #14655 — la file durable des clairs E2EE à retirer du coffre. */
        erasures: PlaintextErasureLedger? = null,
        /** #14890 — le fichier local d'un média envoyé rejoint le cache typé à l'accusé. */
        adoption: MediaAdoption? = null,
        /** #15104 — l'aperçu local d'un média en attente part avec sa bulle. */
        previews: PendingMediaPreviewing? = null,
        /** L'aperçu de la liste de conversations suit mon envoi optimiste et son retrait. */
        listPreviews: SendPreviewSink? = null,
        /** L'index des médias de la conversation suit les messages supprimés. */
        mediaIndex: ConversationMediaHubIndex? = null,
        /** #19049 — la fenêtre n'envoie son validateur que tant que la socket a tenu ses accusés depuis sa dernière lecture entière. */
        receipts: LiveReceiptsContinuity? = null,
        /** #26580 — les octets scellés des pièces d'une bulle retirée partent avec elle. */
        blobs: MediaBlobStore? = null,
        /** #26651 — les langues que chaque fenêtre demande : la page gardée dit pour lesquelles elle a été filtrée. */
        languages: MessageWindowLanguages? = null,
        /** #26651 — chaque page de messages annonce ses auteurs réduits et les complète depuis le cache de personnes. */
        identities: SurfaceIdentities = SurfaceIdentities.None,
        /** #26863 — les fichiers d'un message parti quittent l'appareil avec lui. */
        files: DeletedAttachmentFilePurger = DeletedAttachmentFilePurger.None,
    ) : this(
        history = MessageHistoryReader(
            messageApi, database, messageDao, syncMetaDao, clock, fence, regime, events, erasures, TranslationLayer.of(database),
            media = AcknowledgedBubbleMedia(adoption, previews, AcknowledgedBubbleMedia.ORIGIN_PAGE),
            receipts = receipts,
            languages = languages,
            identities = identities,
            files = files,
        ),
        sends = MessageSendCoordinator(
            database, messageDao, outboxRepository, clock, regime, adoption, previews = previews, listPreviews = listPreviews, blobs = blobs,
        ),
        mutations = MessageMutationWriter(
            CachedMessageUpdater(database, messageDao, fence),
            outboxRepository,
            clock,
            EditRevisionLedger(database.editRevisionDao(), clock, fence),
            events,
            mediaIndex = mediaIndex,
            files = files,
        ),
        enrichment = MessageEnrichmentWriter(CachedMessageUpdater(database, messageDao, fence), TranslationLayer.of(database), clock),
        receipts = MessageReceiptWriter(database, messageDao, fence, receipts),
        erasures = erasures,
        searches = MessageSearchReader(messageApi, database, clock, fence, regime, events, erasures),
    )

    /**
     * Cache-first message list for a conversation (ARCHITECTURE.md §4): the
     * cached messages (including optimistic local rows) are served immediately
     * and revalidated in the background, on the messages freshness window
     * ([CachePolicy.Messages], #18915) — the one [isCacheFresh] judges with.
     */
    fun messagesStream(
        conversationId: String,
        policy: CachePolicy = CachePolicy.Messages,
        onSyncError: (Throwable) -> Unit = {},
    ): Flow<CacheResult<List<LocalMessage>>> = history.messagesStream(conversationId, policy, onSyncError)

    /** Explicit refresh of a conversation's messages (pull / retry). Throws on failure. */
    suspend fun refresh(conversationId: String) = history.refresh(conversationId)

    /** #26651 — the list's preload: the thread's opening read, done ahead, never replayed on a refusal. Throws on failure. */
    internal suspend fun preload(conversationId: String) = history.preload(conversationId)

    /** #26651 — the thread's recent window, about to come joined to the list. */
    internal suspend fun expectWindow(conversationId: String): ExpectedThreadWindow = history.expectWindow(conversationId)

    /** #26651 — whether the thread's recent window was ever read from the server and is still held. */
    internal suspend fun isWindowRead(conversationId: String): Boolean = history.isWindowRead(conversationId)

    /**
     * Targeted read of one message by its id, merged into Room (#13797) — see
     * [MessageHistoryReader.refreshMessage]. Never throws; returns whether the row was merged.
     */
    suspend fun refreshMessage(conversationId: String, messageId: String): Boolean =
        history.refreshMessage(conversationId, messageId)

    /** [refreshMessage] over the [limit] messages around [messageId] (the single transcription refetch). */
    suspend fun refreshAround(conversationId: String, messageId: String, limit: Int): Boolean =
        history.refreshMessage(conversationId, messageId, limit)

    /**
     * Cache-only read of a conversation's [limit] most recent messages, oldest first — a "peek"
     * surface that renders instantly, without a network round-trip or a background revalidate.
     */
    suspend fun recentMessages(
        conversationId: String,
        limit: Int = MessageHistoryReader.PREVIEW_LIMIT,
    ): List<LocalMessage> = history.recentMessages(conversationId, limit)

    /** Whether the conversation's cached window is still within the messages freshness policy. */
    suspend fun isCacheFresh(conversationId: String): Boolean = history.isCacheFresh(conversationId)

    /** The aperçu's bounded network read (newest [limit], oldest first, not persisted); `null` on failure. */
    suspend fun recentMessagesFromNetwork(
        conversationId: String,
        limit: Int = MessageHistoryReader.PREVIEW_LIMIT,
    ): List<ApiMessage>? = history.recentMessagesFromNetwork(conversationId, limit)

    /**
     * Backwards pagination: appends the page of messages older than the oldest cached server row
     * to the Room cache. Returns whether more history remains.
     */
    suspend fun loadOlder(
        conversationId: String,
        pageSize: Int = MessageHistoryReader.OLDER_PAGE_SIZE,
    ): Boolean = history.loadOlder(conversationId, pageSize)

    /**
     * #14670 — opens the thread ON [messageId]: the window centred on it, when it is not already
     * observed. See [MessageHistoryReader.loadAround]. Throws on a network failure.
     */
    suspend fun loadAround(conversationId: String, messageId: String): MessageLanding =
        history.loadAround(conversationId, messageId)

    /**
     * Server search of one conversation: a page of [limit] hits for [query] after [cursor], merged into Room so
     * the thread can jump to any of them. Throws [MessageSearchException]; a 404 is an empty page.
     */
    suspend fun searchMessages(
        conversationId: String,
        query: String,
        cursor: String? = null,
        limit: Int = ConversationSearchResults.PAGE_SIZE,
    ): MessageSearchPage = searches?.search(conversationId, query, cursor, limit) ?: MessageSearchPage.EMPTY

    /** #14670 — the page after an anchored window; returns whether newer messages remain. */
    suspend fun loadNewer(conversationId: String): Boolean = history.loadNewer(conversationId)

    /** #14670 — leaves an anchored window for the recent one (« back to the present »). */
    fun returnToPresent(conversationId: String) = history.returnToPresent(conversationId)

    /** #14670 — leaves an anchored window AND reads the recent page: the thread lands on today. Throws on failure. */
    suspend fun jumpToPresent(conversationId: String) = history.jumpToPresent(conversationId)

    /**
     * Optimistic send: the message appears instantly as a `SENDING` bubble and a `SEND_MESSAGE`
     * mutation is queued on the conversation's FIFO outbox lane. Returns the bubble's `cid_`
     * id (never a `cmid_`, #4624 — see [MessageSendCoordinator.sendOptimistic]).
     *
     * [beforeQueueing] runs after the bubble is shown and before its send row exists: the heavy write of a piece's octets
     * goes behind the bubble. If it throws, the bubble stays, failed and retryable.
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
    ): String = history.returnToPresent(conversationId).let { sends.sendOptimistic(
        conversationId = conversationId,
        content = content,
        originalLanguage = originalLanguage,
        sender = sender,
        replyToId = replyToId,
        storyReplyToId = storyReplyToId,
        forwardedFromId = forwardedFromId,
        forwardedFromConversationId = forwardedFromConversationId,
        forwardedAttachmentIds = forwardedAttachmentIds,
        effects = effects,
        messageType = messageType,
        attachmentUploadCmids = attachmentUploadCmids,
        attachments = attachments,
        location = location,
        sticker = sticker,
        clientMessageId = clientMessageId,
        attachmentReplyToId = attachmentReplyToId,
        copyAttachmentsFromMessageId = copyAttachmentsFromMessageId,
        origin = origin,
        beforeQueueing = beforeQueueing,
    ) }

    /** Un texte optimiste qui dit s'il est EN FILE (#20182) : la redirection chiffré → lisible n'annonce que ce qui partira. */
    suspend fun sendQueued(
        conversationId: String,
        content: String,
        originalLanguage: String,
        sender: MeeshyUser,
        effects: MessageEffects = MessageEffects(),
        clientMessageId: String? = null,
    ): QueuedSend = history.returnToPresent(conversationId).let {
        sends.enqueueOptimistic(
            conversationId = conversationId,
            content = content,
            originalLanguage = originalLanguage,
            sender = sender,
            effects = effects,
            clientMessageId = clientMessageId,
        )
    }

    /**
     * Server ACK for an optimistic send: atomically replaces the local `cmid`
     * row with the authoritative server message — no flicker, no duplicate.
     */
    suspend fun reconcileSent(cmid: String, serverMessage: ApiMessage) =
        sends.reconcileSent(cmid, serverMessage)

    /** Server ACK of the socket fallback: the optimistic bubble becomes the acknowledged message. */
    suspend fun reconcileAcknowledged(cmid: String, ack: SendMessageAck) = sends.reconcileAcknowledged(cmid, ack)

    /** L'id serveur d'un message envoyé sous [localId] (`cid_`), une fois acquitté ; `null` sinon. */
    suspend fun serverIdOf(localId: String): String? = sends.serverIdOf(localId)

    /** The outbox exhausted its retries — surface the bubble as retryable, with the [reason] it says (#13550). */
    suspend fun markSendFailed(cmid: String, reason: String? = null) = sends.markSendFailed(cmid, reason)

    /** Envoie la bulle déjà posée au tap [cid] avec les pièces montées (ou leurs téléversements durables), sans bulle de plus. */
    suspend fun sendPostedBubble(cid: String, attachmentIds: List<String> = emptyList(), dependsOn: Set<String> = emptySet()): Boolean =
        sends.sendPostedBubble(cid, attachmentIds, dependsOn)

    /** Retire la bulle optimiste [cid] et recalcule l'aperçu de sa conversation : son envoi est parti ailleurs (#20076). */
    suspend fun withdrawLocal(cid: String) = sends.withdrawLocal(cid)

    /** User-initiated retry of a failed bubble: back to `SENDING`, its outbox row revived. */
    suspend fun retrySend(cmid: String) = sends.retrySend(cmid)

    /** #26580 — « Supprimer » sur la bulle [cmid] en échec : elle part tout de suite, avec ses téléversements et leurs octets. */
    suspend fun withdrawFailedSend(cmid: String) = sends.clearSendMessageRow(cmid)

    override suspend fun resume(cid: String): Boolean = sends.resumeOrphanedUploads(cid)

    /**
     * Optimistic reaction toggle on a server-acked message: the cached `reactionSummary` moves
     * instantly and an `ADD_REACTION`/`REMOVE_REACTION` mutation is queued. Returns whether the
     * toggle was applied.
     */
    suspend fun toggleReactionOptimistic(messageId: String, emoji: String, isAdding: Boolean): Boolean =
        mutations.toggleReactionOptimistic(messageId, emoji, isAdding)

    /** Applies a `message:edited` frame (the full server message) to the cached row. */
    suspend fun applyServerEdit(message: ApiMessage): Boolean = mutations.applyServerEdit(message)

    /** Applies a socket-driven reaction delta to the cache — no outbox involved. */
    suspend fun applyReactionDelta(messageId: String, emoji: String, delta: Int) =
        mutations.applyReactionDelta(messageId, emoji, delta)

    /**
     * Applies a `message:translation` socket update to the cache so the Prisme renders it live.
     * A no-op merge leaves the cached row untouched.
     */
    suspend fun applyTranslation(messageId: String, targetLanguage: String, translatedContent: String) =
        enrichment.applyTranslation(messageId, targetLanguage, translatedContent)

    /**
     * Applies a `transcription:ready` socket update to the matching audio attachment of the
     * cached message. A no-op merge leaves the cached row untouched.
     */
    suspend fun applyTranscription(
        messageId: String,
        attachmentId: String?,
        text: String,
        language: String?,
        confidence: Double?,
        durationMs: Long?,
        segments: List<TranscriptionSegment>? = null,
        speakerCount: Int? = null,
    ) = enrichment.applyTranscription(messageId, attachmentId, text, language, confidence, durationMs, segments, speakerCount)

    /**
     * Applies an `audio:translation-ready` socket update (the cloned-voice translation) to the
     * matching audio attachment of the cached message. A no-op merge leaves the row untouched.
     */
    suspend fun applyAudioTranslation(
        messageId: String,
        attachmentId: String?,
        language: String,
        url: String,
        transcription: String,
        durationMs: Long?,
        format: String?,
        cloned: Boolean,
        quality: Double?,
        voiceModelId: String?,
        ttsModel: String?,
        segments: List<TranscriptionSegment>? = null,
    ) = enrichment.applyAudioTranslation(
        messageId,
        attachmentId,
        language,
        url,
        transcription,
        durationMs,
        format,
        cloned,
        quality,
        voiceModelId,
        ttsModel,
        segments,
    )

    /**
     * Optimistic edit of a server-acked message: the cached content flips instantly, stale
     * translations are purged, and an `EDIT_MESSAGE` mutation joins the conversation's FIFO lane.
     */
    suspend fun editOptimistic(messageId: String, content: String, originalLanguage: String? = null): Boolean =
        mutations.editOptimistic(messageId, content, originalLanguage)

    /**
     * Optimistic delete: the cached message becomes a tombstone (content and translations wiped)
     * and a `DELETE_MESSAGE` mutation joins the conversation's FIFO lane.
     */
    suspend fun deleteOptimistic(messageId: String): Boolean = mutations.deleteOptimistic(messageId)

    /** Server-announced deletion (`message:deleted`): tombstone, sealed quotes; held until the row arrives if unknown. */
    suspend fun markDeleted(messageId: String, deletedAtIso: String, sparingOpenedViewOnce: Boolean = false, expired: Boolean = false) =
        mutations.markDeleted(messageId, deletedAtIso, sparingOpenedViewOnce, expired)

    /** Rollback of a refused deletion: the tombstone falls, the [snapshot] taken before it gives the content back. */
    suspend fun markUndeleted(messageId: String, snapshot: ApiMessage? = null) = mutations.markUndeleted(messageId, snapshot)

    /**
     * #14656 — the server ACCEPTED the deletion of [messageId]: only now may its end-to-end plaintext leave the vault
     * (iOS `confirmDeletion`). An optimistic tombstone erases nothing, so a refused deletion comes back readable.
     */
    suspend fun confirmDeletion(messageId: String) {
        erasures?.recordNamed(listOf(messageId))
    }

    /**
     * #19047, #22341 (ADR-039) — a deletion for everyone that the gateway refused, or whose retries ran out, keeps its
     * optimistic tombstone AND its plaintext until the server proves something; [RefusedDeletionSettlement] (`:core:model`)
     * says what proves what. The message is read back by its id with the tombstone in place — a served row cannot lift it,
     * and the plaintext of a message deleted on the device never shows again, not even for the time of the read:
     * - served alive ⇒ the tombstone falls and the server's copy takes its place (#18915);
     * - not served — a page without it, or no answer in time — ⇒ the [refusal] decides alone. A page without the message proves
     *   nothing of its deletion (a live message under the reader's history floor, #22313; ADR-038: « no longer served is not
     *   deleted »), and the list never serves a tombstone. The gateway's word that the message is gone ([DeletionRefusal.GONE],
     *   `MESSAGE_NOT_FOUND`, served by `dev` since #22475) confirms the deletion and erases the plaintext. A refusal the gateway
     *   serves only once it FOUND the message alive ([DeletionRefusal.ALIVE]), received a moment ago ([refusalIsFresh]) and
     *   answered by a page without it, gives the message back. Anything else decides NOTHING: the codeless 404 the production
     *   gateway (and `dev` before #22475) serves for a message it already deleted (exhausted on « Transient delivery failure »),
     *   a proxy, an old proof of life, and a read that never answered (#22423: it may still serve the message whole, where a
     *   give-back would hand it back empty). The tombstone and the plaintext stay, and the row waits, unmarked, for a read that
     *   proves something ([me.meeshy.sdk.outbox.senders.RefusedDeletionReplay]).
     *
     * #19422 — what the read decides belongs to the account that ASKED for it: its ticket is taken before the request, and
     * the settlement lands only while that account is still the current one — never in the same message id of the next
     * account, never stamped with whoever the session names when the write lands. [authorId], when given, is the account
     * that queued the deletion: under any other account the settlement is refused, the request would leave signed by one
     * account about the message of another.
     *
     * Audit A1 — the settlement starts once the outbox row is EXHAUSTED and nothing else ever lifts the tombstone (a served
     * copy never does once the deletion left the queue). It therefore runs out of reach of cancellation, and its read is
     * bounded in REAL time ([readBackBudgetMillis], on an IO thread: a virtual clock never ends it early) — an answer that
     * never comes proves nothing ([MessageReadBack.Unknown]), and the row is left for the replay.
     *
     * Audit D1 (#22316) — nothing erases the plaintext of a message that is not marked deleted in the cache, not even the
     * gateway's word that it is gone: it was given back alive, and it stays so.
     *
     * Returns whether the settlement was DECIDED: `false` when it was refused (another account queued it, the account changed
     * during the read) or when nothing was proved — the row then still waits, unmarked, for the replay.
     */
    suspend fun settleRefusedDeletion(
        conversationId: String?,
        messageId: String,
        refusal: DeletionRefusal = DeletionRefusal.SILENT,
        refusalIsFresh: Boolean = false,
        authorId: String? = null,
        readBackBudgetMillis: Long = READ_BACK_BUDGET_MS,
    ): Boolean = withContext(NonCancellable) {
        val ticket = mutations.ticket()
        if (!authorId.isNullOrBlank() && ticket != null && ticket.ownerId != authorId) return@withContext false
        val read = conversationId?.let { readBackWithin(it, messageId, readBackBudgetMillis) } ?: MessageReadBack.Unknown
        if (!mutations.isCurrent(ticket)) return@withContext false
        val served = (read as? MessageReadBack.Served)?.message
        when (RefusedDeletionSettlement.decide(refusal, read.deletionReadBack, refusalIsFresh)) {
            RefusedDeletionVerdict.RESTORE_SERVED, RefusedDeletionVerdict.RESTORE_UNSERVED -> mutations.markUndeleted(ticket, messageId, served)
            RefusedDeletionVerdict.CONFIRM -> confirmUnder(ticket, messageId)
            RefusedDeletionVerdict.APPLIED_BY_READ -> Unit
            RefusedDeletionVerdict.UNDECIDED -> return@withContext false
        }
        true
    }

    /** Audit D3 — a deletion of [messageId] is still on its way (queued or in flight): the tombstone it carries is that deletion's. */
    suspend fun hasQueuedDeletion(messageId: String): Boolean = mutations.deletionQueued(messageId)

    /** Whether the message is still marked deleted is decided INSIDE the write: a give-back landing meanwhile keeps its plaintext. */
    private suspend fun confirmUnder(ticket: AccountTicket?, messageId: String) {
        mutations.commitUnder(ticket) {
            withAccountTicket(ticket) { if (mutations.isTombstoned(messageId) != false) confirmDeletion(messageId) }
        }
    }

    /** Only the request is bounded (audit D2): the ingestion of a page already served is never cut by the deadline. */
    private suspend fun readBackWithin(conversationId: String, messageId: String, budgetMillis: Long): MessageReadBack =
        withContext(Dispatchers.IO) { history.readBack(conversationId, messageId, networkBudgetMillis = budgetMillis) }

    /** Whether [messageId] is marked deleted in the cache; `null` when no row carries it (audit D1). */
    suspend fun isMarkedDeleted(messageId: String): Boolean? = mutations.isTombstoned(messageId)

    /** Removes the named rows (either of their two ids) and their edit history. */
    suspend fun purgeMessages(messageIds: Collection<String>) = mutations.purgeMessages(messageIds)

    /**
     * Optimistic pin/unpin of a server-acked message: the cached `pinnedAt` flips instantly and a
     * `PIN_MESSAGE`/`UNPIN_MESSAGE` mutation is queued on the shared pin lane.
     */
    suspend fun setPinnedOptimistic(messageId: String, pin: Boolean): Boolean =
        mutations.setPinnedOptimistic(messageId, pin)

    /**
     * Applies a `read-status:updated` receipt to the conversation's cached messages: only own,
     * server-acked messages at or before the frontier move, and only upward.
     */
    suspend fun applyReadReceipt(
        conversationId: String,
        ownSenderId: String,
        deliveredCount: Int,
        readCount: Int,
        frontierIso: String?,
    ) = receipts.applyReadReceipt(conversationId, ownSenderId, deliveredCount, readCount, frontierIso)

    /** `read-status:updated` : le résumé ne touche que le message qu'il décrit ; `true` si la ligne a changé. */
    suspend fun applyReadStatusSummary(conversationId: String, summary: ReadStatusSummary, currentUserId: String): Boolean =
        receipts.applyReadStatusSummary(conversationId, summary, currentUserId)

    public companion object {
        /** Audit A1 — how long a refused deletion waits for its read back before settling on what it knows. */
        public const val READ_BACK_BUDGET_MS: Long = 15_000L
    }
}
