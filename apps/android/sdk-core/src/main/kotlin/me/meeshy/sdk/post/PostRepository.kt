package me.meeshy.sdk.post

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.transformLatest
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.cache.CachePolicy
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.cache.SystemCacheClock
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.FeedGeneration
import me.meeshy.sdk.model.FeedMergeLaws
import me.meeshy.sdk.model.PostReactionSummaryLaw
import me.meeshy.sdk.model.PostReactionSyncLaw
import me.meeshy.sdk.model.SocketPostReactionSyncData
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.ApiPostTranslationEntry
import me.meeshy.sdk.model.DiscoverabilityPrecision
import me.meeshy.sdk.model.PostEditDraft
import me.meeshy.sdk.model.PostMentionInput
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.PostViewersResponse
import me.meeshy.sdk.model.SharedPlace
import me.meeshy.sdk.model.StoryEffects
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.CreateCommentRequest
import me.meeshy.sdk.net.api.CreatePostRequest
import me.meeshy.sdk.net.api.CreateStoryRequest
import me.meeshy.sdk.net.api.MobileTranscriptionPayload
import me.meeshy.sdk.net.api.PostApi
import me.meeshy.sdk.net.api.PostLikeRequest
import me.meeshy.sdk.model.EmojiCatalog
import me.meeshy.sdk.net.api.PostTranslationRequest
import me.meeshy.sdk.net.api.PostViewRequest
import me.meeshy.sdk.net.api.QuotedPostMediaAnchor
import me.meeshy.sdk.net.api.RepostPostRequest
import me.meeshy.sdk.net.api.TranslationApi
import me.meeshy.sdk.net.api.UpdatePostRequest
import me.meeshy.sdk.net.api.toUpdateRequest
import me.meeshy.sdk.model.PostTranslationMerge
import me.meeshy.sdk.model.MediaCaptionTranslationMerge
import me.meeshy.sdk.model.MessageSticker
import me.meeshy.sdk.model.ApiMediaCaptionTranslationEntry
import me.meeshy.sdk.model.PostUpdateMerge
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.net.apiCallUnit
import me.meeshy.sdk.net.api.CommentTranslationRequest
import me.meeshy.sdk.net.api.PublishAttachmentRequest
import me.meeshy.sdk.net.api.UpdateCommentRequest
import me.meeshy.sdk.model.NearbyDensityCell
import me.meeshy.sdk.model.relation.MapPublication
import me.meeshy.sdk.model.NearbyDensityCellSize
import me.meeshy.sdk.model.PublicationTarget
import me.meeshy.sdk.net.rawApiCall
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.outbox.CommentPayload
import me.meeshy.sdk.outbox.OutboxKind
import me.meeshy.sdk.outbox.OutboxLanes
import me.meeshy.sdk.outbox.OutboxMutation
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.session.AccountClosedException
import me.meeshy.sdk.session.AccountFence
import me.meeshy.sdk.session.AccountTicket
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.session.commitOrWrite
import javax.inject.Inject
import javax.inject.Singleton

/** Posts, comments, reposts and feed variants — port of PostService (PostService.swift). */
@Singleton
class PostRepository @Inject constructor(
    private val postApi: PostApi,
    private val translationApi: TranslationApi,
    private val outboxRepository: OutboxRepository,
    private val clock: CacheClock = SystemCacheClock,
    private val fence: AccountFence? = null,
    private val feedDisk: FeedDiskCache = FeedDiskCache.NONE,
) : PerAccountCache {
    private val _feedCache = MutableStateFlow<List<ApiPost>?>(null)
    private val _feedSyncedAt = MutableStateFlow<Long?>(null)

    private val diskRestore = FeedDiskRestore(feedDisk)

    /** Une page demandee avant un tirer-pour-rafraichir est ignoree a son retour : elle suivait une liste qui n'existe plus. */
    private val generation = FeedGeneration()
    private val detailMemo = PostDetailMemo()

    // Cursor pagination state (port of FeedViewModel.nextCursor / hasMore).
    @Volatile
    private var feedCursor: String? = null

    /**
     * Ce que chaque geste optimiste a ÉCRIT sur la ligne (état + compteur après la bascule), UNE trace par ligne de la
     * file d'envoi (#13594, [GestureTraces]) — #13588 n'en gardait qu'une par post. Une ligne
     * relue du serveur (rafraîchissement du fil) porte l'état du lecteur et efface la trace : rien à défaire. Un écho
     * `post:updated` n'est pas personnalisé : il réécrit le compteur, jamais l'état du lecteur — le retour arrière rend
     * alors l'état d'avant le geste et garde le compteur servi.
     */
    private val likeFlips = GestureTraces()
    private val bookmarkFlips = GestureTraces()
    private val _feedHasMore = MutableStateFlow(true)

    private val _gestureRefusals = MutableSharedFlow<GestureRefusal>(extraBufferCapacity = 16)

    /**
     * Un geste optimiste (j'aime, favori) que la file a définitivement perdu ET dont l'effet vient d'être défait : le fil
     * le dit (« Impossible d'aimer la publication ») au lieu de laisser le cœur s'éteindre sans explication (iOS `FeedbackToastManager`).
     */
    val gestureRefusals: SharedFlow<GestureRefusal> = _gestureRefusals.asSharedFlow()

    /** Whether older feed pages remain to be fetched (drives the infinite-scroll trigger). */
    val feedHasMore: StateFlow<Boolean> = _feedHasMore.asStateFlow()

    /** Lecture synchrone du fil en memoire : l'amorce a froid de Reels (cache-first) ; `null` si le fil n'a jamais ete synchronise. */
    val feedCacheSnapshot: List<ApiPost>?
        get() = _feedCache.value

    /**
     * Cache-first feed stream (ARCHITECTURE.md §4). An in-memory L1 cache serves
     * stale data immediately; background revalidation is triggered on staleness.
     */
    fun feedStream(
        policy: CachePolicy = CachePolicy.Feed,
        onSyncError: (Throwable) -> Unit = {},
    ): Flow<CacheResult<List<ApiPost>>> = flow {
        restoreFromDisk()
        emitAll(cacheFirstFeed(policy, onSyncError))
    }

    private fun cacheFirstFeed(policy: CachePolicy, onSyncError: (Throwable) -> Unit): Flow<CacheResult<List<ApiPost>>> =
        combine(_feedCache, _feedSyncedAt) { data, syncedAt -> data to syncedAt }
            .distinctUntilChanged()
            .transformLatest { (data, syncedAt) ->
                if (data == null) {
                    emit(CacheResult.Empty)
                    revalidateFeed(onError = onSyncError)
                    return@transformLatest
                }
                val age = syncedAt?.let { clock.nowMillis() - it } ?: Long.MAX_VALUE
                when {
                    age <= policy.freshForMillis -> emit(CacheResult.Fresh(data, age))
                    age <= policy.keepForMillis -> {
                        emit(CacheResult.Stale(data, age))
                        revalidateFeed(onError = onSyncError)
                    }
                    else -> {
                        emit(CacheResult.Syncing(data))
                        revalidateFeed(onError = onSyncError)
                    }
                }
            }

    /** Le fil gardé sur le disque et son âge, lus AVANT que le flux ne s'abonne : sa première valeur les porte déjà (#14263). */
    private suspend fun restoreFromDisk() {
        if (_feedCache.value != null) return
        val ticket = fence?.currentTicket()
        diskRestore.once { kept ->
            fence.commitOrWrite(ticket) {
                if (_feedCache.value == null) {
                    _feedCache.value = kept.value
                    _feedSyncedAt.value = kept.fetchedAt
                }
            }
        }
    }

    suspend fun refresh() = revalidateFeed()

    /**
     * A user-driven refresh (pull to refresh, « Réessayer ») that reports its outcome:
     * the failure, or `null` on success. [refresh] swallows it, which left the caller's
     * spinner turning forever when the feed could not load.
     */
    suspend fun refreshReporting(): Throwable? {
        var failure: Throwable? = null
        generation.advance()
        revalidateFeed(preserveLoadedPages = false) { failure = it }
        return failure
    }

    /**
     * Optimistic, durable like toggle (ARCHITECTURE.md §4-5). The viewer's own like
     * state (`isLikedByMe`) flips instantly with the count; the mutation is then
     * handed to the outbox rather than sent directly, so it survives an offline tap
     * — [OutboxFlushWorker] replays it FIFO on the shared [OutboxLanes.SOCIAL] lane
     * on the next reconnect, coalescing a like/unlike burst on the same post down to
     * one delivery ([OutboxCoalescer]'s terminal-toggle rule). The cache is rolled
     * back only on a **definitive** failure — [rollbackLike], called by the worker
     * once the row is `EXHAUSTED` — never merely because the device is offline right
     * now. Returns `false` only when the post is not in the cache to begin with.
     */
    suspend fun toggleLike(postId: String): Boolean {
        val ticket = fence?.currentTicket()
        val before = rewriteRow(ticket, postId) {
            val wasLiked = it.isLikedByMe == true
            it.copy(isLikedByMe = !wasLiked, likeCount = adjustedCount(it.likeCount, wasLiked))
        }.orClosed() ?: return false
        val wasLiked = before.isLikedByMe == true
        enqueueTraced(
            likeFlips,
            postId,
            OutboxMutation(
                kind = if (wasLiked) OutboxKind.UNLIKE_POST else OutboxKind.LIKE_POST,
                lane = OutboxLanes.SOCIAL,
                targetId = postId,
                payload = "",
            ),
            revertTo = wasLiked,
            state = !wasLiked,
            count = adjustedCount(before.likeCount, wasLiked),
        )
        return true
    }

    /** The feed held in memory belongs to the signed-in account: a second account starts cold. */
    override suspend fun clear() {
        generation.advance()
        diskRestore.reset()
        _feedCache.value = null
        _feedSyncedAt.value = null
        detailMemo.clear()
        feedCursor = null
        _feedHasMore.value = true
        likeFlips.clear()
        bookmarkFlips.clear()
    }

    /** The post as the feed cache holds it, or `null` when it is not there. */
    fun cachedPost(postId: String): ApiPost? = _feedCache.value?.firstOrNull { it.id == postId }

    /**
     * Ce que l'appareil connaît déjà de ce post, sans réseau (#14467) : la carte du fil, sinon le dernier post qu'un détail
     * a lu, sinon le fil gardé sur le disque. Ne suspend pas quand la mémoire le tient : le détail se peint dès sa première
     * image.
     */
    suspend fun knownPost(postId: String): ApiPost? {
        cachedPost(postId)?.let { return it }
        detailMemo.get(postId)?.let { return it }
        restoreFromDisk()
        return cachedPost(postId)
    }

    /**
     * The explicit-state twin of [toggleLike], for a surface that owns the post itself (the
     * post detail opened from a link, a notification or a profile — the post may be absent
     * from the feed cache, where [toggleLike] would refuse). Enqueues the same durable
     * outbox mutation, and mirrors the feed cache when the post sits there and differs.
     */
    suspend fun setLiked(postId: String, liked: Boolean) {
        val flipped = rewriteRow(fence?.currentTicket(), postId) { likeRow(it, liked) }?.before
        val mutation = OutboxMutation(
            kind = if (liked) OutboxKind.LIKE_POST else OutboxKind.UNLIKE_POST,
            lane = OutboxLanes.SOCIAL,
            targetId = postId,
            payload = "",
        )
        if (flipped == null) enqueueAdopting(likeFlips, postId, mutation, liked)
        else enqueueTraced(likeFlips, postId, mutation, !liked, liked, adjustedCount(flipped.likeCount, wasSet = !liked))
    }

    /** The bookmark analogue of [setLiked]. */
    suspend fun setBookmarked(postId: String, bookmarked: Boolean) {
        val flipped = rewriteRow(fence?.currentTicket(), postId) { bookmarkRow(it, bookmarked) }?.before
        val mutation = OutboxMutation(
            kind = if (bookmarked) OutboxKind.BOOKMARK_POST else OutboxKind.UNBOOKMARK_POST,
            lane = OutboxLanes.SOCIAL,
            targetId = postId,
            payload = "",
        )
        if (flipped == null) enqueueAdopting(bookmarkFlips, postId, mutation, bookmarked)
        else enqueueTraced(bookmarkFlips, postId, mutation, !bookmarked, bookmarked, adjustedCount(flipped.bookmarkCount, wasSet = !bookmarked))
    }

    /**
     * Reverts an optimistic like flip after its outbox row was permanently
     * exhausted ([OutboxFlushWorker]'s `onExhausted`) — the post analogue of
     * `BlockCache.setBlocked`'s hard-exhausted rollback. [liked] is the value to
     * revert TO (the state before the mutation was enqueued); the count is
     * recomputed as the exact inverse of the delta [toggleLike]'s [applyLike]
     * applied, via the same [adjustedCount] law. A no-op once the post has left
     * the feed cache, once a refresh replaced the row with the server's own, or once
     * the row no longer carries the optimistic state this rollback was meant to undo.
     * When an unpersonalized echo (`post:updated`) rewrote the count in between, the
     * state is reverted and the served count is kept: applying the delta to it would
     * double-count (#13588).
     */
    suspend fun rollbackLike(postId: String, liked: Boolean, cmid: String? = null, reason: String? = null) {
        val refusal = likeFlips.take(postId, cmid, liked)?.takeUnless { it.overridden } ?: return
        val flip = refusal.trace
        rewriteRow(fence?.currentTicket(), postId) {
            when {
                (it.isLikedByMe == true) != flip.state -> null
                (it.likeCount ?: 0) == flip.count -> likeRow(it, flip.revertTo)
                else -> it.copy(isLikedByMe = flip.revertTo)
            }
        }
        _gestureRefusals.tryEmit(GestureRefusal(postId, PostGesture.LIKE, reason))
    }

    /** La ligne [cmid] est livrée : la trace de son geste n'a plus de retour arrière à porter. */
    fun settleGesture(cmid: String) {
        likeFlips.discard(cmid)
        bookmarkFlips.discard(cmid)
    }

    /**
     * Pose la trace du geste sous le `cmid` de SA ligne, puis la met en file. Une mutation que la file annule par son
     * contraire ne crée aucune ligne : sa trace sort avec elle, et celles des lignes que la file vient de retirer (annulées
     * ou remplacées) aussi — une trace orpheline ferait croire à un geste plus récent qui ne partira jamais.
     */
    private suspend fun enqueueTraced(
        traces: GestureTraces,
        postId: String,
        mutation: OutboxMutation,
        revertTo: Boolean,
        state: Boolean,
        count: Int,
    ) {
        traces.record(mutation.cmid, postId, revertTo, state, count)
        if (outboxRepository.enqueue(mutation) == null) traces.discard(mutation.cmid)
        traces.cmidsOf(postId).filter { it != mutation.cmid && outboxRepository.stateOf(it) == null }.forEach(traces::discard)
    }

    /** Une mutation sans bascule de la ligne : elle hérite de la trace de la ligne que la file vient de remplacer. */
    private suspend fun enqueueAdopting(traces: GestureTraces, postId: String, mutation: OutboxMutation, state: Boolean) {
        val cmid = outboxRepository.enqueue(mutation)
        traces.adopt(cmid, state, traces.cmidsOf(postId).filter { it != cmid && outboxRepository.stateOf(it) == null })
    }

    private fun likeRow(row: ApiPost, liked: Boolean): ApiPost? =
        if ((row.isLikedByMe == true) == liked) null
        else row.copy(isLikedByMe = liked, likeCount = adjustedCount(row.likeCount, wasSet = !liked))

    private fun bookmarkRow(row: ApiPost, bookmarked: Boolean): ApiPost? =
        if ((row.isBookmarkedByMe == true) == bookmarked) null
        else row.copy(isBookmarkedByMe = bookmarked, bookmarkCount = adjustedCount(row.bookmarkCount, wasSet = !bookmarked))

    /** Ce qu'une réécriture de ligne a trouvé : la ligne AVANT réécriture, `null` si absente ou [transform] sans effet. */
    private class RowRewrite(val before: ApiPost?)

    /**
     * Un geste d'un compte fermé depuis est REFUSÉ par une exception, comme [OutboxRepository.enqueue] le fait : un
     * `false` se confondrait avec « post absent du fil », que l'hôte (Reels) rabat sur un appel réseau non clôturé.
     */
    private fun RowRewrite?.orClosed(): ApiPost? = (this ?: throw AccountClosedException()).before

    /**
     * Réécrit la ligne [postId] du fil, lue et remplacée dans UN SEUL `update {}` (aucune mise à jour concurrente perdue,
     * quel que soit le fil d'exécution), sous le compte de [ticket] (celui du geste). `null` : compte fermé, rien n'a été
     * écrit ; sinon la ligne AVANT réécriture, `null` dedans si la ligne est absente ou [transform] sans effet.
     */
    private suspend fun rewriteRow(ticket: AccountTicket?, postId: String, transform: (ApiPost) -> ApiPost?): RowRewrite? =
        fence.commitOrWrite(ticket) {
            var before: ApiPost? = null
            _feedCache.update { rows ->
                before = null
                val index = rows?.indexOfFirst { it.id == postId } ?: -1
                val row = rows?.getOrNull(index)
                val next = row?.let(transform)
                if (rows == null || row == null || next == null) rows
                else rows.toMutableList().also { it[index] = next }.also { before = row }
            }
            RowRewrite(before)
        }

    private fun adjustedCount(current: Int?, wasSet: Boolean): Int =
        ((current ?: 0) + if (wasSet) -1 else 1).coerceAtLeast(0)

    /**
     * Optimistic, durable bookmark toggle (ARCHITECTURE.md §4-5), the bookmark
     * analogue of [toggleLike]: the viewer's own `isBookmarkedByMe` flips instantly
     * with the count, and the mutation is handed to the outbox for durable FIFO
     * replay on [OutboxLanes.SOCIAL] rather than sent directly — offline taps
     * survive, and a toggle burst on the same post coalesces to one delivery. The
     * gateway later broadcasts `post:bookmarked` (a personal event) with the
     * authoritative absolute count, which the feed reconciles. The cache is rolled
     * back only on a definitive failure, via [rollbackBookmark]. Returns `false`
     * only when the post is not in the cache to begin with.
     */
    suspend fun toggleBookmark(postId: String): Boolean {
        val ticket = fence?.currentTicket()
        val before = rewriteRow(ticket, postId) {
            val wasBookmarked = it.isBookmarkedByMe == true
            it.copy(isBookmarkedByMe = !wasBookmarked, bookmarkCount = adjustedCount(it.bookmarkCount, wasBookmarked))
        }.orClosed() ?: return false
        val wasBookmarked = before.isBookmarkedByMe == true
        enqueueTraced(
            bookmarkFlips,
            postId,
            OutboxMutation(
                kind = if (wasBookmarked) OutboxKind.UNBOOKMARK_POST else OutboxKind.BOOKMARK_POST,
                lane = OutboxLanes.SOCIAL,
                targetId = postId,
                payload = "",
            ),
            revertTo = wasBookmarked,
            state = !wasBookmarked,
            count = adjustedCount(before.bookmarkCount, wasBookmarked),
        )
        return true
    }

    /**
     * Reverts an optimistic bookmark flip after its outbox row was permanently
     * exhausted — the bookmark analogue of [rollbackLike], including its
     * idempotency guard: a no-op once the post has left the feed cache, or once
     * the cache no longer carries the optimistic value this rollback was meant
     * to undo (a `post:bookmarked` reconciliation already landed the server's own
     * state). [bookmarked] is the value to revert TO; the count is recomputed as
     * the inverse of the delta [toggleBookmark]'s [applyBookmark] applied.
     */
    suspend fun rollbackBookmark(postId: String, bookmarked: Boolean, cmid: String? = null, reason: String? = null) {
        val refusal = bookmarkFlips.take(postId, cmid, bookmarked)?.takeUnless { it.overridden } ?: return
        val flip = refusal.trace
        rewriteRow(fence?.currentTicket(), postId) {
            when {
                (it.isBookmarkedByMe == true) != flip.state -> null
                (it.bookmarkCount ?: 0) == flip.count -> bookmarkRow(it, flip.revertTo)
                else -> it.copy(isBookmarkedByMe = flip.revertTo)
            }
        }
        _gestureRefusals.tryEmit(GestureRefusal(postId, PostGesture.BOOKMARK, reason))
    }

    /** Pagination infinie : la page apres le curseur, sans doublon ; le filigrane de fraicheur ne bouge pas. Rend s'il reste des pages. */
    suspend fun loadMore(): Boolean {
        val cursor = feedCursor
        if (!_feedHasMore.value || cursor == null) return false
        if (_feedCache.value == null) return false
        val ticket = fence?.currentTicket()
        val token = generation.current()
        return when (val result = rawApiCall { postApi.getFeed(cursor, FEED_PAGE_SIZE) }) {
            is NetworkResult.Success -> {
                val response = result.data
                val page = response.data
                if (!response.success || page == null) return false
                fence.commitOrWrite(ticket) {
                    // Une page ne prolonge que le fil dont elle suit le curseur : un rafraîchissement arrivé pendant la requête
                    // a remplacé ce fil, y coudre la page cacherait les posts entre sa fin et l'ancien curseur.
                    if (feedCursor != cursor || !generation.isCurrent(token)) return@commitOrWrite
                    // Fusionné sur le fil COURANT au moment d'écrire : une mise à jour arrivée pendant la requête survit.
                    _feedCache.update { current -> current?.let { FeedMergeLaws.appendingPage(it, page) } }
                    feedCursor = response.pagination?.nextCursor
                    _feedHasMore.value = response.pagination?.hasMore ?: false
                } ?: return false
                _feedHasMore.value
            }
            is NetworkResult.Failure -> false
        }
    }

    private suspend fun revalidateFeed(preserveLoadedPages: Boolean = true, onError: (Throwable) -> Unit = {}) {
        val ticket = fence?.currentTicket()
        try {
            when (val result = rawApiCall { postApi.getFeed(null, FEED_PAGE_SIZE) }) {
                is NetworkResult.Success -> {
                    val response = result.data
                    val page = response.data
                    if (!response.success || page == null) {
                        onError(Exception(response.error ?: response.message ?: "Unknown error"))
                        return
                    }
                    val pendingLikes = outboxRepository.pendingLikeStates()
                    var kept: List<ApiPost> = page
                    val committed = fence.commitOrWrite(ticket) {
                        val revalidated = FeedMergeLaws.revalidated(page, _feedCache.value.orEmpty(), pendingLikes, preserveLoadedPages)
                        kept = revalidated.posts
                        _feedCache.value = kept
                        page.filter { it.id !in pendingLikes }.forEach { likeFlips.forgetPost(it.id); bookmarkFlips.forgetPost(it.id) }
                        _feedSyncedAt.value = clock.nowMillis()
                        if (!revalidated.keepsDeeperCursor) {
                            feedCursor = response.pagination?.nextCursor
                            _feedHasMore.value = response.pagination?.hasMore ?: false
                        }
                    }
                    if (committed != null) feedDisk.keep(FeedMergeLaws.capForDisk(kept), ticket)
                }
                is NetworkResult.Failure -> onError(Exception(result.error.message))
            }
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Throwable) {
            onError(e)
        }
    }

    private companion object {
        const val FEED_PAGE_SIZE = 30
        const val BOOKMARKS_PAGE_SIZE = 20
        const val USER_POSTS_PAGE_SIZE = 20
        const val NEARBY_PAGE_SIZE = 20
        const val NEARBY_MAP_PAGE_SIZE = 50
        const val REELS_PAGE_SIZE = 10
    }

    suspend fun getFeed(cursor: String? = null, limit: Int = 20): NetworkResult<List<ApiPost>> =
        apiCall { postApi.getFeed(cursor, limit) }

    /**
     * A single cursor page of the vertical reel thread (`GET /posts/feed/reels`),
     * carrying the `nextCursor`/`hasMore` watermark. The Reels screen owns cursor
     * accumulation itself (there is no repository-level reel cache, unlike
     * [feedStream]), so it needs the watermark to drive its own infinite scroll —
     * the reel-thread sibling of [getBookmarksPage]/[getUserPostsPage], sharing the
     * same [foldPostPage] law. [seed] anchors the thread on a reel touched in the
     * Feed, and MUST be repeated on every subsequent page (not just the first) so
     * the gateway keeps excluding it from candidates — see
     * `ReelsViewModel.currentSeed`, carried across every call.
     */
    suspend fun getReelsPage(
        seed: String? = null,
        cursor: String? = null,
        limit: Int = REELS_PAGE_SIZE,
    ): NetworkResult<PostPage> =
        foldPostPage(rawApiCall { postApi.getReels(seed, cursor, limit) })

    suspend fun create(
        content: String? = null,
        type: String = "POST",
        visibility: String = "PUBLIC",
        moodEmoji: String? = null,
        mediaIds: List<String>? = null,
        audioUrl: String? = null,
        audioDuration: Int? = null,
        originalLanguage: String? = null,
        mobileTranscription: MobileTranscriptionPayload? = null,
        repostOfId: String? = null,
        location: SharedPlace? = null,
        mediaAlt: Map<String, String>? = null,
        visibilityUserIds: List<String>? = null,
        storyEffects: StoryEffects? = null,
        allowSoundExtraction: Boolean? = null,
        mentions: List<PostMentionInput>? = null,
        mediaCaption: Map<String, String>? = null,
        discoverabilityPrecision: DiscoverabilityPrecision? = null,
        clientMutationId: String? = null,
    ): NetworkResult<ApiPost> =
        apiCall {
            postApi.create(
                CreatePostRequest(
                    content = content,
                    type = type,
                    visibility = visibility,
                    moodEmoji = moodEmoji,
                    mediaIds = mediaIds,
                    audioUrl = audioUrl,
                    audioDuration = audioDuration,
                    originalLanguage = originalLanguage,
                    mobileTranscription = mobileTranscription,
                    repostOfId = repostOfId,
                    location = location,
                    mediaAlt = mediaAlt,
                    visibilityUserIds = visibilityUserIds,
                    storyEffects = storyEffects,
                    allowSoundExtraction = allowSoundExtraction,
                    mentions = mentions,
                    mediaCaption = mediaCaption,
                    discoverabilityPrecision = discoverabilityPrecision,
                ),
                clientMutationId,
            )
        }

    suspend fun update(
        postId: String,
        content: String? = null,
        visibility: String? = null,
        moodEmoji: String? = null,
    ): NetworkResult<ApiPost> =
        apiCall { postApi.update(postId, UpdatePostRequest(content, visibility, moodEmoji)) }

    /** L'édition d'une story publiée (#13632) : la requête est déjà composée, les champs absents restent ceux du serveur. */
    suspend fun update(postId: String, request: UpdatePostRequest): NetworkResult<ApiPost> =
        apiCall { postApi.update(postId, request) }

    /** Édition à champs déclarés : seul ce que [PostEditPayload.build] a laissé part sur le fil. */
    suspend fun update(postId: String, draft: PostEditDraft): NetworkResult<ApiPost> =
        apiCall { postApi.update(postId, draft.toUpdateRequest()) }

    suspend fun delete(postId: String): NetworkResult<Unit> =
        apiCall { postApi.delete(postId) }

    suspend fun getPost(postId: String): NetworkResult<ApiPost> {
        val ticket = fence?.currentTicket()
        return apiCall { postApi.getPost(postId) }.also { result ->
            if (result is NetworkResult.Success) fence.commitOrWrite(ticket) { detailMemo.keep(result.data) }
        }
    }

    /**
     * La relecture d'un post qu'un lecteur montre déjà depuis son cache (#22630) : la version servie, sous les gestes
     * de ce post encore dans la file d'envoi — tant qu'un j'aime ou un marque-page attend, l'état local gagne.
     */
    suspend fun revalidatedPost(postId: String): NetworkResult<ApiPost> = when (val result = getPost(postId)) {
        is NetworkResult.Success -> NetworkResult.Success(outboxRepository.pendingGestures(postId).overlaid(result.data))
        else -> result
    }

    /**
     * **Non-durable.** Hits the network directly with no outbox row — unlike
     * [toggleLike], an offline call is simply lost (no replay on reconnect, no
     * rollback UI). Reels (`ReelsViewModel`) and `BookmarksViewModel` call this
     * today because their list state is not addressable through [_feedCache], the
     * only cache [toggleLike]/[rollbackLike] know how to mutate — a tracked gap,
     * not the default choice for a new like/unlike call site. Prefer [toggleLike].
     */
    suspend fun like(postId: String): NetworkResult<Unit> =
        apiCall { postApi.like(postId) }

    /**
     * Réagit à un post avec [emoji] — la palette d'appui long du cœur (iso `addPostReaction`).
     * **Additif et sans état local** : ni `isLikedByMe` ni `likeCount` ne bougent, il n'y a rien à
     * réconcilier ni à défaire. Le cœur seul garde le corps vide de [like] (la passerelle l'entend
     * comme ❤️) ; l'hôte, lui, bascule son état « aimé » par [toggleLike] avant d'appeler ceci.
     */
    suspend fun react(postId: String, emoji: String): NetworkResult<Unit> =
        if (emoji == EmojiCatalog.DOUBLE_TAP_EMOJI) {
            like(postId)
        } else {
            apiCall { postApi.likeWithEmoji(postId, PostLikeRequest(emoji)) }
        }

    /** Non-durable unlike — see [like]'s KDoc. Prefer [toggleLike]. */
    suspend fun unlike(postId: String): NetworkResult<Unit> =
        apiCall { postApi.unlike(postId) }

    /**
     * **Non-durable.** Hits the network directly with no outbox row — unlike
     * [toggleBookmark], an offline call is simply lost. Same tracked gap as
     * [like]: Reels and `BookmarksViewModel` call this because their list state
     * sits outside [_feedCache]. Prefer [toggleBookmark].
     */
    suspend fun bookmark(postId: String): NetworkResult<Unit> =
        apiCall { postApi.bookmark(postId) }

    /** Non-durable un-bookmark — see [bookmark]'s KDoc. Prefer [toggleBookmark]. */
    suspend fun removeBookmark(postId: String): NetworkResult<Unit> =
        apiCall { postApi.removeBookmark(postId) }

    suspend fun getBookmarks(cursor: String? = null, limit: Int = 20): NetworkResult<List<ApiPost>> =
        apiCall { postApi.getBookmarks(cursor, limit) }

    /**
     * A single cursor page of the signed-in user's bookmarked posts, carrying the
     * pagination watermark the plain [getBookmarks] drops. The saved-posts screen
     * owns the accumulation (there is no repository-level bookmark cache yet), so it
     * needs `nextCursor`/`hasMore` to drive its own infinite scroll. A `success:false`
     * or dataless envelope is folded into a [NetworkResult.Failure] like [apiCall].
     */
    suspend fun getBookmarksPage(
        cursor: String? = null,
        limit: Int = BOOKMARKS_PAGE_SIZE,
    ): NetworkResult<PostPage> =
        foldPostPage(rawApiCall { postApi.getBookmarks(cursor, limit) })

    /**
     * A single cursor page of the given user's authored posts (`GET /posts/user/:id`),
     * carrying the `nextCursor`/`hasMore` watermark the plain [getUserPosts] drops. The
     * user-profile posts screen owns the accumulation (there is no repository-level
     * per-user cache), so it needs the watermark to drive its own infinite scroll. A
     * `success:false` or dataless envelope folds into a [NetworkResult.Failure], exactly
     * like [getBookmarksPage].
     */
    suspend fun getUserPostsPage(
        userId: String,
        cursor: String? = null,
        limit: Int = USER_POSTS_PAGE_SIZE,
    ): NetworkResult<PostPage> =
        foldPostPage(rawApiCall { postApi.getUserPosts(userId, cursor, limit) })

    /**
     * #16879 — une page des publications d'une communauté, avec son curseur, par la portée canonique
     * `scope=community`. Le détail de la communauté tient l'accumulation et son cache.
     */
    suspend fun getCommunityPostsPage(
        communityId: String,
        cursor: String? = null,
        limit: Int = USER_POSTS_PAGE_SIZE,
    ): NetworkResult<PostPage> =
        foldPostPage(rawApiCall { postApi.getCommunityFeed(communityId = communityId, cursor = cursor, limit = limit) })

    /**
     * A single cursor page of posts near ([lat], [lng]) within [radiusKm]
     * (`GET /social/posts?scope=nearby`), carrying the `nextCursor`/`hasMore` watermark
     * the same way [getBookmarksPage]/[getUserPostsPage] do. The Nearby screen owns the
     * accumulation — there is no repository-level cache for this scope, since it is
     * keyed by a coordinate rather than the signed-in user.
     */
    suspend fun getNearbyPage(
        lat: Double,
        lng: Double,
        radiusKm: Double,
        cursor: String? = null,
        limit: Int = NEARBY_PAGE_SIZE,
    ): NetworkResult<PostPage> =
        foldPostPage(rawApiCall { postApi.getNearby(lat = lat, lng = lng, radiusKm = radiusKm, cursor = cursor, limit = limit) })

    suspend fun pinPost(postId: String): NetworkResult<Unit> =
        apiCall { postApi.pin(postId) }

    suspend fun unpinPost(postId: String): NetworkResult<Unit> =
        apiCall { postApi.unpin(postId) }

    suspend fun share(postId: String): NetworkResult<Unit> =
        apiCall { postApi.share(postId) }

    suspend fun repost(
        postId: String,
        targetType: PostType? = null,
        content: String? = null,
        isQuote: Boolean = false,
        clientMutationId: String? = null,
    ): NetworkResult<ApiPost> =
        apiCall {
            postApi.repost(
                postId,
                RepostPostRequest(content = content, isQuote = isQuote, targetType = targetType?.name),
                clientMutationId,
            )
        }

    suspend fun createStory(
        content: String? = null,
        storyEffects: StoryEffects? = null,
        visibility: String = "PUBLIC",
        originalLanguage: String? = null,
        mediaIds: List<String>? = null,
        repostOfId: String? = null,
        visibilityUserIds: List<String>? = null,
        mentions: List<PostMentionInput>? = null,
        allowSoundExtraction: Boolean? = null,
        mediaAlt: Map<String, String>? = null,
        mediaCaption: Map<String, String>? = null,
        alsoAsReel: Boolean? = null,
        clientMutationId: String? = null,
    ): NetworkResult<ApiPost> =
        apiCall {
            postApi.createStory(
                CreateStoryRequest(
                    content = content,
                    storyEffects = storyEffects,
                    visibility = visibility,
                    originalLanguage = originalLanguage,
                    mediaIds = mediaIds,
                    repostOfId = repostOfId,
                    visibilityUserIds = visibilityUserIds,
                    mentions = mentions,
                    allowSoundExtraction = allowSoundExtraction,
                    mediaAlt = mediaAlt,
                    mediaCaption = mediaCaption,
                    alsoAsReel = alsoAsReel,
                ),
                clientMutationId,
            )
        }

    suspend fun requestTranslation(postId: String, targetLanguage: String): NetworkResult<Unit> =
        apiCall { postApi.requestTranslation(postId, PostTranslationRequest(targetLanguage)) }

    /**
     * On-demand translation (Prisme, pull side): the viewer tapped a configured
     * language the post has no content for yet. Blocking-translates the post's
     * original text into [targetLanguage] and upserts the result into the in-memory
     * feed cache via [PostTranslationMerge] so the open card can switch to it — the
     * map-keyed sibling of [me.meeshy.sdk.conversation.MessageRepository.requestTranslation].
     *
     * Returns `true` only when a non-blank translation was actually stored. Inert
     * (`false`, nothing stored) when the post is not in the cache, has no source
     * text, the target is blank, the network call fails, the translator returns a
     * blank string, or the translation already matches what is cached (idempotent).
     */
    suspend fun requestOnDemandTranslation(postId: String, targetLanguage: String): Boolean {
        val ticket = fence?.currentTicket()
        val post = _feedCache.value?.firstOrNull { it.id == postId } ?: return false
        val target = targetLanguage.trim()
        val translated = translationApi.translateSource(post.content, post.originalLanguage, target) ?: return false
        // Fusionné sur la ligne COURANTE au moment d'écrire : un « j'aime » posé pendant la traduction survit, et la copie
        // du compte qui a tapé n'est jamais écrite après la purge (#13577, #13580). Une ligne dont l'auteur a changé le
        // texte pendant la traduction ne reçoit pas la traduction de l'ANCIEN texte.
        return fence.commitOrWrite(ticket) {
            foldIntoCache(postId) { current ->
                PostTranslationMerge.mergeTranslation(current, target, translated)
                    .takeIf { current.content == post.content && current.originalLanguage == post.originalLanguage }
            }
        } ?: false
    }

    /** Remplace dans le fil la ligne [postId] COURANTE par [merge] de cette ligne ; `false` : ligne absente ou fusion sans effet. */
    private fun foldIntoCache(postId: String, merge: (ApiPost) -> ApiPost?): Boolean {
        var changed = false
        _feedCache.update { rows ->
            changed = false
            val index = rows?.indexOfFirst { it.id == postId } ?: -1
            val merged = rows?.getOrNull(index)?.let(merge)
            if (rows == null || merged == null) rows
            else rows.toMutableList().also { it[index] = merged; changed = true }
        }
        return changed
    }

    /**
     * Realtime translation (Prisme, push side): the gateway translated a post server-side
     * and broadcast the finished [entry] over `post:translation-updated`. Folds it into the
     * in-memory feed cache via [PostTranslationMerge] so an open card re-renders in the
     * reader's preferred language the instant it lands — the push sibling of
     * [requestOnDemandTranslation], minus the translator call (the text is already done).
     *
     * Returns `true` only when the cache actually changed. Inert (`false`, nothing stored)
     * when the post is not in the cache or the merge is a no-op (blank language, blank text,
     * or the identical entry already present). Written under the account the event ARRIVED
     * under ([me.meeshy.sdk.socket.collectArrived]): `false` too once that account closed (#13580).
     */
    suspend fun applyTranslationUpdate(postId: String, language: String, entry: ApiPostTranslationEntry): Boolean =
        fence.commitOrWrite(fence?.currentTicket()) {
            foldIntoCache(postId) { PostTranslationMerge.mergeTranslation(it, language, entry) }
        } ?: false

    /**
     * Realtime media caption translation (Prisme, push side, #6280): the gateway
     * translated a `PostMedia.caption` server-side and broadcast the finished [entry]
     * over `media:caption-translation-updated`. Folds it into the in-memory feed cache
     * via [MediaCaptionTranslationMerge] so an open card re-renders the media's caption
     * in the reader's preferred language the instant it lands — the media-caption
     * sibling of [applyTranslationUpdate].
     *
     * Returns `true` only when the cache actually changed. Inert (`false`, nothing
     * stored) when the post is not in the cache, [commentId] names a comment the row does not
     * carry, or the merge is a no-op (blank language,
     * blank text, unknown [mediaId], or the identical entry already present).
     */
    suspend fun applyMediaCaptionTranslationUpdate(
        postId: String,
        mediaId: String,
        commentId: String?,
        language: String,
        entry: ApiMediaCaptionTranslationEntry,
    ): Boolean = fence.commitOrWrite(fence?.currentTicket()) {
        foldIntoCache(postId) { MediaCaptionTranslationMerge.merge(it, mediaId, commentId, language, entry) }
    } ?: false

    /**
     * A post this device published through the outbox (#13417) joins the head of the feed
     * cache at once, without waiting for a revalidation; a post the cache already holds (the
     * `post:created` echo got there first) is left as it is. Inert before the feed's first
     * sync: that sync brings the post itself.
     */
    fun adoptPublished(post: ApiPost) {
        _feedCache.update { cached ->
            if (cached == null || cached.any { it.id == post.id }) cached else listOf(post) + cached
        }
    }

    /**
     * Realtime post edit (`post:updated`, push side): the author edited a post and the
     * gateway broadcast the whole new post. Folds it onto the cached copy via
     * [PostUpdateMerge] — adopting the edit's authoritative fields while preserving the
     * reader's own like/bookmark/view/reaction state (the broadcast is unpersonalized) —
     * so an open card shows the edit in place. The whole-post sibling of
     * [applyTranslationUpdate].
     *
     * Returns `true` only when the cache actually changed. Inert (`false`, nothing stored)
     * when the post is not in the cache, or the merge is a no-op (a re-broadcast, or an
     * edit that changed nothing the reader can see).
     */
    suspend fun applyPostUpdate(updated: ApiPost): Boolean =
        fence.commitOrWrite(fence?.currentTicket()) { foldIntoCache(updated.id) { PostUpdateMerge.merge(it, updated) } } ?: false

    /**
     * #18931 — un geste vivant sur [postId] (j'aime, commentaire : [patch], comptes ABSOLUS de la passerelle) atteint la
     * ligne du fil ET la copie du détail ; `false` : rien n'a changé dans le fil.
     */
    suspend fun applyEngagement(postId: String, patch: (ApiPost) -> ApiPost?): Boolean =
        fence.commitOrWrite(fence?.currentTicket()) {
            detailMemo.get(postId)?.let(patch)?.let(detailMemo::keep)
            foldIntoCache(postId, patch)
        } ?: false

    /** #18931 — un post supprimé ailleurs (`post:deleted`) quitte le fil et la copie du détail ; `false` : il n'y était pas. */
    suspend fun applyDeletion(postId: String): Boolean =
        fence.commitOrWrite(fence?.currentTicket()) {
            detailMemo.forget(postId)
            var removed = false
            _feedCache.update { rows ->
                removed = rows?.any { it.id == postId } == true
                if (removed) rows?.filterNot { it.id == postId } else rows
            }
            removed
        } ?: false

    /** Le compte absolu de [emoji] (`post:reaction-*`) sur la ligne du fil ; `false` : ligne absente ou compte deja a jour. */
    suspend fun applyReactionCount(postId: String, emoji: String, count: Int): Boolean =
        fence.commitOrWrite(fence?.currentTicket()) { foldIntoCache(postId) { PostReactionSummaryLaw.applying(it, emoji, count) } } ?: false

    /** L'agrégat complet rendu par `post:reaction-request-sync` remplace le résumé de la ligne du fil ; `false` : rien à changer. */
    suspend fun applyReactionSync(sync: SocketPostReactionSyncData): Boolean =
        fence.commitOrWrite(fence?.currentTicket()) { foldIntoCache(sync.postId) { PostReactionSyncLaw.applying(it, sync) } } ?: false

    /**
     * On-demand translation for a post the caller already holds (the post-detail
     * surface owns its post outside the feed cache): blocking-translates [post]'s
     * original text into [targetLanguage] and returns the merged post the caller
     * can swap in. Returns `null` — inert, no state to change — for the same reasons
     * [requestOnDemandTranslation] returns `false` (blank target, no source text,
     * network failure, blank translation, or an idempotent no-op). The cache-mutating
     * [requestOnDemandTranslation] and this pull-and-return variant share the single
     * translate-then-[PostTranslationMerge] law in [translateAndMerge].
     */
    suspend fun translatePost(post: ApiPost, targetLanguage: String): ApiPost? {
        val target = targetLanguage.trim()
        val translated = translationApi.translateSource(post.content, post.originalLanguage, target) ?: return null
        return PostTranslationMerge.mergeTranslation(post, target, translated)
    }

    /**
     * On-demand translation for a comment the caller already holds (the comment thread
     * owns its rows outside the feed cache): blocking-translates [comment]'s original
     * text into [targetLanguage] and returns the merged comment the caller can swap in.
     * Returns `null` — inert, no state to change — for the same reasons [translatePost]
     * does (blank target, no source text, network failure, blank translation, or an
     * idempotent no-op). The comment-keyed sibling of [translatePost]; both share the
     * single translate law in [translateSource] and the [PostTranslationMerge] upsert.
     */
    suspend fun translateComment(comment: ApiPostComment, targetLanguage: String): ApiPostComment? {
        val target = targetLanguage.trim()
        val translated = translationApi.translateSource(comment.content, comment.originalLanguage, target) ?: return null
        return PostTranslationMerge.mergeTranslation(comment, target, translated)
    }

    suspend fun viewPost(postId: String, duration: Int? = null): NetworkResult<Unit> =
        apiCall { postApi.viewPost(postId, PostViewRequest(duration)) }

    suspend fun getPostViews(
        postId: String,
        limit: Int = 50,
        offset: Int = 0,
    ): NetworkResult<PostViewersResponse> =
        apiCall { postApi.getPostViews(postId, limit, offset) }

    suspend fun getUserPosts(
        userId: String,
        cursor: String? = null,
        limit: Int = 20,
    ): NetworkResult<List<ApiPost>> =
        apiCall { postApi.getUserPosts(userId, cursor, limit) }

    suspend fun getCommunityPosts(
        communityId: String,
        cursor: String? = null,
        limit: Int = 20,
    ): NetworkResult<List<ApiPost>> =
        apiCall { postApi.getCommunityPosts(communityId, cursor, limit) }

    suspend fun getComments(
        postId: String,
        cursor: String? = null,
        limit: Int = 20,
    ): NetworkResult<List<ApiPostComment>> =
        apiCall { postApi.getComments(postId, cursor, limit) }

    suspend fun addComment(
        postId: String,
        content: String,
        parentId: String? = null,
        effectFlags: Int? = null,
        clientMutationId: String? = null,
        originalLanguage: String? = null,
        attachmentIds: List<String>? = null,
        location: SharedPlace? = null,
        quotedPostMediaId: String? = null,
        sticker: MessageSticker? = null,
    ): NetworkResult<ApiPostComment> =
        apiCall {
            postApi.addComment(
                postId,
                CreateCommentRequest(content, parentId, effectFlags, originalLanguage, attachmentIds?.takeIf { it.isNotEmpty() }, location, quotedPostMedia = quotedPostMediaId?.takeIf { it.isNotBlank() }?.let(::QuotedPostMediaAnchor), sticker = sticker?.ifWireWorthy),
                clientMutationId,
            )
        }

    /**
     * Commente [postId] sans écran ouvert (une saisie en ligne de bannière, #13679) : le commentaire entre dans la file
     * d'envoi durable sous le `cmid` de sa ligne — l'`X-Client-Mutation-Id` qui rend le rejeu sans doublon —, et le
     * compteur du post, s'il est dans le cache du fil, monte tout de suite. [parentId] `null` = commentaire racine.
     * Rend le `cmid` de la ligne, ou `null` si la file a refusé l'écriture (compte clos entre-temps).
     */
    suspend fun queueComment(
        postId: String,
        content: String,
        parentId: String? = null,
        originalLanguage: String? = null,
        attachmentIds: List<String>? = null,
        effectFlags: Int? = null,
        location: SharedPlace? = null,
        quotedPostMediaId: String? = null,
    ): String? {
        val ticket = fence?.currentTicket()
        val cmid = outboxRepository.enqueue(
            OutboxMutation(
                kind = OutboxKind.CREATE_COMMENT,
                lane = OutboxLanes.COMMENT,
                targetId = postId,
                payload = MeeshyApi.json.encodeToString(CommentPayload.serializer(), CommentPayload(content, parentId, originalLanguage, attachmentIds?.takeIf { it.isNotEmpty() }, effectFlags, location, quotedPostMediaId?.takeIf { it.isNotBlank() })),
            ),
            ticket,
        ) ?: return null
        rewriteRow(ticket, postId) { it.copy(commentCount = (it.commentCount ?: 0) + 1) }
        return cmid
    }

    /** Un commentaire en file a renoncé (refus définitif, tentatives épuisées) : le compteur du post reprend ce qu'il avait ajouté. */
    suspend fun rollbackQueuedComment(postId: String) {
        rewriteRow(fence?.currentTicket(), postId) { row -> row.copy(commentCount = ((row.commentCount ?: 0) - 1).coerceAtLeast(0)) }
    }

    suspend fun updateComment(
        postId: String,
        commentId: String,
        content: String? = null,
        effectFlags: Int? = null,
        originalLanguage: String? = null,
    ): NetworkResult<ApiPostComment> =
        apiCall { postApi.updateComment(postId, commentId, UpdateCommentRequest(content, effectFlags, originalLanguage)) }

    /** Traduction d'un commentaire à la demande (Prisme, « exploration ») : le résultat arrive par socket. */
    suspend fun requestCommentTranslation(
        postId: String,
        commentId: String,
        targetLanguage: String,
        force: Boolean = false,
    ): NetworkResult<Unit> =
        apiCallUnit {
            postApi.requestCommentTranslation(
                postId,
                commentId,
                CommentTranslationRequest(targetLanguage, force.takeIf { it }),
            )
        }

    /** Traduction à la demande de la légende d'un média de post ; le résultat arrive par socket. */
    suspend fun requestMediaCaptionTranslation(mediaId: String, targetLanguage: String): NetworkResult<Unit> =
        apiCallUnit { postApi.requestMediaCaptionTranslation(mediaId, PostTranslationRequest(targetLanguage)) }

    /** Publie une pièce jointe de conversation ; `capturedInApp` n'est écrit que s'il est vrai. */
    suspend fun publishAttachment(
        attachmentId: String,
        target: PublicationTarget? = null,
        content: String? = null,
        capturedInApp: Boolean = false,
    ): NetworkResult<ApiPost> =
        apiCall {
            postApi.publishAttachment(
                PublishAttachmentRequest(attachmentId, target?.wire, content, capturedInApp.takeIf { it }),
            )
        }

    /**
     * Les publications du cadre de la carte (#21570), chacune à son point consenti, avec le post servi pour la liste. Une
     * publication sans point lisible n'a pas de place sur la carte ; un post illisible garde son épingle.
     */
    suspend fun nearbyMapPosts(
        lat: Double,
        lng: Double,
        radiusKm: Double,
        limit: Int = NEARBY_MAP_PAGE_SIZE,
    ): NetworkResult<List<NearbyMapPost>> =
        apiCall { postApi.getNearbyServed(lat = lat, lng = lng, radiusKm = radiusKm, limit = limit) }.map { served ->
            served.mapNotNull { raw ->
                MapPublication.from(raw)?.let { publication ->
                    NearbyMapPost(publication, runCatching { MeeshyApi.json.decodeFromJsonElement(ApiPost.serializer(), raw) }.getOrNull())
                }
            }
        }

    /** Carte de densité « À proximité » : le pas est calé sur ceux que la passerelle sait rendre. */
    suspend fun nearbyDensity(
        lat: Double,
        lng: Double,
        radiusKm: Double,
        cellSize: NearbyDensityCellSize,
    ): NetworkResult<List<NearbyDensityCell>> =
        apiCall { postApi.getNearbyDensity(lat, lng, radiusKm, cellSize.kilometers) }

    suspend fun getCommentReplies(
        postId: String,
        commentId: String,
        cursor: String? = null,
        limit: Int = 20,
    ): NetworkResult<List<ApiPostComment>> =
        apiCall { postApi.getCommentReplies(postId, commentId, cursor, limit) }

    suspend fun likeComment(postId: String, commentId: String): NetworkResult<Unit> =
        apiCall { postApi.likeComment(postId, commentId) }

    suspend fun unlikeComment(postId: String, commentId: String): NetworkResult<Unit> =
        apiCall { postApi.unlikeComment(postId, commentId) }

    suspend fun deleteComment(postId: String, commentId: String): NetworkResult<Unit> =
        apiCall { postApi.deleteComment(postId, commentId) }
}
