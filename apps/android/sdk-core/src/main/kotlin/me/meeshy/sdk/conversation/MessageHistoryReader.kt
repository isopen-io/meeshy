package me.meeshy.sdk.conversation

import me.meeshy.sdk.session.AccountFence
import me.meeshy.sdk.session.commitOrWrite

import androidx.room.withTransaction
import me.meeshy.core.database.entity.SyncMetaEntity
import me.meeshy.sdk.model.sync.LiveReceiptsContinuity
import me.meeshy.sdk.model.sync.ThreadContiguity

import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import java.time.Instant
import me.meeshy.sdk.identity.SurfaceIdentities
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.isoToEpochMillisOrNull
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.core.database.dao.MessageDao
import me.meeshy.core.database.dao.SyncMetaDao
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.cache.CachePolicy
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.cache.SystemCacheClock
import me.meeshy.sdk.cache.cacheFirstFlow
import me.meeshy.sdk.e2ee.PlaintextErasureLedger
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.MessageApi
import me.meeshy.sdk.net.rawApiCall

/**
 * The read side of a conversation's messages: the cache-first stream, the explicit refresh, the
 * cache-only peek and the backwards pagination. One domain — what the list shows, and how much
 * of the history it holds. Owns the per-conversation observe window that ties them together.
 */
internal class MessageHistoryReader(
    private val messageApi: MessageApi,
    private val database: MeeshyDatabase,
    private val messageDao: MessageDao,
    private val syncMetaDao: SyncMetaDao,
    private val clock: CacheClock,
    /** #13558 — a page lands only while the account that asked for it is still the one signed in. */
    private val fence: AccountFence? = null,
    /** #13792 — chaque page servie nourrit le registre des régimes. */
    private val regime: EndToEndRegimeKeeper? = null,
    /** Les événements arrivés avant leur message, rejoués à l'ingestion. */
    private val events: MessageEventBuffer? = null,
    /** #14655 — la file durable des clairs E2EE à retirer du coffre. */
    private val erasures: PlaintextErasureLedger? = null,
    /** Les traductions déjà reçues, superposées aux messages servis. */
    private val translations: TranslationLayer? = null,
    /** #16012 — les fichiers locaux de mon envoi suivent la ligne qu'une page sert avant l'accusé. */
    private val media: AcknowledgedBubbleMedia? = null,
    /** #19049 — the window sends its validator only while the socket kept its receipts live since its last full read. */
    private val receipts: LiveReceiptsContinuity? = null,
    /** #26651 — the languages every window asks for; `null`: the pages carry every translation. */
    private val languages: MessageWindowLanguages? = null,
    /** #26651 — every page read here completes its reduced senders before it is shown or written. */
    private val identities: SurfaceIdentities = SurfaceIdentities.None,
    /** #26863 — the files of a message a page declares gone leave the device with it. */
    private val files: DeletedAttachmentFilePurger = DeletedAttachmentFilePurger.None,
) {
    /**
     * #5189 — the nominal-flow observe window, per conversation: how many of
     * the newest rows [MessageCacheSource.observe] is bounded to. Starts at
     * [INITIAL_HISTORY_WINDOW] (bigger than the server's own default
     * recent-window fetch — `limitStr = '20'`, `services/gateway/src/routes/
     * conversations/messages-list.ts:189` — so a fresh sync never overflows
     * it) and grows by exactly as many rows as [loadOlder] actually pages
     * in, so a row that becomes cached stays observable — scroll-back is
     * never truncated by the bound. Held HERE rather than on a
     * [MessageCacheSource] instance: [cacheSource] builds a fresh one on
     * every call (see [messagesStream], [refresh]), and [loadOlder] never
     * touches a cache source at all — a per-instance field would reset on
     * every call and never see [loadOlder]'s growth.
     */
    private val historyWindows = ConcurrentHashMap<String, MutableStateFlow<HistoryWindow>>()

    /** #19115 — one revalidation at a time per thread, out of reach of the stream's cancellations. */
    private val revalidations = ThreadRevalidations()

    private fun historyWindow(conversationId: String): MutableStateFlow<HistoryWindow> =
        historyWindows.getOrPut(conversationId) { MutableStateFlow(HistoryWindow.Recent(INITIAL_HISTORY_WINDOW)) }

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
    ): Flow<CacheResult<List<LocalMessage>>> {
        returnToPresent(conversationId)
        val source = cacheSource(conversationId, StreamFreshness(STREAM_CLOCK, policy.freshForMillis))
        return cacheFirstFlow(policy, source, STREAM_CLOCK, onRevalidateError = onSyncError)
    }

    /** #14670 — an anchored window gives way to the recent one: a new open, a send, « back to the present ». */
    fun returnToPresent(conversationId: String) {
        historyWindow(conversationId).update { if (it is HistoryWindow.Anchored) HistoryWindow.Recent(INITIAL_HISTORY_WINDOW) else it }
    }

    /**
     * #14670 — « back to the present » from an anchored window: the recent window, and the recent page read
     * from the server. The cache may end where the anchored walk stopped; showing the newest cached rows would
     * then stop in the past, with nothing left to page newer.
     */
    suspend fun jumpToPresent(conversationId: String) {
        if (historyWindow(conversationId).value !is HistoryWindow.Anchored) return
        returnToPresent(conversationId)
        cacheSource(conversationId).revalidatePresent()
    }

    /**
     * #14670 — opens the thread ON [messageId] (a search hit, a link). A message already in the observed
     * window moves nothing; otherwise the window centred on it is read (`around`), merged into Room, and
     * the observed window is anchored on it: from its oldest row to its newest when newer messages remain
     * (paged by [loadNewer]), to the present otherwise. Throws on a network failure.
     */
    suspend fun loadAround(conversationId: String, messageId: String, limit: Int = OLDER_PAGE_SIZE): MessageLanding {
        if (isObserved(conversationId, messageId)) return MessageLanding.InWindow
        val ticket = fence?.currentTicket()
        val response = when (val result = rawApiCall { identities.messagePage { messageApi.listWindowAround(conversationId, messageId, limit) } }) {
            is NetworkResult.Success -> result.data
            is NetworkResult.Failure -> throw MessageSyncException(result.error.message)
        }
        if (!response.success) throw MessageSyncException("around window refused")
        val page = response.data
        val stamps = page.mapNotNull { isoToEpochMillisOrNull(it.createdAt) }
        val from = stamps.minOrNull()
        if (page.none { it.id == messageId } || from == null) return MessageLanding.NotFound
        val hasNewer = response.hasNewer == true
        fence.commitOrWrite(ticket) { ingestion().ingest(page, clock.nowMillis()) } ?: return MessageLanding.NotFound
        historyWindow(conversationId).value = HistoryWindow.Anchored(from, if (hasNewer) stamps.max() else null)
        return MessageLanding.Anchored(hasNewer = hasNewer, hasOlder = response.cursorPagination?.hasMore ?: true)
    }

    /**
     * #14670 — forward pagination of an anchored window: the page after its newest row (`after`), merged
     * into Room, the window's newer bound moved to it — or released to the present once the server has
     * nothing newer. Returns whether newer messages remain; inert outside an anchored window.
     */
    suspend fun loadNewer(conversationId: String, pageSize: Int = OLDER_PAGE_SIZE): Boolean {
        val window = historyWindow(conversationId).value as? HistoryWindow.Anchored ?: return false
        val through = window.throughMillis ?: return false
        val ticket = fence?.currentTicket()
        val after = Instant.ofEpochMilli(through).toString()
        val response = when (val result = rawApiCall { identities.messagePage { messageApi.listAfter(conversationId, after, pageSize) } }) {
            is NetworkResult.Success -> result.data
            is NetworkResult.Failure -> throw MessageSyncException(result.error.message)
        }
        if (!response.success) throw MessageSyncException("newer page refused")
        val page = response.data
        fence.commitOrWrite(ticket) { ingestion().ingest(page, clock.nowMillis()) } ?: return true
        val newest = page.mapNotNull { isoToEpochMillisOrNull(it.createdAt) }.maxOrNull()
        val reachedPresent = response.cursorPagination?.hasMore != true || newest == null || newest <= through
        // The window may have moved meanwhile (an older page lowered its bound): the newer bound moves on the
        // CURRENT window, never on the snapshot taken before the request — a stale compare dropped it (recette S8).
        historyWindow(conversationId).update { current ->
            if (current !is HistoryWindow.Anchored) current
            else current.copy(throughMillis = if (reachedPresent || current.throughMillis == null) null else maxOf(current.throughMillis, newest ?: through))
        }
        return !reachedPresent
    }

    /** Whether the thread SHOWS [messageId]: under a gap (#19114), a recent row below it is held but not shown. */
    private suspend fun isObserved(conversationId: String, messageId: String): Boolean =
        when (val window = historyWindow(conversationId).value) {
            is HistoryWindow.Recent -> {
                val gapTop = syncMetaDao.watermark(ThreadSyncKey.gapOf(conversationId))
                messageDao.recentForConversation(conversationId, window.size).any { row ->
                    row.id == messageId && (gapTop == null || row.sendState != null || row.createdAt >= gapTop)
                }
            }
            is HistoryWindow.Anchored -> messageDao.find(messageId)?.takeIf { it.conversationId == conversationId }
                ?.let { it.createdAt >= window.fromMillis && it.createdAt <= (window.throughMillis ?: Long.MAX_VALUE) } == true
        }

    private fun ingestion() = MessageIngestPipeline(database, regime = regime, events = events, erasures = erasures)

    /** Explicit refresh of a conversation's messages (pull / retry): always reads, joining a flight in progress. Throws on failure. */
    suspend fun refresh(conversationId: String) {
        cacheSource(conversationId).refresh()
    }

    /** #26651 — the list's preload of the recent window ([MessageCacheSource.preload]). Throws on failure. */
    suspend fun preload(conversationId: String) {
        cacheSource(conversationId).preload()
    }

    /** #26651 — [MessageCacheSource.expectWindow]. */
    suspend fun expectWindow(conversationId: String): ExpectedThreadWindow = cacheSource(conversationId).expectWindow()

    /** #26651 — whether the thread's recent window was ever read from the server and is still held. */
    suspend fun isWindowRead(conversationId: String): Boolean = syncMetaDao.lastSyncedAt(ThreadSyncKey.of(conversationId)) != null

    /**
     * Targeted completion of ONE message by its id (#13797): the socket payload of a received forward
     * carries `forwardedFromId` without the `forwardedFrom` preview the list route serves, so the
     * thread asks the server for that single message instead of re-reading the page. Best effort —
     * returns whether the row was merged; a failure or a revoked account changes nothing. A [limit] above one
     * reads the WINDOW around the message (the voice note whose transcription `transcription:ready` never brought,
     * with its neighbours' translations) and merges all of it through the same ingestion.
     *
     * That ingestion is a page's own ([ingestion], #18915): it is also the way back of a gesture the server refused
     * for good, so the regime ledger learns from what it serves, the events that arrived before the row replay, and a
     * sealed message served gone (deleted, expired, a view-once I opened) records its erasure here as on a page.
     */
    suspend fun refreshMessage(conversationId: String, messageId: String, limit: Int = 1): Boolean =
        readBack(conversationId, messageId, limit) is MessageReadBack.Served

    /**
     * [refreshMessage], saying what the read PROVED (#19047). A read the gateway answered without serving the message —
     * around an id it no longer knows it serves the newest page instead — proves the message gone for this reader:
     * [MessageReadBack.Absent]. A failed read, a refused envelope or an account that closed meanwhile prove nothing:
     * [MessageReadBack.Unknown].
     *
     * [networkBudgetMillis] bounds the REQUEST only (audit D2): an answer that never comes proves nothing, but a page the
     * gateway DID serve is ingested whole — a deadline that expires during the Room write must not turn a served read
     * into an `Unknown` after its effects landed.
     */
    suspend fun readBack(conversationId: String, messageId: String, limit: Int = 1, networkBudgetMillis: Long? = null): MessageReadBack {
        val ticket = fence?.currentTicket()
        val read = suspend { rawApiCall { identities.messages { messageApi.listAround(conversationId, messageId, limit) } } }
        val result = if (networkBudgetMillis == null) read() else withTimeoutOrNull(networkBudgetMillis) { read() }
        val response = when (result) {
            is NetworkResult.Success -> result.data
            is NetworkResult.Failure, null -> return MessageReadBack.Unknown
        }
        val page = response.data?.takeIf { response.success } ?: return MessageReadBack.Unknown
        val target = page.firstOrNull { it.id == messageId }
            ?: return fence.commitOrWrite(ticket) { MessageReadBack.Absent } ?: MessageReadBack.Unknown
        val served = if (limit > 1) page else listOf(target)
        val now = clock.nowMillis()
        fence.commitOrWrite(ticket) { ingestion().ingest(served, now) } ?: return MessageReadBack.Unknown
        return MessageReadBack.Served(target)
    }

    /**
     * Cache-only read of a conversation's [limit] most recent messages, oldest
     * first — a "peek" surface (hard-press preview card) that must render
     * instantly without a network round-trip. Deliberately skips the
     * background-revalidate half of [messagesStream]'s stale-while-revalidate
     * contract: a preview the user may dismiss within a second should never
     * trigger unbounded background sync work. Empty on a never-synced
     * conversation (mirrors [messagesStream]'s cold-cache [CacheResult.Empty]).
     */
    suspend fun recentMessages(conversationId: String, limit: Int = PREVIEW_LIMIT): List<LocalMessage> =
        messageDao.recentForConversation(conversationId, limit).asReversed().let { rows ->
            translations?.ensureLoaded(rows.map { it.serverId ?: it.id })
            rows.map { row -> row.toLocalMessage().let { translations?.project(it) ?: it } }
        }

    /** Whether the cached window was synced within the messages policy's freshness window, for the languages of its reader. */
    suspend fun isCacheFresh(conversationId: String): Boolean {
        val syncedAt = syncMetaDao.lastSyncedAt(ThreadSyncKey.of(conversationId)) ?: return false
        return clock.nowMillis() - syncedAt < CachePolicy.Messages.freshForMillis && syncMetaDao.threadCovers(conversationId, languages?.asked())
    }

    /**
     * The aperçu's network read: the [limit] newest messages of the conversation, oldest first,
     * served as-is and NOT merged into Room (the preview never rewrites the cache the thread
     * paints from). `null` on any failure — the caller keeps what it already shows.
     */
    suspend fun recentMessagesFromNetwork(conversationId: String, limit: Int = PREVIEW_LIMIT): List<ApiMessage>? {
        val ticket = fence?.currentTicket()
        val response = when (val result = rawApiCall { identities.messages { messageApi.list(conversationId, offset = 0, limit = limit) } }) {
            is NetworkResult.Success -> result.data
            is NetworkResult.Failure -> return null
        }
        val page = response.data?.takeIf { response.success } ?: return null
        if (ticket != null && fence?.isCurrent(ticket) == false) return null
        return page.sortedBy { isoToEpochMillisOrNull(it.createdAt) ?: 0L }.takeLast(limit)
    }

    /**
     * Backwards pagination: fetches the page of messages older than the oldest
     * cached server row (`before` cursor) and appends it to the Room cache.
     * The freshness watermark is untouched — history pages do not make the
     * newest page fresher. Returns whether more history remains.
     *
     * #19114 — while a gap lies under the recent window, the cursor is the oldest row of the segment ABOVE it (the gap's
     * top), never the oldest of the newest rows held, which sits below the gap: the page fills the gap from its top, and
     * the gap closes once a page reaches the contiguous history ([crossGap]).
     */
    suspend fun loadOlder(conversationId: String, pageSize: Int = OLDER_PAGE_SIZE): Boolean {
        val ticket = fence?.currentTicket()
        val window = historyWindow(conversationId).value
        val gapTop = if (window is HistoryWindow.Recent) syncMetaDao.watermark(ThreadSyncKey.gapOf(conversationId)) else null
        val cursor = when {
            gapTop != null -> messageDao.oldestSyncedSince(conversationId, gapTop)
            window is HistoryWindow.Recent -> messageDao.oldestSyncedAmongRecent(conversationId, window.size)
            window is HistoryWindow.Anchored -> messageDao.oldestSyncedSince(conversationId, window.fromMillis)
            else -> null
        } ?: return true
        val response = when (
            val result = rawApiCall { identities.messages { messageApi.list(conversationId, limit = pageSize, before = cursor.id) } }
        ) {
            is NetworkResult.Success -> result.data
            is NetworkResult.Failure -> throw MessageSyncException(result.error.message)
        }
        val page = response.data
        if (!response.success || page == null) {
            throw MessageSyncException(response.error ?: response.message ?: "Unknown error")
        }
        // #26651 — a cursor read is answered under `cursorPagination` alone: a last page as long as the limit used to
        // look like more, and cost one empty request.
        val hasMore = response.cursorPagination?.hasMore ?: response.pagination?.hasMore ?: (page.size >= pageSize)
        val now = clock.nowMillis()
        fence.commitOrWrite(ticket) {
            ingestion().ingest(page, now)
            if (gapTop != null) crossGap(conversationId, gapTop, cursor.createdAt, page, exhausted = !hasMore)
            Unit
        } ?: return true
        // #5189 — grow the observe window by exactly what was just paged in,
        // so these older rows (now cached) are not immediately hidden again
        // by messagesStream's bound. An anchored window lowers its older bound instead.
        if (page.isNotEmpty()) historyWindow(conversationId).update { it.grownBy(page) }
        return hasMore
    }

    /**
     * #19114 — what a backward page read from the gap's top proves ([ThreadContiguity.afterOlderPage]): it lowers the top,
     * or closes the gap up to its cursor once it reaches the contiguous history. It lands only on the gap it was read from:
     * a revalidation that closed or reopened the gap meanwhile wrote what its own reads proved.
     */
    private suspend fun crossGap(conversationId: String, readTop: Long, cursorAt: Long, page: List<ApiMessage>, exhausted: Boolean) {
        val key = ThreadSyncKey.of(conversationId)
        val gapKey = ThreadSyncKey.gapOf(conversationId)
        database.withTransaction {
            if (syncMetaDao.watermark(gapKey) != readTop) return@withTransaction
            val pageOldest = page.mapNotNull { isoToEpochMillisOrNull(it.createdAt) }.minOrNull()
            val next = ThreadContiguity(syncMetaDao.watermark(key), readTop).afterOlderPage(cursorAt, pageOldest, exhausted)
            syncMetaDao.setWatermark(key, next.watermark)
            val top = next.gapTop
            if (top == null) syncMetaDao.delete(gapKey) else syncMetaDao.upsert(SyncMetaEntity(gapKey, clock.nowMillis(), top))
        }
    }

    private fun HistoryWindow.grownBy(page: List<ApiMessage>): HistoryWindow = when (this) {
        is HistoryWindow.Recent -> copy(size = size + page.size)
        is HistoryWindow.Anchored -> page.mapNotNull { isoToEpochMillisOrNull(it.createdAt) }.minOrNull()
            ?.let { oldest -> copy(fromMillis = minOf(fromMillis, oldest)) } ?: this
    }

    private fun cacheSource(conversationId: String, streamFreshness: StreamFreshness? = null) = MessageCacheSource(
        conversationId = conversationId,
        database = database,
        messageDao = messageDao,
        syncMetaDao = syncMetaDao,
        messageApi = messageApi,
        clock = clock,
        historyWindow = historyWindow(conversationId),
        fence = fence,
        regime = regime,
        events = events,
        erasures = erasures,
        translations = translations,
        media = media,
        revalidations = revalidations,
        streamFreshness = streamFreshness,
        receipts = receipts,
        languages = languages,
        identities = identities,
        files = files,
    )

    companion object {
        /** The stream reads the system clock, never the reader's (`cacheFirstFlow`'s default): its freshness check too. */
        private val STREAM_CLOCK: CacheClock = SystemCacheClock

        const val OLDER_PAGE_SIZE = 30

        /**
         * #5189 — the nominal observe window's starting size (see
         * [historyWindowSizes]'s doc-comment): comfortably above the
         * server's own default recent-window fetch (20 rows) so a fresh
         * sync is never trimmed on first render, and matches
         * [OLDER_PAGE_SIZE] — the one "screen's worth" size this client
         * already reasons in.
         */
        const val INITIAL_HISTORY_WINDOW = OLDER_PAGE_SIZE
        const val PREVIEW_LIMIT = 5
    }
}
