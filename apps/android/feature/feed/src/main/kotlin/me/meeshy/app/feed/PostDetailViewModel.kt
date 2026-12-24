package me.meeshy.app.feed

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.work.WorkManager
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.lang.followingTranslationDisplay
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ContentFetchFailure
import me.meeshy.sdk.model.EngagementSessions
import me.meeshy.sdk.model.navigation.PostDetailLanding
import me.meeshy.sdk.model.EngagementSurface
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.PostTranslationMerge
import me.meeshy.sdk.model.PostUpdateMerge
import me.meeshy.sdk.model.PublicationViewersAccess
import me.meeshy.sdk.model.QualifiedView
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.model.report.ReportReason
import me.meeshy.sdk.report.ReportRepository
import me.meeshy.sdk.net.toContentFetchFailure
import me.meeshy.sdk.outbox.OutboxFlushWorker
import me.meeshy.sdk.post.PostCommentSettingsRepository
import me.meeshy.sdk.post.PostRepository
import me.meeshy.sdk.model.PostCommentSettings
import me.meeshy.sdk.privacy.PrivacyPreferencesStore
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.SocialSocketManager
import me.meeshy.ui.component.bubble.LanguageChip
import me.meeshy.ui.component.bubble.LanguageFlagTapResolver
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import me.meeshy.sdk.model.EmojiCatalog
import me.meeshy.sdk.model.PostReactionPick
import me.meeshy.sdk.reaction.EmojiUsageStore
import me.meeshy.sdk.reaction.InMemoryEmojiUsageStore
import javax.inject.Inject

/** Effets ponctuels du detail d'un post. */
sealed interface PostDetailEffect {
    /** Le post n'existe plus (supprime) : quitter l'ecran. */
    data object Close : PostDetailEffect
}

/**
 * A single post opened full-screen from the feed — the Android take on iOS `PostDetailView`.
 * Fetches the post by id, projects it through the shared [FeedPostBuilder] so the Prisme
 * language resolution matches the feed exactly, and lets the reader switch the displayed
 * language via the same per-post flag-tap rule the feed uses (SSOT with the chat bubble).
 *
 * Cache-first (#14467): the detail paints at once from what the device already knows of the post
 * ([PostRepository.knownPost] — the feed card, the last detail read, the feed kept on disk), then
 * revalidates in silence; only an empty cache shows a skeleton, then the absence screen on failure.
 * A blank id (a malformed route) is surfaced as not-found rather than an endless spinner.
 *
 * The comment thread itself lives in [PostCommentsViewModel]; this VM only owns the header,
 * whose comment-count badge is kept honest by the same realtime room — a live
 * `comment:added`/`comment:deleted` for this post resyncs the badge to the server-authoritative
 * count the event carries (mirror of iOS `PostDetailViewModel` `commentAdded`/`commentDeleted`).
 */
data class PostDetailUiState(
    val post: FeedPostPresentation? = null,
    val isLoading: Boolean = false,
    val isRefreshing: Boolean = false,
    val showSkeleton: Boolean = false,
    val notFound: Boolean = false,
    val errorMessage: String? = null,
    /** Cause typee de l'echec du chargement (null = aucun echec) ; pilote [PostAbsenceReason]. */
    val loadFailure: ContentFetchFailure? = null,
    val translatingLanguages: Set<String> = emptySet(),
    /** Le lecteur peut ouvrir la liste de qui a vu ce contenu (iOS `PublicationViewersAccess`). */
    val canListViewers: Boolean = false,
    /**
     * The quote-repost composer currently open (the reader chose "Quote"), or `null` when
     * dismissed. Shares the [QuoteComposerState] value model with the feed so the sheet renders
     * identically. Mirror of iOS `PostDetailView`'s quote path — one better than iOS, which
     * offers only a content-less quote here (see [submitQuote]).
     */
    val quoteComposer: QuoteComposerState? = null,
    /**
     * "This post is reposted": served by the gateway, or set the instant the reader taps repost/quote
     * so the action reflects instantly, reverted on failure. Mirror of iOS `isPostReposted`.
     */
    val isReposted: Boolean = false,
    /** A one-shot localized feedback of a repost (« Repartage » / « Erreur lors du repost »), cleared by [PostDetailViewModel.consumeNotice]. */
    val notice: FeedNotice? = null,
    /** The inline secondary translation under the post text (iOS `PostDetailSecondaryTranslationPanel`). */
    val secondaryTranslation: PostSecondaryTranslation? = null,
    /** The detail's flag strip (iOS `buildAvailableFlags`): without the language read, marking the secondary one. */
    val detailLanguageStrip: List<LanguageChip> = emptyList(),
)

@HiltViewModel
class PostDetailViewModel @Inject constructor(
    private val postRepository: PostRepository,
    private val sessionRepository: SessionRepository,
    private val socialSocket: SocialSocketManager,
    private val config: MeeshyConfig,
    private val clock: CacheClock,
    private val privacyPreferencesStore: PrivacyPreferencesStore,
    private val workManager: WorkManager,
    savedStateHandle: SavedStateHandle,
    private val emojiUsageStore: EmojiUsageStore = InMemoryEmojiUsageStore(),
    private val reports: ReportRepository? = null,
    private val commentSettings: PostCommentSettingsRepository? = null,
) : ViewModel() {

    private val _effects = Channel<PostDetailEffect>(Channel.BUFFERED)

    /** Les effets ponctuels du detail (aujourd'hui : quitter l'ecran apres la suppression du post). */
    val effects: Flow<PostDetailEffect> = _effects.receiveAsFlow()

    private val postId: String = savedStateHandle[POST_ID_ARG] ?: ""

    /** Où le détail atterrit (commentaires ouverts, commentaire visé) : lu une fois, depuis la route (#14523). */
    val landing: PostDetailLanding = PostDetailLanding.from(
        savedStateHandle[SHOW_COMMENTS_ARG],
        savedStateHandle[COMMENT_ID_ARG],
        savedStateHandle[PARENT_COMMENT_ID_ARG],
    )

    /** Les émojis de la palette : les mêmes, dans le même ordre que messages et stories (récents d'abord). */
    val quickEmojis: StateFlow<List<String>> = emojiUsageStore.usage
        .map { emojiUsageStore.top(EmojiCatalog.defaultQuickReactions.size) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emojiUsageStore.top(EmojiCatalog.defaultQuickReactions.size))


    /**
     * Dwell bookkeeping for the post-detail surface. Held outside [_state] because it is an
     * analytics cursor, not something the UI renders (the same placement as
     * [me.meeshy.app.reels.ReelsViewModel.sessions]). The pure [EngagementSessions] machine owns
     * the *how* (monotonic dwell, qualification); this ViewModel owns the *when* — begin the moment
     * the detail opens, end when the screen leaves ([endDwellSession], driven by the screen's
     * `onDispose`) — and where the qualified view is reported.
     *
     * This is the port of iOS `PostDetailView`'s `.trackEngagement(surface: .detail)` modifier,
     * which runs *alongside* the immediate `viewPost` impression ([recordView]) rather than
     * replacing it: the impression counts the open, the dwell enriches it. Both land on the same
     * `posts/{id}/view` endpoint, and the gateway keeps them from double-counting — `creditPostView`
     * is a `(postId, userId)` singleton that increments `viewCount` once (the impression) and only
     * ever raises the stored dwell `duration` to the max it has seen (the enrichment).
     */
    private var sessions = EngagementSessions()

    private val rawPost = MutableStateFlow<ApiPost?>(null)
    private val activeCode = MutableStateFlow<String?>(null)
    private val status = MutableStateFlow(PostDetailStatus())

    /**
     * The post-detail realtime room's live overlay — server-authoritative comment count / like
     * count / viewer-own like state carried by the most recently received room event, or `null`
     * per-field when the header should reflect the fetched post's own value. A successful fetch
     * resets the whole overlay so fresh server truth always wins over a stale live value.
     */
    private data class LiveOverlay(
        val commentCount: Int? = null,
        val likeCount: Int? = null,
        val isLiked: Boolean? = null,
        val bookmarkCount: Int? = null,
        val isBookmarked: Boolean? = null,
    )
    private val liveOverlay = MutableStateFlow(LiveOverlay())

    private val _state = MutableStateFlow(PostDetailUiState())
    val state: StateFlow<PostDetailUiState> = _state.asStateFlow()

    init {
        viewModelScope.launch {
            combine(rawPost, sessionRepository.currentUser.followingTranslationDisplay(), activeCode, status, liveOverlay) {
                post, user, active, st, overlay ->
                project(post, user, active, st, overlay)
            }.collect { projected -> _state.value = projected }
        }
        observeRealtime()
        loadInitial()
        recordView()
        beginDwell()
    }

    /**
     * Opens the dwell session for this detail-view the moment the screen appears — the clock starts
     * now, and [endDwellSession] closes it when the reader leaves. A blank route [postId] opens
     * nothing (there is no post to attribute the dwell to). Runs right after the immediate
     * [recordView] impression, mirroring iOS `PostDetailView`'s `.trackEngagement(.detail)` sitting
     * beside its `.task` view record.
     *
     * Gated on the reader's `allowAnalytics` privacy toggle: with analytics consent
     * withheld no dwell session opens, so [endDwellSession] later enriches nothing —
     * the faithful port of iOS `EngagementTracker.begin`'s `guard consentProvider()`.
     * The [recordView] impression above stays un-gated: it is a deduplicated
     * view-count credit, not analytics telemetry (iOS fires `viewPost` regardless).
     */
    private fun beginDwell() {
        if (postId.isBlank()) return
        sessions = sessions.begin(
            EngagementSurface.DETAIL,
            postId,
            clock.nowMillis(),
            consentGranted = privacyPreferencesStore.preferences.value.allowAnalytics,
        )
    }

    /**
     * Closes the dwell session and, when it qualified (on-surface time ≥
     * [EngagementSessions.MIN_DWELL_MS]), records the measured dwell against this post. Driven by
     * the screen's `onDispose` so it runs while [viewModelScope] is still alive — the same seam
     * [me.meeshy.app.reels.ReelsScreen] uses via `setCurrentReel(null)`. Idempotent: a second call
     * (e.g. a later `onCleared`) finds no open session and records nothing. A sub-threshold glance
     * is dropped, so a reader who taps a post and immediately backs out never enriches its dwell.
     */
    fun endDwellSession() {
        val (next, view) = sessions.end(EngagementSurface.DETAIL, clock.nowMillis())
        sessions = next
        view?.let { recordDwellView(it) }
    }

    /**
     * Best-effort dwell enrichment for this post's existing view: `posts/{id}/view` with the
     * measured [QualifiedView.dwellMs]. The gateway's `creditPostView` is a `(postId, userId)`
     * singleton, so this never re-increments the view count already booked by [recordView] — it
     * only raises the stored dwell `duration` (the reco/monetisation watch-time signal) to its max.
     * Fire-and-forget, matching the [recordView] impression: a failure is analytics the reader
     * should never see fail.
     */
    private fun recordDwellView(view: QualifiedView) {
        viewModelScope.launch {
            try {
                postRepository.viewPost(view.postId, view.dwellMs.toInt())
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // best-effort — matches the impression view record
            }
        }
    }

    /**
     * Fire-and-forget view record for this post, fired once per detail-view session
     * regardless of whether the post fetch itself succeeds — mirror of iOS `PostDetailView`'s
     * `.task { try? await PostService.shared.viewPost(...) }`. A blank route [postId] never
     * hits the network; a failure is silently ignored (best-effort analytics, never something
     * the reader should see fail).
     */
    private fun recordView() {
        if (postId.isBlank()) return
        viewModelScope.launch {
            try {
                postRepository.viewPost(postId)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // best-effort — matches iOS `try?`
            }
        }
    }

    /**
     * The header's slice of the post-detail realtime room: joins [SocialSocketManager
     * .joinPostRoom] so live `comment:added`/`comment:deleted`/`post:liked`/`post:unliked` for
     * this post reach the client even when the viewer isn't otherwise implicitly subscribed via
     * a friend's feed room — resyncing the comment-count badge and like state/count to the
     * authoritative value each event carries (healing any drift from the thread VM's optimistic
     * arithmetic). A blank route [postId] never subscribes, and events for any other post are
     * ignored. Mirror of iOS `PostDetailViewModel` + `SocialSocketManager.joinPostRoom`.
     */
    private fun observeRealtime() {
        if (postId.isBlank()) return
        socialSocket.joinPostRoom(postId)
        viewModelScope.launch {
            socialSocket.commentAdded.collect { event ->
                if (event.postId == postId) liveOverlay.update { it.copy(commentCount = event.commentCount) }
            }
        }
        viewModelScope.launch {
            socialSocket.commentDeleted.collect { event ->
                if (event.postId == postId) liveOverlay.update { it.copy(commentCount = event.commentCount) }
            }
        }
        viewModelScope.launch {
            socialSocket.postLiked.collect { event ->
                if (event.postId != postId) return@collect
                val mine = if (event.userId == currentUserId()) true else null
                liveOverlay.update { it.copy(likeCount = event.likesCount, isLiked = mine ?: it.isLiked) }
            }
        }
        viewModelScope.launch {
            socialSocket.postUnliked.collect { event ->
                if (event.postId != postId) return@collect
                val mine = if (event.userId == currentUserId()) false else null
                liveOverlay.update { it.copy(likeCount = event.likesCount, isLiked = mine ?: it.isLiked) }
            }
        }
        observeEditsAndReconnection()
    }

    /**
     * The rest of the room (iOS `subscribeToSocket`): the author's edit and a finished translation
     * fold onto the open post in place, and every RECONNECTION joins the room again and reads the post
     * again — the events emitted during the cut are lost. Each listener swallows its own failure.
     */
    private fun observeEditsAndReconnection() {
        listen(socialSocket.postUpdated) { event ->
            if (event.post.id == postId) {
                rawPost.update { current -> current?.let { PostUpdateMerge.merge(it, event.post) ?: it } }
            }
        }
        listen(socialSocket.postTranslationUpdated) { event ->
            if (event.postId == postId) {
                rawPost.update { current ->
                    current?.let { PostTranslationMerge.mergeTranslation(it, event.language, event.translation) ?: it }
                }
            }
        }
        listen(socialSocket.reconnected) {
            socialSocket.joinPostRoom(postId)
            load(silentWhenShown = true)
        }
    }

    private fun <T> listen(flow: Flow<T>, onEach: suspend (T) -> Unit) {
        viewModelScope.launch {
            try {
                flow.collect { value ->
                    try {
                        onEach(value)
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        // best-effort — the next event or the next reconnection heals it
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // a flow that cannot be collected is simply not listened to
            }
        }
    }

    /** Leaves the post-detail realtime room this VM joined in [observeRealtime]. */
    override fun onCleared() {
        if (postId.isNotBlank()) socialSocket.leavePostRoom(postId)
        super.onCleared()
    }

    private fun currentUserId(): String? = sessionRepository.currentUser.value?.id

    /**
     * First load. Guarded so a re-entrant call while a fetch is in flight or after the post
     * has already loaded is a no-op — [refresh] forces a reload. A blank [postId] (a malformed
     * route) is surfaced as not-found and never hits the network.
     *
     * The post the device already knows is shown before the network answers, and that
     * revalidation stays silent: offline, the reader keeps the known post with no error.
     */
    fun loadInitial() {
        if (postId.isBlank()) {
            status.update { it.copy(notFound = true) }
            return
        }
        if (status.value.isLoading || status.value.hasLoaded) return
        status.update { it.copy(isLoading = true, error = null, failure = null) }
        viewModelScope.launch {
            val known = try {
                postRepository.knownPost(postId)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
            if (known != null && rawPost.value == null) rawPost.value = known
            load(silentWhenShown = true)
        }
    }

    /** « Reessayer » de l'ecran d'echec : rejoue le chargement initial sans quitter le detail. */
    fun retryLoad() {
        if (postId.isBlank() || status.value.isLoading) return
        status.update { it.copy(isLoading = true, error = null, failure = null) }
        fetch()
    }

    /** Pull-to-refresh: re-fetch the post, keeping the current one visible meanwhile. */
    fun refresh() {
        if (postId.isBlank()) return
        status.update { it.copy(isRefreshing = true, error = null) }
        fetch()
    }

    private fun fetch() {
        viewModelScope.launch { load(silentWhenShown = false) }
    }

    /**
     * Reads the post from the gateway. With [silentWhenShown], a failure while a post is already
     * on screen keeps it there and reports nothing — the background revalidation of a cache-first
     * open; the absence screen stays reserved for an empty cache.
     */
    private suspend fun load(silentWhenShown: Boolean) {
        val outcome: Pair<String?, ContentFetchFailure>? = try {
            when (val result = postRepository.getPost(postId)) {
                is NetworkResult.Success -> {
                    rawPost.value = result.data
                    liveOverlay.value = LiveOverlay()
                    null
                }
                is NetworkResult.Failure -> result.error.message to result.error.toContentFetchFailure()
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            e.message to e.toContentFetchFailure()
        }
        val silenced = outcome != null && silentWhenShown && rawPost.value != null
        status.update {
            when {
                outcome == null ->
                    it.copy(isLoading = false, isRefreshing = false, hasLoaded = true, error = null, failure = null)
                silenced -> it.copy(isLoading = false, isRefreshing = false)
                else -> it.copy(isLoading = false, isRefreshing = false, error = outcome.first, failure = outcome.second)
            }
        }
    }

    /**
     * Tap on the post's Prisme language-flag chip: switch the displayed language, revert to
     * the default resolution when the chip is already active, or translate a configured-but-absent
     * language on demand and switch to it once it lands. Inert until the post has loaded. The pure
     * [LanguageFlagTapResolver] owns the decision — one rule shared with the feed and chat.
     */
    fun onFlagTap(code: String) {
        val post = rawPost.value ?: return
        val preferences: LanguageResolver.ContentLanguagePreferences =
            sessionRepository.currentUser.value ?: EmptyContentPreferences
        val result = LanguageFlagTapResolver.resolve(
            tappedCode = code,
            activeCode = FeedPostBuilder.resolveActiveCode(post, preferences, activeCode.value),
            originalLanguage = post.originalLanguage,
            translations = post.translations.toTranslationRows(),
        )
        when (result) {
            is LanguageFlagTapResolver.Result.Activate -> activateFromFlag(post, result.code)
            LanguageFlagTapResolver.Result.Revert -> {
                activeCode.value = null
                status.update { it.copy(secondaryCode = null) }
            }
            is LanguageFlagTapResolver.Result.RequestTranslation ->
                requestOnDemandTranslation(result.targetLanguage)
            LanguageFlagTapResolver.Result.None -> Unit
        }
    }

    /**
     * iOS `PostDetailView.handleFlagTap`: the original language becomes the displayed text; any
     * other translation opens (or closes, on a second tap) the inline secondary panel under the
     * unchanged text, so two languages can be read side by side.
     */
    private fun activateFromFlag(post: ApiPost, code: String) {
        val original = post.originalLanguage?.trim()?.lowercase()
        if (code == original) {
            activeCode.value = code
            status.update { it.copy(secondaryCode = null) }
            return
        }
        status.update { it.copy(secondaryCode = if (it.secondaryCode == code) null else code) }
    }

    /**
     * Pick in the language explorer sheet (iOS `PostTranslationSheet.onSelectLanguage`): the chosen
     * language becomes the displayed text and closes the secondary panel — a pick never toggles
     * back to the default, unlike a flag chip. A language the post has no content for is
     * translated on demand and displayed once it lands.
     */
    fun onLanguageSelected(code: String) {
        val post = rawPost.value ?: return
        val preferences: LanguageResolver.ContentLanguagePreferences =
            sessionRepository.currentUser.value ?: EmptyContentPreferences
        val result = LanguageFlagTapResolver.resolve(
            tappedCode = code,
            activeCode = FeedPostBuilder.resolveActiveCode(post, preferences, activeCode.value),
            originalLanguage = post.originalLanguage,
            translations = post.translations.toTranslationRows(),
        )
        when (result) {
            is LanguageFlagTapResolver.Result.Activate -> {
                activeCode.value = result.code
                status.update { it.copy(secondaryCode = null) }
            }
            is LanguageFlagTapResolver.Result.RequestTranslation ->
                requestOnDemandTranslation(result.targetLanguage)
            LanguageFlagTapResolver.Result.Revert, LanguageFlagTapResolver.Result.None -> Unit
        }
    }

    /**
     * Tap on the detail's heart (iOS `PostDetailView+Heart`): flips the like and its count
     * instantly through the live overlay, then hands the mutation to the durable outbox via
     * [PostRepository.setLiked] — which works even when the post is absent from the feed cache
     * (opened from a link or a notification) — and schedules the flush. A failed enqueue
     * reverts the flip. Inert until the post has loaded.
     */
    fun toggleLike() {
        val shown = _state.value.post ?: return
        val liked = !shown.isLiked
        val previous = liveOverlay.value
        liveOverlay.update {
            it.copy(isLiked = liked, likeCount = (shown.likeCount + if (liked) 1 else -1).coerceAtLeast(0))
        }
        sendEngagement(revertTo = previous) { postRepository.setLiked(shown.id, liked) }
    }

    /**
     * Le choix d'un émoji dans la palette du cœur. Le cœur garde [toggleLike] — lui seul porte
     * « aimé » et le compteur. Tout autre émoji est ADDITIF : envoyé tel quel, sans état local à
     * réconcilier (iso `sendDetailReaction`), échec silencieux comme `try?` côté iOS.
     */
    fun react(pick: PostReactionPick) {
        val postId = _state.value.post?.id ?: return
        when (pick) {
            PostReactionPick.Heart -> toggleLike()
            is PostReactionPick.Other -> viewModelScope.launch {
                emojiUsageStore.record(pick.emoji)
                postRepository.react(postId, pick.emoji)
            }
        }
    }

    /** The bookmark analogue of [toggleLike]. */
    fun toggleBookmark() {
        val shown = _state.value.post ?: return
        val bookmarked = !shown.isBookmarked
        val previous = liveOverlay.value
        liveOverlay.update {
            it.copy(
                isBookmarked = bookmarked,
                bookmarkCount = (shown.bookmarkCount + if (bookmarked) 1 else -1).coerceAtLeast(0),
            )
        }
        status.update { it.copy(notice = if (bookmarked) FeedNotice.BOOKMARKED else FeedNotice.UNBOOKMARKED) }
        sendEngagement(revertTo = previous, failure = FeedNotice.BOOKMARK_FAILED) {
            postRepository.setBookmarked(shown.id, bookmarked)
        }
    }

    /** Epingle un de SES posts (menu « ... »), puis relit le post pour que `isPinned` remonte. */
    fun pin() {
        val shown = rawPost.value ?: return
        viewModelScope.launch {
            val done = attempt { postRepository.pinPost(shown.id) } is NetworkResult.Success
            status.update { it.copy(notice = if (done) FeedNotice.PINNED else FeedNotice.PIN_FAILED) }
            if (done) load(silentWhenShown = true)
        }
    }

    /**
     * #16541 — ferme ou rouvre les commentaires du post : le détail bascule avant le réseau (le menu, le composeur), la
     * passerelle dit l'état appliqué, un refus le remet — sauf si une diffusion a dit autre chose entre-temps.
     */
    fun toggleComments() {
        val shown = rawPost.value ?: return
        val settings = commentSettings ?: return
        val before = shown.commentsDisabled
        val target = !before
        rawPost.update { it?.copy(commentsDisabled = target) }
        viewModelScope.launch {
            when (val result = attempt { settings.setCommentsDisabled(shown.id, target) }) {
                is NetworkResult.Success -> rawPost.update { it?.copy(commentsDisabled = result.data) }
                else -> {
                    rawPost.update { row -> row?.let { it.copy(commentsDisabled = PostCommentSettings.rolledBack(it.commentsDisabled, target, before)) } }
                    status.update { it.copy(notice = FeedNotice.COMMENT_SETTINGS_FAILED) }
                }
            }
        }
    }

    /** Signale le post pour [reason] et dit l'issue. */
    fun report(reason: ReportReason) {
        val shown = rawPost.value ?: return
        val sender = reports ?: return
        viewModelScope.launch {
            val sent = attempt { sender.reportPost(shown.id, reason, details = null) } is NetworkResult.Success
            status.update { it.copy(notice = if (sent) FeedNotice.REPORTED else FeedNotice.REPORT_FAILED) }
        }
    }

    /** Supprime SON post ; l'ecran se ferme au succes, un refus le laisse en place et le dit. */
    fun delete() {
        val shown = rawPost.value ?: return
        viewModelScope.launch {
            if (attempt { postRepository.delete(shown.id) } is NetworkResult.Success) {
                try {
                    postRepository.refresh()
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    // the feed catches up on its next read
                }
                _effects.trySend(PostDetailEffect.Close)
            } else {
                status.update { it.copy(notice = FeedNotice.DELETE_FAILED) }
            }
        }
    }

    private suspend fun <T> attempt(call: suspend () -> NetworkResult<T>?): NetworkResult<T>? =
        try {
            call()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        }

    private fun sendEngagement(revertTo: LiveOverlay, failure: FeedNotice? = null, enqueue: suspend () -> Unit) {
        viewModelScope.launch {
            try {
                enqueue()
                workManager.enqueue(OutboxFlushWorker.buildRequest())
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                liveOverlay.value = revertTo
                if (failure != null) status.update { it.copy(notice = failure) }
            }
        }
    }

    /**
     * Simple repost (no commentary) of the open post. Routed through the tested [RepostCommand]
     * SSOT, which resolves the ROOT target when the open post is itself a repost — iOS's
     * `PostDetailView.toggleDetailRepost` reposts by the raw `postId` and so embeds an empty
     * share card when re-sharing a share; Android fixes that here. Inert until the post has
     * loaded (nothing to repost).
     */
    fun repost() {
        val post = rawPost.value ?: return
        sendRepost(RepostCommand.of(post.id, post.repostOf, quote = false, commentary = null, cardType = post.type))
    }

    /** The toast for [PostDetailUiState.notice] has been shown. */
    fun consumeNotice() {
        status.update { it.copy(notice = null) }
    }

    /**
     * Open the quote-repost composer for the open post — inert until it has loaded. Seeds a
     * [QuoteComposerState] with the source author and a trimmed content preview so the sheet
     * renders the embed. Mirror of the feed's `beginQuote`, scoped to the single open post.
     */
    fun beginQuote() {
        val post = rawPost.value ?: return
        status.update { it.copy(quoteComposer = QuoteComposerState.quoting(post, sessionRepository.currentUser.value)) }
    }

    fun onQuoteTextChange(text: String) {
        status.update { st -> st.quoteComposer?.let { st.copy(quoteComposer = it.copy(text = text)) } ?: st }
    }

    fun cancelQuote() {
        status.update { it.copy(quoteComposer = null) }
    }

    /**
     * Publish the quote: repost the ROOT of the open post carrying the trimmed commentary. A
     * blank/whitespace-only commentary degrades to a simple repost (surpasses iOS, which would
     * send `content = ""`). The sheet closes immediately (iOS dismisses immediately too); a
     * failure surfaces via [PostDetailUiState.errorMessage] and reverts the optimistic flag.
     */
    fun submitQuote() {
        val composer = status.value.quoteComposer ?: return
        val post = rawPost.value ?: return
        val command = RepostCommand.of(composer.postId, post.repostOf, quote = true, commentary = composer.text, cardType = post.type)
        status.update { it.copy(quoteComposer = null) }
        sendRepost(command)
    }

    /**
     * The open post counts the repost and marks itself at the gesture; the server confirms (« Repartage ») or refuses,
     * and the post takes back its state from before the gesture with « Erreur lors du repost » — never the raw
     * technical message. A second gesture while the first is in flight sends nothing (iOS `toggleDetailRepost`).
     */
    private fun sendRepost(command: RepostCommand) {
        val post = rawPost.value ?: return
        val before = status.value.reposts
        val begun = before.begun(post.id, post.repostCount ?: 0) ?: return
        status.update { it.copy(reposts = begun) }
        viewModelScope.launch {
            val confirmed = try {
                postRepository.repost(
                    command.targetId,
                    targetType = command.targetType,
                    content = command.content,
                    isQuote = command.isQuote,
                ) is NetworkResult.Success
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                false
            }
            status.update {
                if (confirmed) {
                    it.copy(reposts = it.reposts.confirmed(post.id), notice = FeedNotice.REPOSTED)
                } else {
                    it.copy(reposts = it.reposts.refused(post.id, before), notice = FeedNotice.REPOST_FAILED)
                }
            }
        }
    }

    /**
     * The viewer tapped a configured language the post has no content for yet: translate it on
     * demand, swap the freshly-merged post into [rawPost] (so the strip's translatable chip becomes
     * a live content chip), and point [activeCode] at it so the reader lands on the translation. A
     * failed or inert translation leaves the strip untouched to retry; a second tap while the request
     * is in flight is ignored via [PostDetailStatus.translating]. Mirror of the feed card's
     * `requestOnDemandTranslation`, scoped to the single open post.
     */
    private fun requestOnDemandTranslation(targetLanguage: String) {
        val post = rawPost.value ?: return
        if (targetLanguage in status.value.translating) return
        status.update { it.copy(translating = it.translating + targetLanguage) }
        viewModelScope.launch {
            try {
                val merged = postRepository.translatePost(post, targetLanguage)
                if (merged != null) {
                    rawPost.value = merged
                    activeCode.value = targetLanguage
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                status.update { it.copy(error = e.message) }
            } finally {
                status.update { it.copy(translating = it.translating - targetLanguage) }
            }
        }
    }

    private fun project(
        post: ApiPost?,
        user: MeeshyUser?,
        active: String?,
        st: PostDetailStatus,
        overlay: LiveOverlay,
    ): PostDetailUiState {
        val prefs: LanguageResolver.ContentLanguagePreferences = user ?: EmptyContentPreferences
        val projected = post?.let(st.reposts::applyTo)?.let {
            FeedPostBuilder.build(it, prefs, config.apiBaseUrl, activeLanguageCode = active, currentUserId = user?.id, viewerRole = user?.role)
        }?.let { presentation ->
            presentation.copy(
                commentCount = overlay.commentCount?.coerceAtLeast(0) ?: presentation.commentCount,
                likeCount = overlay.likeCount?.coerceAtLeast(0) ?: presentation.likeCount,
                isLiked = overlay.isLiked ?: presentation.isLiked,
                bookmarkCount = overlay.bookmarkCount?.coerceAtLeast(0) ?: presentation.bookmarkCount,
                isBookmarked = overlay.isBookmarked ?: presentation.isBookmarked,
            )
        }
        val showSkeleton = st.isLoading && post == null && !st.notFound && st.error == null
        val displayedCode = post?.let { FeedPostBuilder.resolveActiveCode(it, prefs, active) }
        return PostDetailUiState(
            post = projected,
            isLoading = st.isLoading,
            isRefreshing = st.isRefreshing,
            showSkeleton = showSkeleton,
            notFound = st.notFound,
            errorMessage = st.error,
            loadFailure = st.failure ?: if (st.notFound) ContentFetchFailure.NOT_FOUND else null,
            translatingLanguages = st.translating,
            canListViewers = post != null &&
                PublicationViewersAccess.mayList(post.type, projected?.isAuthor == true, user?.role),
            quoteComposer = st.quoteComposer,
            isReposted = projected?.isReposted == true,
            notice = st.notice,
            secondaryTranslation = post?.let { PostSecondaryTranslation.of(it, st.secondaryCode, displayedCode) },
            detailLanguageStrip = projected?.let {
                PostDetailLanguageStrip.of(it.languageStrip, displayedCode, post?.originalLanguage, st.secondaryCode)
            }.orEmpty(),
        )
    }

    companion object {
        const val POST_ID_ARG = PostDetailLanding.POST_ID_ARG
        const val SHOW_COMMENTS_ARG = PostDetailLanding.SHOW_COMMENTS_ARG
        const val COMMENT_ID_ARG = PostDetailLanding.COMMENT_ID_ARG
        const val PARENT_COMMENT_ID_ARG = PostDetailLanding.PARENT_COMMENT_ID_ARG
    }
}

private data class PostDetailStatus(
    val isLoading: Boolean = false,
    val isRefreshing: Boolean = false,
    val hasLoaded: Boolean = false,
    val notFound: Boolean = false,
    val error: String? = null,
    val failure: ContentFetchFailure? = null,
    val translating: Set<String> = emptySet(),
    val quoteComposer: QuoteComposerState? = null,
    val reposts: RepostMarks = RepostMarks(),
    val notice: FeedNotice? = null,
    val secondaryCode: String? = null,
)
