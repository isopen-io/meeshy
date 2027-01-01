package me.meeshy.app.reels

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.model.EngagementSessions
import me.meeshy.sdk.model.EngagementSurface
import me.meeshy.sdk.model.QualifiedView
import me.meeshy.sdk.model.ReelThreadOrder
import me.meeshy.sdk.model.PostType
import me.meeshy.app.feed.QuoteComposerState
import me.meeshy.app.feed.RepostCommand
import me.meeshy.app.feed.publicationVisibilityMessage
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.toContentFetchFailure
import me.meeshy.sdk.model.ContentFetchFailure
import me.meeshy.sdk.post.PostPage
import me.meeshy.sdk.post.PostRepository
import me.meeshy.sdk.post.PostCommentSettingsRepository
import me.meeshy.sdk.post.PostModerationRepository
import me.meeshy.sdk.model.PostCommentSettings
import me.meeshy.sdk.model.PublicationVisibilityModeration
import me.meeshy.sdk.model.StoryVisibility
import me.meeshy.sdk.model.commentsClosed
import me.meeshy.feature.feed.R as FeedR
import me.meeshy.sdk.privacy.PrivacyPreferencesStore
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.SocialSocketManager
import java.util.concurrent.CancellationException
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import me.meeshy.sdk.model.EmojiCatalog
import me.meeshy.sdk.model.PostReactionPick
import me.meeshy.sdk.reaction.EmojiUsageStore
import me.meeshy.sdk.reaction.InMemoryEmojiUsageStore
import me.meeshy.sdk.report.ReportRepository
import me.meeshy.sdk.model.report.ReportReason
import me.meeshy.ui.component.FeedbackKind
import me.meeshy.ui.component.FeedbackToastRequest
import me.meeshy.feature.reels.R
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.receiveAsFlow
import me.meeshy.sdk.chrome.FloatingButtonPositionStore
import me.meeshy.sdk.chrome.InMemoryFloatingButtonPositionStore
import me.meeshy.sdk.playback.PlaybackCoordinator
import javax.inject.Inject
import me.meeshy.sdk.call.CallActivityGate

data class ReelsUiState(
    val reels: List<ReelPresentation> = emptyList(),
    val isLoading: Boolean = false,
    val isLoadingMore: Boolean = false,
    val errorMessage: String? = null,
    /** Cause typee du dernier echec du premier chargement (null = aucun echec en cours). */
    val loadFailure: ContentFetchFailure? = null,
    /** Faux jusqu'a la fin du premier chargement : distingue froid / vide / echec. */
    val hasLoadedOnce: Boolean = false,
    /**
     * Cause pour laquelle le reel DEMANDE (notification, lien) n'a pas pu s'ouvrir. Tant qu'elle est
     * posee, le lecteur dit la cause au lieu d'atterrir sur un autre reel (iOS `ReelOpenFailureView`).
     */
    val seedFailure: ContentFetchFailure? = null,
    /** Le compositeur de citation ouvert depuis le rail (« Citer », #12234) ; `null` quand il est fermé. */
    val quoteComposer: QuoteComposerState? = null,
)

@HiltViewModel
class ReelsViewModel @Inject constructor(
    private val postRepository: PostRepository,
    private val sessionRepository: SessionRepository,
    private val socialSocket: SocialSocketManager,
    private val config: MeeshyConfig,
    private val clock: CacheClock,
    private val privacyPreferencesStore: PrivacyPreferencesStore,
    private val reportRepository: ReportRepository,
    private val emojiUsageStore: EmojiUsageStore = InMemoryEmojiUsageStore(),
    private val playbackCoordinator: PlaybackCoordinator = PlaybackCoordinator(),
    floatingButtonPositions: FloatingButtonPositionStore = InMemoryFloatingButtonPositionStore(),
    callGate: CallActivityGate = CallActivityGate(),
    private val commentSettings: PostCommentSettingsRepository? = null,
    private val moderation: PostModerationRepository? = null,
) : ViewModel() {

    /** Un appel est en cours : aucun réel ne démarre sous la voix, et la lecture reprend à sa fin. */
    val isCallActive: StateFlow<Boolean> = callGate.isActiveFlow

    /** Où le bouton Flux est rangé : le dévoilement des réels naît à son centre exact (iOS `feedButtonPosition`). */
    val feedButtonStorage: StateFlow<String> = floatingButtonPositions.leftStorage

    /**
     * La fermeture coupe tout ce qui joue — vidéo partagée ET réel-audio (iOS `SharedAVPlayerManager.pause()` +
     * `PlaybackCoordinator.stopAllAudio()`) : pendant le rétrécissement du disque, rien ne doit encore sonner.
     */
    fun stopAllMedia() {
        playbackCoordinator.stopAll()
    }

    /** Les émojis de la palette : les mêmes, dans le même ordre que messages et stories (récents d'abord). */
    val quickEmojis: StateFlow<List<String>> = emojiUsageStore.usage
        .map { emojiUsageStore.top(EmojiCatalog.defaultQuickReactions.size) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emojiUsageStore.top(EmojiCatalog.defaultQuickReactions.size))


    /** Les retours du menu « … » (épingler, supprimer, signaler) : un toast à la fois, jamais perdu. */
    private val toastChannel = Channel<FeedbackToastRequest>(Channel.BUFFERED)
    val toasts: Flow<FeedbackToastRequest> = toastChannel.receiveAsFlow()

    private val _state = MutableStateFlow(ReelsUiState())
    val state: StateFlow<ReelsUiState> = _state.asStateFlow()

    /**
     * The reel currently filling the pager — it owns membership of the post room
     * (`ROOMS.post`). Held outside [_state] because it is a subscription cursor, not
     * something the UI renders.
     */
    private var currentReelId: String? = null

    /**
     * Dwell bookkeeping for the reels surface. Held outside [_state] (like
     * [currentReelId]) because it is an analytics cursor, not something the UI
     * renders. The pure [EngagementSessions] machine owns the *how* (monotonic
     * dwell, qualification); this ViewModel owns the *when* — begin on settle,
     * end on the next settle or on leaving — and where the qualified view is
     * reported (`posts/{id}/view`).
     */
    private var sessions = EngagementSessions()

    /** Cursor pagination watermark for the reel thread (port of FeedViewModel.nextCursor/hasMore). */
    private var nextCursor: String? = null
    private var hasMoreReels = true

    /**
     * The entry reel for this thread, carried across EVERY page — not just the first.
     * The gateway excludes [currentSeed] from candidates on every call it receives it
     * on (`id: { not: seedReelId }`); a page fetched without it could let that exact
     * reel resurface later in the thread, after the Feed already showed it as the
     * entry point (iOS `ReelsViewModel.fetch` mirrors this: `seedReelId` rides along
     * on every `getReels` call, reset or paginated).
     */
    private var currentSeed: String? = null

    /**
     * Gates [loadMore] until the FIRST network page has landed — otherwise a scroll that
     * outruns a still-in-flight [load] would page against a cursor that was never set,
     * racing the very call that sets it.
     */
    private var hasLoadedFirstPage = false

    init {
        observeRealtime()
    }

    /**
     * Loads the vertical reel thread, optionally anchored at [seed] (a reel touched in the
     * Feed, or the target of a notification tap). Cache-first (ARCHITECTURE.md §4): when the
     * Feed's in-memory cache already holds [seed], the thread renders from it INSTANTLY —
     * moved to the front, no spinner — while the real affinity thread loads in the background.
     * When [seed] is NOT in that cache (a notification opens a reel the Feed never rendered —
     * the common case), it is fetched explicitly by id ([resolveSeed]) rather than
     * assumed to be in the network page: the gateway's `getReels` EXCLUDES [seed] from every
     * page it returns ("already shown by the client, entry point of the thread"), so a thread
     * opened straight from a notification would otherwise never contain the very reel the user
     * tapped. Until that fetch settles, the thread is HELD (recette S8, #13863): the pager keys its pages by id, so a
     * reel shown before the seed would stay under the finger while the seed slid in above it — the player would open on
     * another reel than the one touched. The page is fetched concurrently and applied once the seed has landed. Either
     * way, once [seed] is present in [ReelsUiState.reels] (from the cache or
     * from [resolveSeed]), the network page is APPENDED to it (deduplicated, like
     * [loadMore]) rather than replacing it — a page that legitimately excludes [seed] must
     * never evict it from the thread.
     */
    fun load(seed: String? = null) {
        hasLoadedFirstPage = false
        nextCursor = null
        hasMoreReels = true
        currentSeed = seed

        val cachedFeed = postRepository.feedCacheSnapshot
            ?.let { ReelBuilder.build(it, config.apiBaseUrl, sessionRepository.currentUser.value, sessionRepository.currentUserId) }
            .orEmpty()
        val seedInCache = seed != null && cachedFeed.any { it.id == seed }
        val cached = ReelBuilder.withSeedFirst(cachedFeed, seed)
        val heldSeed = seed?.takeIf { !seedInCache && _state.value.reels.none { reel -> reel.id == it } }
        _state.update {
            // Une relecture garde ce que le lecteur affiche deja : l'ordre ne bouge que par refreshed.
            val shown = when {
                heldSeed != null -> emptyList()
                cached.isEmpty() -> it.reels
                else -> cached
            }
            it.copy(reels = shown, isLoading = shown.isEmpty(), errorMessage = null, loadFailure = null, hasLoadedOnce = shown.isNotEmpty(), seedFailure = null)
        }

        viewModelScope.launch {
            val firstPage = async { postRepository.getReelsPage(seed = seed) }
            seed?.takeIf { seedInCache }?.let { launch { revalidateCachedSeed(it) } }
            heldSeed?.let { resolveSeed(it, held = cached) }
            applyFirstPage(firstPage.await(), seed)
        }
    }

    /**
     * Le réel touché était dans le cache du fil : il s'est ouvert tout de suite, et sa relecture par id lui rend en
     * silence ses comptes, mon j'aime et mon marque-page ([ReelServedEngagement], #22630) — sans spinner. Un geste posé
     * pendant la relecture, ou encore dans la file d'envoi ([PostRepository.revalidatedPost]), garde l'état local ;
     * hors ligne, le cache reste ce qu'on montre.
     */
    private suspend fun revalidateCachedSeed(seedId: String) {
        val opened = _state.value.reels.firstOrNull { it.id == seedId } ?: return
        val served = try {
            (postRepository.revalidatedPost(seedId) as? NetworkResult.Success)?.data
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        } ?: return
        updateReel(seedId) { shown -> if (shown == opened) ReelServedEngagement.refreshed(shown, served) else shown }
    }

    private fun applyFirstPage(result: NetworkResult<PostPage>, seed: String?) {
        when (result) {
            is NetworkResult.Success -> {
                val page = result.data
                hasLoadedFirstPage = true
                nextCursor = page.nextCursor
                hasMoreReels = page.hasMore
                val fresh = ReelBuilder.build(page.posts, config.apiBaseUrl, sessionRepository.currentUser.value, sessionRepository.currentUserId)
                _state.update { current ->
                    val seedAlreadyPresent = seed != null && current.reels.any { it.id == seed }
                    // Le reel regarde et ceux qui le precedent ne bougent jamais ; sans reel
                    // regarde, une graine presente garde tout le fil deja a l'ecran.
                    val anchorId = currentReelId ?: current.reels.lastOrNull()?.id.takeIf { seedAlreadyPresent }
                    val reels = ReelThreadOrder.refreshed(current.reels, anchorId, fresh) { it.id }
                    current.copy(reels = reels, isLoading = false, loadFailure = null, hasLoadedOnce = true)
                }
            }
            is NetworkResult.Failure -> _state.update {
                // The cache-seeded reels (if any) are left in place rather than cleared —
                // a network failure degrades to what the Feed already had, never to blank.
                it.copy(
                    isLoading = false,
                    errorMessage = if (it.reels.isEmpty()) result.error.message else it.errorMessage,
                    loadFailure = if (it.reels.isEmpty()) result.error.toContentFetchFailure() else it.loadFailure,
                )
            }
        }
    }

    /**
     * Rejoue le chargement du lecteur DEJA ouvert (meme graine), sans repasser par le detail.
     */
    fun retry() = load(currentSeed)

    /**
     * Fetches [seedId] by id and pins it at the front of the thread, for the cold-start case where [load] found it absent
     * from the Feed cache, then releases the [held] cache-seeded reels behind it. A non-REEL post (filtered out by
     * [ReelBuilder.build]) releases the thread as it is; a failed fetch says why ([ReelsUiState.seedFailure]).
     */
    private suspend fun resolveSeed(seedId: String, held: List<ReelPresentation>) {
        val result = postRepository.getPost(seedId)
        val seedReel = (result as? NetworkResult.Success)
            ?.let { ReelBuilder.build(listOf(it.data), config.apiBaseUrl, sessionRepository.currentUser.value, sessionRepository.currentUserId).firstOrNull() }
        _state.update { current ->
            val released = ReelThreadOrder.appended(current.reels, held) { it.id }
            val reels = seedReel?.let { listOf(it) + released.filterNot { reel -> reel.id == it.id } } ?: released
            val failure = (result as? NetworkResult.Failure)?.error?.toContentFetchFailure()
            current.copy(reels = reels, isLoading = reels.isEmpty() && failure == null, hasLoadedOnce = reels.isNotEmpty(), seedFailure = failure)
        }
    }

    /**
     * Infinite-scroll pagination (port of PostRepository.loadMore's law): fetches the page
     * after [nextCursor], deduplicates against the reels already shown, and appends it. The
     * watermark is left untouched on failure — [hasMoreReels]/[nextCursor] are only advanced
     * by a successful response, so the next scroll (or a retry) can pick up from the same
     * cursor. A no-op while the first page hasn't landed yet, while a page is already in
     * flight, or once the thread is exhausted.
     */
    fun loadMore() {
        if (!hasLoadedFirstPage || !hasMoreReels || _state.value.isLoadingMore) return
        val cursor = nextCursor ?: return
        _state.update { it.copy(isLoadingMore = true) }
        viewModelScope.launch {
            when (val result = postRepository.getReelsPage(seed = currentSeed, cursor = cursor)) {
                is NetworkResult.Success -> {
                    val page = result.data
                    nextCursor = page.nextCursor
                    hasMoreReels = page.hasMore
                    val appended = ReelBuilder.build(page.posts, config.apiBaseUrl, sessionRepository.currentUser.value, sessionRepository.currentUserId)
                    _state.update { it.copy(reels = ReelThreadOrder.appended(it.reels, appended) { reel -> reel.id }, isLoadingMore = false) }
                }
                is NetworkResult.Failure -> _state.update { it.copy(isLoadingMore = false) }
            }
        }
    }

    /**
     * The reel that just settled under the pager. Moves the post-room subscription with it —
     * leave the reel we are scrolling away from, join the one we land on — mirroring iOS
     * `ReelsViewModel.currentId`'s `didSet`.
     *
     * This is what makes the like counter live at all for the reels thread: `getReels` ranks by
     * affinity and happily serves reels authored by people the viewer does NOT follow, and the
     * gateway broadcasts `post:liked`/`post:unliked` to the author's + friends' feed rooms **and**
     * to `ROOMS.post` — a room whose own doc comment names the "reel viewer" as its intended
     * occupant. Without joining, a non-friend's reel never receives a single like event.
     *
     * Idempotent, and safe to call on every settle: re-passing the same id is a no-op, and a blank
     * or absent id (an empty thread, a page index past the end) simply leaves the current room
     * without joining another.
     *
     * It also drives the dwell session: the reel we scroll away from is ended (a
     * qualified view — dwelt ≥ [EngagementSessions.MIN_DWELL_MS] — records its
     * duration), and the reel we land on begins a fresh one. Passing `null` (the
     * pager left, or ran past the end) therefore also closes the last session, so
     * a screen-dispose that calls `setCurrentReel(null)` needs no separate path.
     */
    fun setCurrentReel(reelId: String?) {
        val next = reelId?.takeIf { it.isNotBlank() }
        if (next == currentReelId) return
        currentReelId?.let { socialSocket.leavePostRoom(it) }
        endReelSession()
        currentReelId = next
        next?.let {
            socialSocket.joinPostRoom(it)
            sessions = sessions.begin(
                EngagementSurface.REELS,
                it,
                clock.nowMillis(),
                consentGranted = privacyPreferencesStore.preferences.value.allowAnalytics,
            )
        }
    }

    private fun endReelSession() {
        val (next, view) = sessions.end(EngagementSurface.REELS, clock.nowMillis())
        sessions = next
        view?.let { recordDwellView(it) }
    }

    /**
     * Best-effort dwell-aware view record (`posts/{id}/view` with its measured
     * duration) — the reels surface has no other view metric today, so this is
     * purely additive. Fire-and-forget, matching the feed/detail view records:
     * a failure is analytics the reader should never see fail.
     */
    private fun recordDwellView(view: QualifiedView) {
        viewModelScope.launch {
            try {
                postRepository.viewPost(view.postId, view.dwellMs.toInt())
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // best-effort — matches the feed/detail `try?` view records
            }
        }
    }

    /** Leaves the post room the pager was sitting in, so a closed viewer stops receiving its events. */
    override fun onCleared() {
        currentReelId?.let { socialSocket.leavePostRoom(it) }
        currentReelId = null
        super.onCleared()
    }

    /**
     * Live like state for any reel in the thread. `likesCount` is the gateway's ABSOLUTE count
     * after the mutation, so applying it heals whatever drift [toggleLike]'s optimistic arithmetic
     * left behind. `isLiked` only moves when the event carries the viewer's own id — someone
     * else's like changes the count, never the heart (the `mine` convention already established by
     * `PostDetailViewModel` and `FeedViewModel`).
     */
    private fun observeRealtime() {
        viewModelScope.launch {
            socialSocket.postLiked.collect { event ->
                applyLiveLike(event.postId, event.likesCount, mine(event.userId, liked = true))
            }
        }
        viewModelScope.launch {
            socialSocket.postUnliked.collect { event ->
                applyLiveLike(event.postId, event.likesCount, mine(event.userId, liked = false))
            }
        }
        viewModelScope.launch {
            // Un reel supprime en direct quitte le pager (cote iOS : `post:deleted` retire la page).
            socialSocket.postDeleted.collect { event ->
                _state.update { state -> state.copy(reels = state.reels.filter { it.id != event.postId }) }
            }
        }
        viewModelScope.launch {
            // `post:bookmarked` is a PERSONAL event — the gateway only ever broadcasts it to
            // the acting user's own room, so unlike likes there is no `mine` check: it always
            // reconciles [toggleBookmark]'s optimistic arithmetic to the gateway's ABSOLUTE
            // count, healing any drift (a second device, a racing tap).
            socialSocket.postBookmarked.collect { event ->
                updateReel(event.postId) {
                    it.copy(isBookmarked = event.bookmarked, bookmarkCount = event.bookmarkCount.coerceAtLeast(0))
                }
            }
        }
        viewModelScope.launch {
            // #16541 — l'auteur ou la modération a fermé (ou rouvert) les commentaires : `post:updated` porte le post entier.
            try {
                socialSocket.postUpdated.collect { event ->
                    updateReel(event.post.id) { it.copy(commentsDisabled = event.post.commentsDisabled, commentsClosed = event.post.commentsClosed) }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                Unit
            }
        }
    }

    private fun mine(actorId: String, liked: Boolean): Boolean? =
        if (actorId == sessionRepository.currentUserId) liked else null

    private fun applyLiveLike(reelId: String, likeCount: Int, liked: Boolean?) {
        updateReel(reelId) {
            it.copy(likeCount = likeCount.coerceAtLeast(0), isLiked = liked ?: it.isLiked)
        }
    }

    /**
     * Like optimiste : bascule locale immediate sur la projection [ReelPresentation], puis
     * routee vers [PostRepository.toggleLike] pour que le geste soit durable (outbox
     * [me.meeshy.sdk.outbox.OutboxLanes.SOCIAL], rejoue a la reconnexion) et que le cache du
     * feed reste la seule source de l'etat. Un reel absent du cache du feed (thread d'affinite pur) part par
     * l'etat explicite [PostRepository.setLiked] : la meme file durable, jamais un appel direct qu'une coupure perdrait
     * et qu'une relecture ne verrait pas en file (#22635).
     */
    fun toggleLike(reelId: String) {
        val before = _state.value.reels.firstOrNull { it.id == reelId } ?: return
        updateReel(reelId) {
            it.copy(
                isLiked = !before.isLiked,
                likeCount = (before.likeCount + if (before.isLiked) -1 else 1).coerceAtLeast(0),
            )
        }
        viewModelScope.launch {
            if (postRepository.toggleLike(reelId)) return@launch
            postRepository.setLiked(reelId, !before.isLiked)
        }
    }

    /**
     * Le choix d'un émoji dans la palette du cœur d'un réel : le cœur garde son bascule optimiste
     * ([toggleLike], `heartInFlight` côté iOS), tout autre émoji est additif et sans état local.
     */
    fun react(reelId: String, pick: PostReactionPick) {
        when (pick) {
            PostReactionPick.Heart -> toggleLike(reelId)
            is PostReactionPick.Other -> viewModelScope.launch {
                emojiUsageStore.record(pick.emoji)
                postRepository.react(reelId, pick.emoji)
            }
        }
    }

    /**
     * Bookmark optimiste : bascule locale immediate sur la projection [ReelPresentation], puis
     * routee vers [PostRepository.toggleBookmark] pour que le geste soit durable (outbox
     * [me.meeshy.sdk.outbox.OutboxLanes.SOCIAL], rejoue a la reconnexion) et que le cache du
     * feed reste la seule source de l'etat. Repli sur l'appel direct + rollback local
     * uniquement quand le reel n'est pas dans le cache du feed (thread d'affinite pur).
     */
    fun toggleBookmark(reelId: String) {
        val before = _state.value.reels.firstOrNull { it.id == reelId } ?: return
        updateReel(reelId) {
            it.copy(
                isBookmarked = !before.isBookmarked,
                bookmarkCount = (before.bookmarkCount + if (before.isBookmarked) -1 else 1).coerceAtLeast(0),
            )
        }
        viewModelScope.launch {
            val queued = postRepository.toggleBookmark(reelId)
            if (queued) return@launch
            val result = if (before.isBookmarked) {
                postRepository.removeBookmark(reelId)
            } else {
                postRepository.bookmark(reelId)
            }
            if (result is NetworkResult.Failure) {
                updateReel(reelId) { it.copy(isBookmarked = before.isBookmarked, bookmarkCount = before.bookmarkCount) }
            }
        }
    }

    /**
     * Repost simple, EN RÉEL et vers l'original quand ce réel en republie un autre (iOS `ReelsViewModel.repost`,
     * #14443, #14456) : compteur et marque au geste, confirmés ou rendus, et l'issue dite. Un second geste pendant
     * l'envoi n'envoie rien.
     */
    fun repost(reelId: String) {
        val before = _state.value.reels.firstOrNull { it.id == reelId } ?: return
        sendRepost(before, RepostCommand.of(reelId, before.repostOf, quote = false, commentary = null, cardType = PostType.REEL.name))
    }

    /**
     * « Citer » depuis le rail (iOS `QuoteComposerCover` monté par le lecteur, #15869) : le compositeur s'ouvre sur la
     * carte de la RACINE quand ce réel en republie un autre. Rien ne part avant [submitQuote].
     */
    fun beginQuote(reelId: String) {
        val reel = _state.value.reels.firstOrNull { it.id == reelId } ?: return
        _state.update { it.copy(quoteComposer = QuoteComposerState.quoting(reel.id, reel.authorName, reel.caption, reel.repostOf, sessionRepository.currentUser.value)) }
    }

    fun onQuoteTextChange(text: String) {
        _state.update { s -> s.quoteComposer?.let { s.copy(quoteComposer = it.copy(text = text)) } ?: s }
    }

    fun cancelQuote() {
        _state.update { it.copy(quoteComposer = null) }
    }

    /** La citation part EN RÉEL vers la racine, avec son commentaire ; le compteur et la marque bougent comme un repost. */
    fun submitQuote() {
        val composer = _state.value.quoteComposer ?: return
        _state.update { it.copy(quoteComposer = null) }
        val before = _state.value.reels.firstOrNull { it.id == composer.postId } ?: return
        sendRepost(
            before,
            RepostCommand.of(before.id, before.repostOf, quote = true, commentary = composer.text, cardType = PostType.REEL.name),
        )
    }

    private fun sendRepost(before: ReelPresentation, command: RepostCommand) {
        val reelId = before.id
        if (!repostsInFlight.add(reelId)) return
        updateReel(reelId) { it.copy(repostCount = it.repostCount + 1, isReposted = true) }
        viewModelScope.launch {
            val refused = try {
                postRepository.repost(
                    command.targetId,
                    targetType = command.targetType,
                    content = command.content,
                    isQuote = command.isQuote,
                ) is NetworkResult.Failure
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                true
            }
            repostsInFlight.remove(reelId)
            if (refused) {
                updateReel(reelId) {
                    it.copy(repostCount = (it.repostCount - 1).coerceAtLeast(0), isReposted = before.isReposted)
                }
                toast(R.string.reels_toast_repost_failed, FeedbackKind.Error)
            } else {
                toast(R.string.reels_toast_reposted, FeedbackKind.Success)
            }
        }
    }

    private val repostsInFlight = mutableSetOf<String>()

    private fun updateReel(reelId: String, transform: (ReelPresentation) -> ReelPresentation) {
        _state.update { state ->
            state.copy(reels = state.reels.map { if (it.id == reelId) transform(it) else it })
        }
    }

    /** Le reel est celui de l'utilisateur connecté : son menu propose épingler et supprimer, jamais signaler. */
    fun isOwn(reel: ReelPresentation): Boolean =
        reel.authorId != null && reel.authorId == sessionRepository.currentUserId

    /** Suppression optimiste : le reel quitte le pager aussitôt, et revient à sa place si le serveur refuse. */
    fun delete(reelId: String) = withdraw(
        reelId,
        onSettled = { deleted ->
            if (deleted) toast(R.string.reels_toast_deleted, FeedbackKind.Success) else toast(R.string.reels_toast_delete_failed, FeedbackKind.Error)
        },
    ) { postRepository.delete(reelId) }

    private fun withdraw(reelId: String, onSettled: (applied: Boolean) -> Unit, send: suspend () -> NetworkResult<Unit>) {
        val index = _state.value.reels.indexOfFirst { it.id == reelId }
        if (index < 0) return
        val removed = _state.value.reels[index]
        _state.update { it.copy(reels = it.reels.filterNot { reel -> reel.id == reelId }) }
        viewModelScope.launch {
            val applied = send() is NetworkResult.Success
            if (!applied) {
                _state.update { state ->
                    if (state.reels.any { it.id == reelId }) state
                    else state.copy(reels = state.reels.toMutableList().apply { add(index.coerceAtMost(size), removed) })
                }
            }
            onSettled(applied)
        }
    }

    /** L'audience du réel, telle que la modération vient de l'écrire, sinon telle que servie ; `null` : rien à changer ici. */
    fun visibility(reel: ReelPresentation): String? = moderation?.let { it.visibilities.value[reel.id]?.wire ?: reel.visibility }

    /** « Visibilité… » (#26974) : rendu privé, le réel quitte le pager ; un refus l'y remet et se dit. */
    fun changeVisibility(reelId: String, level: StoryVisibility, reason: PublicationVisibilityModeration.Reason.Accepted) {
        val repository = moderation ?: return
        val said = { applied: Boolean ->
            toast(publicationVisibilityMessage(reason, applied), if (applied) FeedbackKind.Success else FeedbackKind.Error)
        }
        if (level == StoryVisibility.PRIVATE) {
            withdraw(reelId, said) {
                repository.setVisibility(reelId, level, reason).also { if (it is NetworkResult.Success) postRepository.applyDeletion(reelId) }
            }
            return
        }
        viewModelScope.launch { said(repository.setVisibility(reelId, level, reason) is NetworkResult.Success) }
    }

    fun pin(reelId: String) {
        viewModelScope.launch {
            when (postRepository.pinPost(reelId)) {
                is NetworkResult.Success -> toast(R.string.reels_toast_pinned, FeedbackKind.Success)
                is NetworkResult.Failure -> toast(R.string.reels_toast_pin_failed, FeedbackKind.Error)
            }
        }
    }

    /** Le rôle de plateforme du lecteur : la modération ferme les commentaires d'un réel d'autrui (#16541). */
    val viewerRole: String? get() = sessionRepository.currentUser.value?.role

    /** L'hôte sait fermer ou rouvrir les commentaires : sans le dépôt, l'entrée du menu n'existe pas. */
    val canToggleComments: Boolean get() = commentSettings != null

    /**
     * #16541 — ferme ou rouvre les commentaires du réel : la page bascule avant le réseau (le menu, le composeur de la
     * feuille), la passerelle dit l'état appliqué, un refus le remet — sauf si une diffusion a dit autre chose entre-temps.
     */
    fun toggleComments(reelId: String) {
        val settings = commentSettings ?: return
        val before = _state.value.reels.firstOrNull { it.id == reelId }?.commentsDisabled ?: return
        val target = !before
        updateReel(reelId) { it.withCommentsDisabled(target) }
        viewModelScope.launch {
            val result = try {
                settings.setCommentsDisabled(reelId, target)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
            if (result is NetworkResult.Success) {
                updateReel(reelId) { it.withCommentsDisabled(result.data) }
            } else {
                updateReel(reelId) { it.withCommentsDisabled(PostCommentSettings.rolledBack(it.commentsDisabled, target, before)) }
                toast(FeedR.string.feed_comment_settings_failed, FeedbackKind.Error)
            }
        }
    }

    /** Un commentaire parti depuis la feuille : le compteur du rail gagne 1 aussitôt (iOS `onCommentSent`). */
    fun commentSent(reelId: String) = updateReel(reelId) { it.copy(commentCount = it.commentCount + 1) }

    /** Signalement : le motif choisi dans le dialogue, « inapproprié » par défaut comme sur iOS (`reportPost`). */
    fun report(reelId: String, reason: ReportReason = ReportReason.INAPPROPRIATE) {
        viewModelScope.launch {
            when (reportRepository.reportPost(reelId, reason, details = null)) {
                is NetworkResult.Success -> toast(R.string.reels_toast_reported, FeedbackKind.Success)
                else -> toast(R.string.reels_toast_report_failed, FeedbackKind.Error)
            }
        }
    }

    private fun toast(messageRes: Int, kind: FeedbackKind) {
        toastChannel.trySend(FeedbackToastRequest(messageRes, kind))
    }
}
