package me.meeshy.sdk.conversation

import me.meeshy.sdk.identity.ConversationIdentities
import me.meeshy.sdk.net.api.IdentityRefConversationListApi
import androidx.room.withTransaction
import java.time.Instant
import kotlinx.coroutines.launch
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flowOn
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.core.database.dao.ConversationDao
import me.meeshy.core.database.dao.SyncMetaDao
import me.meeshy.core.database.entity.ConversationEntity
import me.meeshy.core.database.entity.SyncMetaEntity
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.cache.CachePolicy
import me.meeshy.sdk.cache.SwrCacheSource
import me.meeshy.sdk.e2ee.EndToEndRegimeLedger
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ConversationVaultErasure
import me.meeshy.sdk.model.EndToEndRegime
import me.meeshy.sdk.model.EndToEndRegimeMemory
import me.meeshy.sdk.model.SealedCacheRetention
import me.meeshy.sdk.model.isDirect
import me.meeshy.sdk.model.isoToEpochMillisOrNull
import me.meeshy.sdk.model.keepingParticipantsOf
import me.meeshy.sdk.model.namesTwoPeople
import me.meeshy.sdk.model.presence.ServedPresencePage
import me.meeshy.sdk.model.presence.servedPresence
import me.meeshy.sdk.model.presence.withoutServedPresence
import me.meeshy.sdk.socket.ServedPresenceSink
import me.meeshy.sdk.net.ConditionalResult
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.ConversationApi
import me.meeshy.sdk.net.api.listConditionalResult
import me.meeshy.sdk.net.PagedResult
import me.meeshy.sdk.net.pagedApiCall
import me.meeshy.sdk.model.sync.PageFetchPlan
import me.meeshy.sdk.model.conversationlist.ConversationLiveFacet
import me.meeshy.sdk.model.conversationlist.ConversationLiveFacets
import me.meeshy.sdk.model.sync.KeyedSharedPass
import me.meeshy.sdk.model.sync.SyncOwnership
import me.meeshy.sdk.sync.SyncAccountProvider
import me.meeshy.sdk.sync.SyncCheckpointStore
import me.meeshy.sdk.sync.SyncDeltaFetching
import me.meeshy.sdk.sync.SyncDeltaOutcome
import me.meeshy.sdk.sync.SyncDeltaRequest
import me.meeshy.sdk.model.sync.ConversationDeltaRules
import me.meeshy.sdk.model.sync.DeltaApplyRules
import me.meeshy.sdk.model.sync.ReconcilePlan
import me.meeshy.sdk.sync.fetchPageWithRetry
import me.meeshy.sdk.sync.fetchPagesInParallel
import kotlinx.coroutines.CancellationException
import me.meeshy.sdk.search.LocalSearchIndex
import me.meeshy.sdk.session.AccountFence
import me.meeshy.sdk.session.AccountTicket
import me.meeshy.sdk.session.commitOrWrite
import me.meeshy.sdk.util.isoToEpochMillis

/** Thrown when a conversation revalidation fails; carries the API error message and the status answered, if any. */
internal class ConversationSyncException(message: String, val httpStatus: Int? = null) : Exception(message)

/**
 * Room-backed [SwrCacheSource] for the conversation list (ARCHITECTURE.md §4).
 * The list is cached as serialized payloads; `sync_meta` records freshness so an
 * unchanged list is not rewritten on every revalidation.
 */
internal class ConversationCacheSource(
    private val database: MeeshyDatabase,
    private val conversationDao: ConversationDao,
    private val syncMetaDao: SyncMetaDao,
    private val conversationApi: ConversationApi,
    private val clock: CacheClock,
    private val searchIndex: LocalSearchIndex,
    private val accountProvider: SyncAccountProvider = SyncAccountProvider.None,
    private val checkpoints: SyncCheckpointStore = SyncCheckpointStore(syncMetaDao),
    private val ownership: SyncOwnership<Unit> = SyncOwnership(),
    /** Conversations created here moments ago: a full sweep that does not serve them yet keeps them. */
    private val protectedIds: () -> Set<String> = { emptySet() },
    /** #12956 — the conversations this account has seen end-to-end encrypted: never served back in clear. */
    private val endToEnd: EndToEndRegimeLedger = EndToEndRegimeLedger.None,
    /** #13558 — the sweep's pages land only while the account that asked for them is still the one signed in. */
    private val fence: AccountFence? = null,
    /** #13647 — the cached payloads are decoded here, never on the thread of the screen that collects them. */
    private val decodeOn: CoroutineDispatcher = Dispatchers.Default,
    /** #13746 — the presence the gateway serves on the page seeds the session's presence map at cold start. */
    private val presenceSink: ServedPresenceSink = ServedPresenceSink.None,
    /** #14512 — `GET /sync` first on a warm cache; [SyncDeltaFetching.None] (an old server) keeps `GET /conversations` alone. */
    private val syncDelta: SyncDeltaFetching = SyncDeltaFetching.None,
    /** #18926 — what the realtime writes during a sweep: its page, built before, never undoes it. */
    private val journal: ConversationLiveJournal? = null,
    /** #19425, #19424 — the gestures still owed to the gateway (preferences, read frontier): replayed on every served row until acknowledged. */
    private val pendingGestures: PendingConversationGestures = PendingConversationGestures.None,
    /** #21923 — every decoded list, handed to the thread-opening memory (on [decodeOn], never the screen's thread). */
    private val decoded: (List<ApiConversation>) -> Unit = {},
    /** #23241 / #23275 — le cache de personnes : il apprend chaque page, et complète les personnes réduites avant écriture. */
    private val identities: ConversationIdentities = ConversationIdentities.None,
    /** #26651 — after an absence, the changed threads' recent windows come joined to the list. */
    private val joinedWindows: ThreadWindowJoining = ThreadWindowJoining.None,
) : SwrCacheSource<List<ApiConversation>> {

    /**
     * #18927 — ONE sweep at a time per account ticket: foreground, prewarm, the stream's collectors and an explicit refresh
     * join the sweep in flight instead of starting the same reads again; a catch-up ([catchUp]) queues exactly one more,
     * started after it. The sweep runs in its own job: a waiter the stream cancels leaves it to finish. A caller of another
     * account, or of a new session, never joins a sweep its fence would refuse to land: it starts its own.
     */
    private val passes = KeyedSharedPass(::revalidateOnce)

    /** The account whose cached e2ee rows were already folded into [endToEnd] (rows cached before #12956). */
    private var seededAccount: String? = null

    override fun observe(): Flow<List<ApiConversation>?> =
        combine(
            conversationDao.observeAll(),
            syncMetaDao.observe(RESOURCE_KEY),
        ) { rows, syncedAt ->
            // Cold cache (never synced) is null → CacheResult.Empty; a synced-but-
            // empty list is a real, non-null empty list → Fresh/Stale.
            if (rows.isEmpty() && syncedAt == null) {
                null
            } else {
                rows.map { MeeshyApi.json.decodeFromString<ApiConversation>(it.payload) }.also(decoded)
            }
        }.flowOn(decodeOn)

    override fun lastSyncedAt(): Flow<Long?> = syncMetaDao.observe(RESOURCE_KEY)

    /**
     * The outcome of one paginated sweep. [isComplete] — walked every page to
     * `hasMore = false` — gates pruning (#5186) and the watermark advance
     * (#5187). [notModified] and [capturedEtag] are #5188: a 304 on page 1
     * short-circuits the WHOLE sweep ([notModified] `true`, everything else at
     * its default/empty); [capturedEtag] is the page-1 response's `ETag`
     * header, captured ONLY when page 1 ALONE proved the sweep complete (see
     * [sweepPages] for why a page-1 ETag is unsafe to store otherwise).
     * [presence] is #13798: what each page said of presence, under the marks
     * taken when THAT page was asked for and when ITS response came back.
     */
    private class SweepOutcome(
        val conversations: List<ApiConversation> = emptyList(),
        val isComplete: Boolean = false,
        val notModified: Boolean = false,
        val capturedEtag: String? = null,
        val presence: List<ServedPresencePage> = emptyList(),
    ) {
        fun with(rows: List<ApiConversation>) = SweepOutcome(rows, isComplete, notModified, capturedEtag, presence)
    }

    /**
     * #23275 / #23296 — la page lue AVEC `identity-ref` quand l'annonce est permise, ses personnes réduites complétées
     * depuis le cache de personnes. Quand l'une ne se complète pas (route d'identités en échec, budget épuisé ou
     * indisponible), la MÊME lecture est rejouée sans l'annonce, donc servie entière : rien de réduit n'atteint Room.
     */
    private suspend fun identifiedSweep(updatedSince: String?, ifNoneMatch: String?): SweepOutcome {
        val tagged = identities.listApi
        val served = sweepPages(updatedSince, ifNoneMatch, tagged)
        if (served.notModified) return served
        identities.hydrate(served.conversations)?.let { return served.with(it) }
        if (tagged == null) throw ConversationSyncException("Unresolved identities in a whole conversation page")
        val whole = sweepPages(updatedSince, ifNoneMatch = null, tagged = null)
        val completed = identities.hydrate(whole.conversations)
            ?: throw ConversationSyncException("Unresolved identities in a whole conversation page")
        return whole.with(completed)
    }

    /** One page as it came back, with what it said of presence ([heardPage]). */
    private class Fetched(val result: PagedResult<List<ApiConversation>>, val presence: ServedPresencePage)

    /**
     * #13798 — what [rows] said of presence, marked by the presence map when the page was [requested]
     * and NOW, as its response is in hand: a status the socket delivers between two pages answers to
     * the page that came before it, never to the sweep's last page.
     */
    private fun heardPage(rows: List<ApiConversation>, requested: Long?): ServedPresencePage =
        rows.servedPresence().copy(requested = requested, receipt = presenceSink.receipt())

    /**
     * Pages through `GET /conversations` up to [PageFetchPlan.MAX_PAGES] (`× [PageFetchPlan.
     * PAGE_SIZE]` = 10 000, the same hard ceiling as iOS's full-sync —
     * `ConversationSyncEngine+Chargement.swift` — though Android walks more,
     * smaller pages to get there: `validatePagination` (gateway) caps `limit`
     * at 100). [updatedSince] `null` is a FULL sweep (`lastMessageAt DESC`
     * server-side); non-null is a DELTA sweep (`updatedAt` strictly greater
     * than it, `updatedAt ASC, id ASC` server-side) — the ordering differs, but
     * this loop doesn't depend on it: completeness is tracked by advancing
     * `offset` by however many rows the page actually returned, and by walking
     * pages until the server says `hasMore = false`, in EITHER order.
     *
     * A page whose envelope omits `pagination` entirely (absent, not
     * `hasMore = false`) is UNKNOWN completeness, not proven completeness —
     * treating it as "no more pages" is a failure direction backwards for a
     * DELETE (#5186 hardening): it turns a server that forgot to send the
     * block into data loss instead of a merely-stale cache. What was seen is
     * still returned (never discarded), but the sweep stops right there
     * (never proven complete, and pointless to keep paging blind).
     *
     * A transport failure (`NetworkResult.Failure`/[ConditionalResult.Failure])
     * throws — for a full sweep this is the pre-existing #5186 contract; for a
     * delta sweep it is the SAME contract, deliberately: [SwrCacheSource]'s
     * caller leaves the cached data untouched on a thrown revalidation and
     * retries at the next natural tick (5-minute cycle or socket-triggered
     * refresh), which re-evaluates delta-vs-full from the UNCHANGED,
     * still-recorded watermark — so a transient failure never needs a
     * same-call fallback to recover.
     *
     * #5188 — ONLY page 1 is conditional (`If-None-Match: [ifNoneMatch]`,
     * `null` sends none). Pages 2+ always use the plain, unconditional [list],
     * unchanged from #5187. This is deliberate, not an oversight: an `ETag`
     * hashes ONE exact response body (`sendWithETag`, `core-list.ts:892-906`),
     * so a page-1 304 can only be trusted to mean "the ENTIRE sweep is
     * unchanged" when page 1 ALONE was already proven sufficient (`hasMore =
     * false`) the time [ifNoneMatch] was captured — otherwise a byte-identical
     * page 1 says nothing about whether page 2+ picked up new changes since
     * (full sweep: newest-first order, so page 1 changing is actually the
     * LIKELY case when anything changes; delta: oldest-first, so brand-new
     * changes land on LATER pages precisely when page 1 stays identical). The
     * caller ([revalidate]) enforces this: it only ever passes an
     * [ifNoneMatch] captured from a page-1-sufficient response, via
     * [SyncMetaEntity.etagRequestKey] matching. A 304 arriving when
     * [ifNoneMatch] was `null` is a server anomaly — RFC 7232 defines 304 only
     * as an answer to a conditional request — and throws rather than being
     * silently read as either "unchanged" (could hide data loss) or "empty
     * success" (no body was ever decoded).
     */
    private suspend fun sweepPages(
        updatedSince: String?,
        ifNoneMatch: String?,
        tagged: IdentityRefConversationListApi? = null,
    ): SweepOutcome {
        val requested = presenceSink.receipt()
        val first = when (
            val result = tagged?.listConditionalResult(
                offset = 0,
                limit = PageFetchPlan.PAGE_SIZE,
                updatedSince = updatedSince,
                ifNoneMatch = ifNoneMatch,
            ) ?: conversationApi.listConditionalResult(
                offset = 0,
                limit = PageFetchPlan.PAGE_SIZE,
                updatedSince = updatedSince,
                ifNoneMatch = ifNoneMatch,
            )
        ) {
            is ConditionalResult.NotModified -> {
                if (ifNoneMatch == null) {
                    throw ConversationSyncException(
                        "Unexpected 304 for conversations without If-None-Match sent",
                    )
                }
                return SweepOutcome(notModified = true)
            }
            is ConditionalResult.Fresh -> result
            is ConditionalResult.Failure -> throw ConversationSyncException(result.error.message)
        }
        val firstPresence = heardPage(first.data, requested)
        // Unknown completeness — never infer "done" from a missing block.
        val pagination = first.pagination ?: return SweepOutcome(first.data, presence = listOf(firstPresence))
        if (!pagination.hasMore) {
            return SweepOutcome(first.data, isComplete = true, capturedEtag = first.etag, presence = listOf(firstPresence))
        }
        val rest = loadRemainingPages(first.data, pagination.total, updatedSince, tagged)
        return SweepOutcome(first.data + rest.rows, rest.isComplete, presence = listOf(firstPresence) + rest.presence)
    }

    private class RemainingPages(
        val rows: List<ApiConversation>,
        val isComplete: Boolean,
        val presence: List<ServedPresencePage> = emptyList(),
    )

    private suspend fun fetchPage(offset: Int, updatedSince: String?, tagged: IdentityRefConversationListApi?): Fetched {
        val requested = presenceSink.receipt()
        return when (
            val result = pagedApiCall {
                tagged?.list(offset = offset, limit = PageFetchPlan.PAGE_SIZE, updatedSince = updatedSince)
                    ?: conversationApi.list(offset = offset, limit = PageFetchPlan.PAGE_SIZE, updatedSince = updatedSince)
            }
        ) {
            is NetworkResult.Success -> Fetched(result.data, heardPage(result.data.data, requested))
            is NetworkResult.Failure -> throw ConversationSyncException(result.error.message, result.error.httpStatus)
        }
    }

    /**
     * Pages 2+ : en parallèle (4 au plus, réessai par page, pages perdues récupérées) quand le
     * serveur annonce son total ; sinon, ou si la voie parallèle échoue, la boucle séquentielle
     * d'origine, bornée à [PageFetchPlan.MAX_TAIL_ITERATIONS] itérations.
     */
    private suspend fun loadRemainingPages(
        firstPage: List<ApiConversation>,
        total: Int?,
        updatedSince: String?,
        tagged: IdentityRefConversationListApi?,
    ): RemainingPages {
        val planned = PageFetchPlan.remainingPageIndices(total, firstPage.size)
        if (planned.isNotEmpty()) {
            val parallel = try {
                loadInParallel(firstPage.size, planned, updatedSince, tagged)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                null
            }
            if (parallel != null) return parallel
        }
        return loadSequentially(firstPage, updatedSince, tagged = tagged)
    }

    private suspend fun loadInParallel(
        firstCount: Int,
        planned: List<Int>,
        updatedSince: String?,
        tagged: IdentityRefConversationListApi?,
    ): RemainingPages {
        val stride = PageFetchPlan.stride(firstCount)
        val fetch: suspend (Int) -> Fetched =
            { index -> fetchPage(PageFetchPlan.offsetOf(index, stride), updatedSince, tagged) }
        val pages = fetchPagesInParallel(planned, fetch = fetch).toMutableMap()
        for (lost in PageFetchPlan.droppedPages(planned, pages.keys)) {
            pages[lost] = fetchPageWithRetry { fetch(lost) }.getOrNull() ?: break
        }
        val fetched = planned.mapNotNull { pages[it] }
        val rows = fetched.flatMap { it.result.data }
        val presence = fetched.map { it.presence }
        if (pages.keys.size < planned.size) return RemainingPages(rows, isComplete = false, presence)
        val last = pages.getValue(planned.last()).result.pagination ?: return RemainingPages(rows, isComplete = false, presence)
        if (!last.hasMore) return RemainingPages(rows, isComplete = true, presence)
        val more = loadSequentially(emptyList(), updatedSince, startOffset = firstCount + rows.size, tagged = tagged)
        return RemainingPages(rows + more.rows, more.isComplete, presence + more.presence)
    }

    private suspend fun loadSequentially(
        firstPage: List<ApiConversation>,
        updatedSince: String?,
        startOffset: Int = firstPage.size,
        tagged: IdentityRefConversationListApi? = null,
    ): RemainingPages {
        val seen = firstPage.mapTo(HashSet()) { it.id }
        val rows = mutableListOf<ApiConversation>()
        val presence = mutableListOf<ServedPresencePage>()
        var tail = PageFetchPlan.Tail(offset = startOffset, hasMore = true)
        while (tail.canContinue) {
            val fetched = fetchPage(tail.offset, updatedSince, tagged)
            val page = fetched.result
            presence += fetched.presence
            val pagination = page.pagination ?: return RemainingPages(rows, isComplete = false, presence)
            val fresh = page.data.count { seen.add(it.id) }
            rows += page.data
            if (!pagination.hasMore) return RemainingPages(rows, isComplete = true, presence)
            tail = PageFetchPlan.advance(tail, returned = page.data.size, newItems = fresh, backendHasMore = true)
        }
        return RemainingPages(rows, isComplete = false, presence)
    }

    /**
     * #5187 — delta-sync. [me.meeshy.core.database.entity.SyncMetaEntity.
     * contentWatermarkMillis] is a proven baseline: the max `updatedAt` seen
     * across a past EXHAUSTIVE sweep. When one exists and is no older than
     * [CachePolicy.Conversations]' `keepForMillis` (24h — the same window iOS's
     * `fullReconcileInterval` and web's `FULL_RECONCILE_INTERVAL_MS` use for
     * their own periodic reconciliation), this asks the server only for
     * conversations updated since that point instead of re-fetching everyone —
     * `GET /conversations?updatedSince=…`. Otherwise (no watermark yet, or one
     * older than the retention window) it falls back to the exhaustive full
     * sweep this class already had.
     *
     * A delta sweep NEVER prunes — its `whereClause` only ever proves a
     * conversation still matches (`isActive`, participant still in it); a
     * conversation that left the view (closed, left, banned, deleted-for-me
     * elsewhere) simply never appears in ANY delta page, which is
     * indistinguishable from "unchanged". Only the full sweep — which sees
     * literally everything — is trusted to delete. A delta sweep that returns
     * nothing new (no changes since the watermark, AND no fresh `ETag` to
     * remember) makes ZERO Room writes at all, including to `sync_meta`.
     *
     * The watermark itself only advances when a sweep is PROVEN exhaustive —
     * [SweepOutcome.isComplete] — and is computed from the conversations'
     * OWN `updatedAt` field (the exact column the server's `gt` filter
     * compares against), never from [ConversationEntity.updatedAt]'s
     * fallback-adjusted value (`updatedAt ?? lastMessage.createdAt ??
     * createdAt`), which would desync the watermark from what the server
     * actually filters on. A full sweep that is NOT proven exhaustive does
     * not advance it either: full-sweep pages are ordered by `lastMessageAt`,
     * not `updatedAt`, so an unfinished full sweep's collected rows carry no
     * guarantee that every conversation below the max `updatedAt` seen was
     * also seen — advancing past them would make the next delta skip them
     * forever (`updatedAt gt watermark` is a STRICT bound).
     *
     * #5188 — a 304 ([SweepOutcome.notModified]) NEVER advances the content
     * watermark either, even though it IS treated as a successful revalidation
     * for freshness (`lastSyncedAt`): it proves "nothing new since I last
     * asked", not "I have now seen everything up to this instant" — the
     * distinction matters the moment the watermark's age crosses the 24h
     * full-sweep threshold, where "nothing new" must not be conflated with
     * "exhaustively confirmed current".
     */
    override suspend fun revalidate() = passes.join(sweepKey())

    /** #18927 — events were missed (a reconnection): a sweep that STARTS after this call, never the one already flying. */
    suspend fun catchUp() = passes.catchUp(sweepKey())

    /**
     * #18927 — the stream's entry. It judges a snapshot whose rows and sync instant come from two queries, so the write of
     * the sweep that just landed reaches it as new rows with the PREVIOUS instant — a transient Stale. Read again here with
     * the stream's own clock and window ([freshness]), the instant says the list is fresh, and no second sweep starts.
     */
    suspend fun revalidateFromStream(freshness: StreamFreshness) {
        if (freshness.isFresh(syncMetaDao.lastSyncedAt(RESOURCE_KEY))) return
        passes.join(sweepKey())
    }

    private suspend fun sweepKey() = SweepKey(fence?.currentTicket(), accountProvider.activeAccountId())

    /** The lane of a sweep (#18927): the account ticket its writes are fenced by, and the account whose lock it takes. */
    private data class SweepKey(val ticket: AccountTicket?, val account: String?)

    /** One sweep. The account lock is released only by the sweep that took it (#18927). */
    private suspend fun revalidateOnce(key: SweepKey) {
        val account = key.account
        val claimed = account != null && ownership.claim(account).claimed
        val flight = journal?.open()
        try {
            revalidateOwned(account, key.ticket, flight)
        } finally {
            flight?.let { journal?.close(it) }
            if (claimed && account != null) ownership.release(account)
        }
    }

    private suspend fun revalidateOwned(account: String?, ticket: AccountTicket?, flight: Long?) {
        val watermark = syncMetaDao.watermark(RESOURCE_KEY)
        val currentEtag = syncMetaDao.etag(RESOURCE_KEY)
        val currentEtagScope = syncMetaDao.etagRequestKey(RESOURCE_KEY)
        val now = clock.nowMillis()
        val reconcileDue = account != null && checkpoints.read(account).lastFullReconcile
            ?.let { ReconcilePlan.isDue(it, now) } == true
        val useDelta = watermark != null && !reconcileDue &&
            (now - watermark) <= CachePolicy.Conversations.keepForMillis
        val updatedSince = if (useDelta) Instant.ofEpochMilli(watermark!!).toString() else null
        val requestScope = updatedSince ?: FULL_SWEEP_ETAG_SCOPE
        val ifNoneMatch = currentEtag?.takeIf { currentEtagScope == requestScope }

        if (useDelta && revalidateViaSync(account, ticket, watermark!!, now, currentEtag, currentEtagScope, flight)) return

        val outcome = identifiedSweep(updatedSince, ifNoneMatch)

        // The account left during the sweep: its pages must not land in the next account's cache.
        if (!ownership.owns(account)) return

        if (outcome.notModified) {
            // Confirmed unchanged: zero body decoded, zero Room writes beyond
            // freshness — watermark, etag and its scope all carry over as-is.
            fence.commitOrWrite(ticket) {
                syncMetaDao.upsert(SyncMetaEntity(RESOURCE_KEY, now, watermark, currentEtag, currentEtagScope))
                recordCheckpoint(account, now, pruned = false, fullReconcile = false)
            }
            return
        }

        if (useDelta && outcome.conversations.isEmpty() && outcome.capturedEtag == null) return

        fence.commitOrWrite(ticket) {
            presenceSink.seedSweep(outcome.presence)
            persist(
                conversations = outcome.conversations,
                prune = !useDelta && outcome.isComplete,
                currentWatermark = watermark,
                advanceWatermark = outcome.isComplete,
                etag = outcome.capturedEtag ?: currentEtag,
                etagScope = if (outcome.capturedEtag != null) requestScope else currentEtagScope,
                flight = flight,
            )
            val prunedNow = !useDelta && outcome.isComplete
            recordCheckpoint(account, now, pruned = prunedNow, fullReconcile = prunedNow)
        }
    }

    /**
     * #14512 — the delta by `GET /sync` (iOS `deltaViaSync`), tried first on a warm cache. Returns `true` when it settled the
     * revalidation; `false` falls back to `GET /conversations?updatedSince=` with the watermark UNTOUCHED, so no resume point
     * is lost: `/sync` unavailable (404/501, contract error, network), a gap the server cannot replay, a truncated window, or a
     * row the thin `/sync` line cannot explain (unknown conversation, activity newer than the cached preview — only the rich
     * route serves the preview and the unread count). What `/sync` did serve is merged FIELD BY FIELD before falling back.
     *
     * #26660 — a gateway that serves the RICH row there (the one of `GET /conversations`) leaves nothing to explain: its rows
     * are written as a list page's are, preview, unread count and presence included, and the second request never leaves.
     */
    private suspend fun revalidateViaSync(
        account: String?,
        ticket: AccountTicket?,
        watermark: Long,
        now: Long,
        currentEtag: String?,
        currentEtagScope: String?,
        flight: Long?,
    ): Boolean {
        if (conversationDao.allIds().isEmpty()) return false
        val since = Instant.ofEpochMilli(watermark).toString()
        val scope = SYNC_ETAG_SCOPE_PREFIX + since
        val expected = account?.let { joinedWindows.expect(watermark) }
        val outcome = syncDelta.conversationsDelta(
            SyncDeltaRequest(
                since = since,
                validator = currentEtag?.takeIf { currentEtagScope == scope },
                mark = presenceSink::receipt,
                windows = expected?.windowSize,
            ),
        )
        if (!ownership.owns(account)) return true
        if (outcome !is SyncDeltaOutcome.Unavailable) expected?.caughtUp()
        return when (outcome) {
            is SyncDeltaOutcome.Unavailable -> false
            is SyncDeltaOutcome.NotModified -> {
                fence.commitOrWrite(ticket) {
                    syncMetaDao.upsert(SyncMetaEntity(RESOURCE_KEY, now, watermark, currentEtag, currentEtagScope))
                    recordCheckpoint(account, now, pruned = false, fullReconcile = false)
                }
                true
            }
            is SyncDeltaOutcome.Delta -> coroutineScope {
                if (expected != null && outcome.windows.isNotEmpty()) launch { expected.adopt(outcome.windows, outcome.windowLanguages) }
                landSyncDelta(outcome, account, ticket, watermark, now, scope, flight)
            }
        }
    }

    /** The list part of a `/sync` delta. Returns `false` when the rich route must still answer. */
    private suspend fun landSyncDelta(
        outcome: SyncDeltaOutcome.Delta,
        account: String?,
        ticket: AccountTicket?,
        watermark: Long,
        now: Long,
        scope: String,
        flight: Long?,
    ): Boolean {
        if (outcome.hasGap) return false
        val rich = outcome.listed.flatMap { it.rows }
        val listed = if (rich.isEmpty()) rich else identities.hydrate(rich) ?: return false
        if (!ownership.owns(account)) return true
        val merge = fence.commitOrWrite(ticket) {
            presenceSink.seedSweep(outcome.listed.map { it.rows.servedPresence().copy(receipt = it.receipt, requested = it.requested) })
            applySyncDelta(outcome, listed, flight)
        } ?: return true
        val settled = outcome.complete && !merge.needsRichRefresh
        if (!settled) return false
        val checkpoint = outcome.checkpoint?.let(::isoToEpochMillisOrNull)
        fence.commitOrWrite(ticket) {
            syncMetaDao.upsert(
                SyncMetaEntity(
                    RESOURCE_KEY, now, maxOf(watermark, checkpoint ?: watermark),
                    outcome.validator, scope.takeIf { outcome.validator != null },
                ),
            )
            recordCheckpoint(account, now, pruned = false, fullReconcile = false)
        }
        return true
    }

    private suspend fun applySyncDelta(
        outcome: SyncDeltaOutcome.Delta,
        listed: List<ApiConversation>,
        flight: Long?,
    ): ConversationDeltaRules.Merge =
        database.withTransaction {
            seedEndToEndFromCache()
            val live = liveWrites(flight)
            val queued = pendingGestures.load()
            val known = outcome.rows.mapNotNull { row ->
                conversationDao.find(row.id)
                    ?.let { runCatching { MeeshyApi.json.decodeFromString<ApiConversation>(it.payload) }.getOrNull() }
            }.associateBy { it.id }
            val applied = DeltaApplyRules.apply(known, outcome.rows, outcome.deletedIds, listed)
            val merge = applied.merge
            val carried = merge.upserts.map { keepingEndToEnd(it).replayingPending(queued) } +
                applied.listed.map { landing(it, live, queued) }
            confirmServedClear(carried)
            val now = clock.nowMillis()
            conversationDao.upsertAll(carried.map { rankedLive(entityOf(it, now), live) })
            carried.forEach(searchIndex::indexConversation)
            merge.removedIds.chunked(DELETE_CHUNK_SIZE).forEach { conversationDao.deleteByIds(it) }
            // Une page servie est une annonce : elle ne retire aucune ligne d'un fil scellé (#24493).
            applied.invalidatedMessageIds
                .filter { SealedCacheRetention.dropsThread(ConversationVaultErasure.Origin.SERVER_ANNOUNCEMENT, endToEnd.isSealed(it)) }
                .forEach { database.clearThreadCache(it) }
            merge
        }

    private suspend fun recordCheckpoint(account: String?, now: Long, pruned: Boolean, fullReconcile: Boolean) {
        if (account == null || !ownership.owns(account)) return
        checkpoints.write(account, checkpoints.read(account).advanced(now, pruned, fullReconcile))
    }

    /**
     * Deletes stale rows by computing the delete-set in Kotlin — `localIds -
     * keptIds` — rather than a single `DELETE ... WHERE id NOT IN (:keptIds)`.
     *
     * SQLite caps bound variables per statement at `SQLITE_MAX_VARIABLE_NUMBER`
     * — 999 on Android API 26-29 (raised on later releases, but `minSdk = 26`
     * makes 999 the floor this app must hold under). [PageFetchPlan.MAX_PAGES] ×
     * [PageFetchPlan.PAGE_SIZE] deliberately allows sweeping up to 10 000
     * conversations — i.e. the very `keptIds` list a `NOT IN` clause would bind
     * one variable per id for — so the fix this method exists to prevent
     * ("too many SQL variables" thrown mid-transaction, ON DEVICE, for exactly
     * the large accounts #5186 protects) is not a corner case, it is the
     * common case this class was built to survive. A `NOT IN` cannot be
     * chunked directly either: deleting "not in chunk 1" would also delete
     * every row that only appears in chunk 2.
     *
     * Deletion itself still goes through [ConversationDao.deleteByIds], which
     * DOES bind one variable per id — so the ids to delete are chunked to
     * [DELETE_CHUNK_SIZE] (900, comfortably under the 999 floor) before each
     * call. Robolectric/JVM SQLite does not enforce
     * `SQLITE_MAX_VARIABLE_NUMBER`, so no unit test can reproduce the device
     * crash directly; what the tests below prove is the delete-set's
     * CORRECTNESS (kept rows survive, stale rows vanish) at a scale well past
     * the 999 threshold — the chunking is what keeps that correct behaviour
     * from crashing when SQLite actually enforces the limit.
     */
    private suspend fun pruneMissing(keptIds: List<String>) {
        val kept = keptIds.toHashSet().apply { addAll(protectedIds()) }
        val toDelete = conversationDao.allIds().filterNot { it in kept }
        toDelete.chunked(DELETE_CHUNK_SIZE).forEach { chunk ->
            conversationDao.deleteByIds(chunk)
        }
    }

    private suspend fun persist(
        conversations: List<ApiConversation>,
        prune: Boolean,
        currentWatermark: Long?,
        advanceWatermark: Boolean,
        etag: String?,
        etagScope: String?,
        flight: Long? = null,
    ) {
        val now = clock.nowMillis()
        // The watermark's own value — NEVER the fallback-adjusted one in [entityOf] — see the
        // doc-comment on [revalidate] for why the two must not merge.
        val receivedMax = if (advanceWatermark) {
            conversations.mapNotNull { isoToEpochMillisOrNull(it.updatedAt) }.maxOrNull()
        } else {
            null
        }
        val watermarkToStore = receivedMax ?: currentWatermark
        database.withTransaction {
            seedEndToEndFromCache()
            val live = liveWrites(flight)
            val queued = pendingGestures.load()
            val carried = conversations.map { landing(it, live, queued) }
            confirmServedClear(carried)
            val rows = carried.map { rankedLive(entityOf(it, now), live) }
            conversationDao.upsertAll(rows)
            carried.forEach(searchIndex::indexConversation)
            if (prune) pruneMissing(rows.map { it.id } + live.moved.keys)
            syncMetaDao.upsert(SyncMetaEntity(RESOURCE_KEY, now, watermarkToStore, etag, etagScope))
        }
    }

    /** A served list row as it is written: what moved live during the flight, the known peers, the e2ee regime, the queued gestures. */
    private suspend fun landing(served: ApiConversation, live: LiveWrites, queued: PendingGestures): ApiConversation =
        keepingEndToEnd(carryingKnownPeers(keepingLive(served, live))).replayingPending(queued)

    /**
     * #18926 — compare-and-swap, facet by facet: the served row replaces the cached one, except each facet the realtime
     * wrote during the sweep's flight ([moved]), which stays as the local row holds it — a `message:new` that advanced the
     * preview and the rank while a page read before it was in flight. A facet nothing wrote takes the served value: a
     * preview that went back (the last message deleted while away) goes back. A row written live during the flight is never
     * pruned by a page that predates it.
     */
    private fun keepingLive(served: ApiConversation, live: LiveWrites): ApiConversation {
        val facets = live.moved[served.id] ?: return served
        val local = live.locals[served.id]
            ?.let { runCatching { MeeshyApi.json.decodeFromString<ApiConversation>(it.payload) }.getOrNull() }
            ?: return served
        return ConversationLiveFacets.keepLive(served, local, facets)
    }

    /**
     * The rank a live preview or activity raised during the flight stays (#18926): the served row — a page, or a `/sync`
     * line whose `updatedAt` ranks the row — carries the instant it was built at, and the row would drop below where the
     * realtime put it. Like the live patcher's own writes, a rank never goes down here.
     */
    private fun rankedLive(row: ConversationEntity, live: LiveWrites): ConversationEntity {
        val facets = live.moved[row.id] ?: return row
        if (ConversationLiveFacet.PREVIEW !in facets && ConversationLiveFacet.ACTIVITY !in facets) return row
        val local = live.locals[row.id] ?: return row
        return if (local.updatedAt > row.updatedAt) row.copy(updatedAt = local.updatedAt) else row
    }

    /** #18926 — what the realtime wrote during the sweep's [flight], and the rows it left; read inside the sweep's transaction. */
    private suspend fun liveWrites(flight: Long?): LiveWrites {
        val moved = flight?.let { journal?.moved(it) }.orEmpty()
        return LiveWrites(moved, moved.keys.mapNotNull { conversationDao.find(it) }.associateBy { it.id })
    }

    private class LiveWrites(
        val moved: Map<String, Set<ConversationLiveFacet>>,
        val locals: Map<String, ConversationEntity>,
    )

    /**
     * Stores one conversation the app has just been handed outside a list sweep (a direct found
     * or created for a story/mood reply or a profile's Message button), so the chat screen — which
     * reads the Room row — has it before the next sweep serves it. Same carry rule as a sweep.
     */
    suspend fun remember(conversation: ApiConversation) = rememberAs(conversation, servedByGateway = false)

    /**
     * #13628 — [remember] for a conversation the gateway has JUST served (a `NetworkResult.Success` body): only such a row
     * confirms a null mode as clear. A conversation rebuilt from the cache or composed locally goes through [remember] and
     * confirms nothing — its null mode stays unknown, and the outbox re-reads it before any plaintext.
     */
    suspend fun rememberServed(conversation: ApiConversation) = rememberAs(conversation, servedByGateway = true)

    private suspend fun rememberAs(conversation: ApiConversation, servedByGateway: Boolean) {
        val ticket = fence?.currentTicket()
        val now = clock.nowMillis()
        fence.commitOrWrite(ticket) { rememberNow(conversation, now, servedByGateway) }
    }

    private suspend fun rememberNow(conversation: ApiConversation, now: Long, servedByGateway: Boolean) {
        database.withTransaction {
            seedEndToEndFromCache()
            val carried = keepingEndToEnd(carryingKnownPeers(conversation))
                .replayingPending(pendingGestures.load())
            if (servedByGateway) confirmServedClear(listOf(carried))
            conversationDao.upsertAll(listOf(entityOf(carried, now)))
            searchIndex.indexConversation(carried)
        }
    }

    /**
     * #26658 — the mode the gateway has just served ALONE (`?fields=encryptionMode`): the ledger learns it as from a whole
     * conversation, and the cached row takes it, keeping everything else it holds. A conversation that is not cached does not
     * enter the list, and is not confirmed clear either: only a row that carries its mode may let plaintext through.
     */
    suspend fun rememberServedMode(conversationId: String, encryptionMode: String?) {
        val ticket = fence?.currentTicket()
        fence.commitOrWrite(ticket) {
            database.withTransaction {
                seedEndToEndFromCache()
                if (EndToEndRegime.isEndToEnd(encryptionMode)) endToEnd.learn(conversationId)
                val row = conversationDao.find(conversationId) ?: return@withTransaction
                val cached = runCatching { MeeshyApi.json.decodeFromString<ApiConversation>(row.payload) }.getOrNull()
                    ?: return@withTransaction
                val carried = keepingEndToEnd(cached.copy(encryptionMode = encryptionMode))
                confirmServedClear(listOf(carried))
                if (carried != cached) conversationDao.upsertAll(listOf(row.copy(payload = MeeshyApi.json.encodeToString(carried))))
            }
        }
    }

    /**
     * A served direct row that names fewer than two people has not elected an interlocutor
     * (`GET /sync`-shaped rows carry no roster, #11615): it takes the roster the cache knows
     * instead of overwriting it, so the row never falls back to the generic name on a sync that
     * simply did not serve its participants. Must run inside the write transaction.
     */
    private suspend fun carryingKnownPeers(served: ApiConversation): ApiConversation {
        if (!served.isDirect || served.namesTwoPeople) return served
        val known = conversationDao.find(served.id)
            ?.let { runCatching { MeeshyApi.json.decodeFromString<ApiConversation>(it.payload) }.getOrNull() }
        return served.keepingParticipantsOf(known)
    }

    /**
     * #12956 — a conversation served e2ee is learned; one this account has seen e2ee keeps its
     * e2ee mode whatever the gateway serves next (#12949): a downgrade is ignored, never applied.
     */
    private fun keepingEndToEnd(served: ApiConversation): ApiConversation {
        if (EndToEndRegime.isEndToEnd(served.encryptionMode)) endToEnd.learn(served.id)
        return EndToEndRegimeMemory.kept(served, seenEndToEnd = endToEnd.isSealed(served.id))
    }

    /** #13628 — what the gateway just served without end-to-end has a KNOWN mode, even when it serves none (a clear conversation). */
    private fun confirmServedClear(served: List<ApiConversation>) =
        endToEnd.confirmClear(served.filterNot { EndToEndRegime.isEndToEnd(it.encryptionMode) }.map { it.id })

    /** Rows cached e2ee before the ledger existed are learned once per account. Must run inside the write transaction. */
    private suspend fun seedEndToEndFromCache() {
        val account = accountProvider.activeAccountId() ?: return
        if (seededAccount == account) return
        conversationDao.payloadsContaining(E2EE_PAYLOAD_NEEDLE)
            .filter { row ->
                runCatching { MeeshyApi.json.decodeFromString<ApiConversation>(row.payload) }.getOrNull()
                    ?.let { EndToEndRegime.isEndToEnd(it.encryptionMode) } == true
            }
            .forEach { endToEnd.learn(it.id) }
        seededAccount = account
    }

    private fun entityOf(conversation: ApiConversation, cachedAtMillis: Long) = ConversationEntity(
        id = conversation.id,
        payload = MeeshyApi.json.encodeToString(conversation.withoutServedPresence()),
        updatedAt = isoToEpochMillis(
            conversation.updatedAt
                ?: conversation.lastMessage?.createdAt
                ?: conversation.createdAt,
        ),
        cachedAt = cachedAtMillis,
        unreadCount = conversation.unreadCount,
    )

    internal companion object {
        const val RESOURCE_KEY: String = "conversations"

        /** How a cached e2ee row reads in its serialized payload (`MeeshyApi.json`, compact). */
        private const val E2EE_PAYLOAD_NEEDLE = "\"encryptionMode\":\"e2ee\""

        /**
         * Bound-variable budget per [ConversationDao.deleteByIds] call — under
         * the 999-per-statement floor `minSdk = 26` (API 26-29) enforces.
         */
        private const val DELETE_CHUNK_SIZE = 900

        /**
         * [SyncMetaEntity.etagRequestKey] sentinel for a FULL sweep
         * (`updatedSince` absent) — #5188. Never equal to a real `updatedSince`
         * value, which is always a well-formed ISO-8601 instant.
         */
        private const val FULL_SWEEP_ETAG_SCOPE = "full-sweep"

        /** [SyncMetaEntity.etagRequestKey] prefix of a `GET /sync` validator (#14512): it hashes THAT window's body only. */
        private const val SYNC_ETAG_SCOPE_PREFIX = "sync:"
    }
}
