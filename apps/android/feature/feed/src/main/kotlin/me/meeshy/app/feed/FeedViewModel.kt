package me.meeshy.app.feed

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.work.WorkManager
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.lang.followingTranslationDisplay
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.getUserDisplayName
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.feed.FeedHeadHold
import me.meeshy.sdk.model.postTypeFromWire
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.model.contentcard.FeedFocus
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.network.InMemoryNetworkMonitor
import me.meeshy.sdk.network.NetworkMonitor
import me.meeshy.sdk.outbox.OutboxFlushWorker
import me.meeshy.sdk.model.analytics.ContentSurface
import me.meeshy.sdk.model.analytics.ImpressionSource
import me.meeshy.sdk.post.FeedEngagementRepository
import me.meeshy.sdk.post.ImpressionBatcher
import me.meeshy.sdk.post.PostCommentSettingsRepository
import me.meeshy.sdk.post.PostRepository
import me.meeshy.sdk.post.writeMediaCaptionTranslationsTo
import me.meeshy.sdk.post.writePostTranslationsTo
import me.meeshy.sdk.post.writePostReactionsTo
import me.meeshy.sdk.post.writePostUpdatesTo
import me.meeshy.sdk.publication.PublicationOutbox
import me.meeshy.sdk.report.ReportRepository
import me.meeshy.sdk.model.report.ReportReason
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.SocialSocketManager
import me.meeshy.ui.component.bubble.LanguageFlagTapResolver
import javax.inject.Inject

data class FeedUiState(
    val posts: List<FeedPostPresentation> = emptyList(),
    val isSyncing: Boolean = false,
    val showSkeleton: Boolean = false,
    /**
     * The feed could not load and has nothing to show: the screen draws the error state
     * (« Impossible de charger le fil » + Réessayer, iOS FeedView) instead of the empty one.
     */
    val loadFailed: Boolean = false,
    /** No usable network: the screen draws the discreet « Hors ligne » band over what the feed keeps (#14263). */
    val isOffline: Boolean = false,
    /** A one-shot localized feedback (toast), cleared by [FeedViewModel.consumeNotice]. */
    val notice: FeedNotice? = null,
    val hasMore: Boolean = true,
    val isLoadingMore: Boolean = false,
    /** Count of posts that arrived via `post:created` since the last acknowledge/refresh. */
    val newPostsCount: Int = 0,
    /** L'id de l'utilisateur connecte — decide quel menu d'options porte chaque card. */
    val currentUserId: String? = null,
    /** Le nom et l'avatar de l'utilisateur connecté : le visage du placeholder de composeur (iOS `MeeshyAvatar`, mode `.feedComposer`). */
    val currentUserName: String? = null,
    val currentUserAvatarUrl: String? = null,
    /**
     * On-demand post translations in flight, keyed `postId|language`. Guards a
     * double-tap on a translatable flag chip from firing two requests, and lets the
     * card surface a spinner on the pending chip. Mirrors the chat composer's
     * [me.meeshy.app.chat.ChatUiState.translatingLanguages].
     */
    val translatingLanguages: Set<String> = emptySet(),
    /**
     * The fullscreen media gallery currently open (a tap on a post's image tile),
     * or `null` when the lightbox is dismissed. Ephemeral view state kept in the
     * flow so a background re-emit never tears the open viewer down.
     */
    val imageViewer: FeedGallery? = null,
    /**
     * The quote-repost composer currently open (the user chose "Quote" on a post),
     * or `null` when dismissed. Ephemeral view state kept in the flow so a background
     * re-emit never tears the half-typed commentary down. Mirrors iOS's `quotePost`
     * on the shared composer sheet.
     */
    val quoteComposer: QuoteComposerState? = null,
    /** Le post que le fil doit amener en haut (#21338) ; l'écran le consomme ([FeedViewModel.consumeScrollTarget]). */
    val scrollTarget: String? = null,
)

/** Language codes of [postId] whose on-demand translation is in flight (keys are `postId|language`). */
fun FeedUiState.translatingCodesOf(postId: String): Set<String> =
    translatingLanguages.mapNotNullTo(mutableSetOf()) { key ->
        key.substringAfter('|', "").takeIf { it.isNotEmpty() && key.substringBefore('|') == postId }
    }

@HiltViewModel
class FeedViewModel @Inject constructor(
    private val postRepository: PostRepository,
    private val sessionRepository: SessionRepository,
    private val socialSocket: SocialSocketManager,
    private val config: MeeshyConfig,
    private val reportRepository: ReportRepository,
    private val workManager: WorkManager,
    engagement: FeedEngagementRepository,
    private val publications: PublicationOutbox,
    private val network: NetworkMonitor = InMemoryNetworkMonitor(),
    commentSettings: PostCommentSettingsRepository? = null,
) : ViewModel() {

    // Avant la première réponse du cache (lecture du disque), le fil ne sait rien : squelette, jamais l'état vide (#21922).
    private val _state = MutableStateFlow(FeedUiState(showSkeleton = true))
    val state: StateFlow<FeedUiState> = _state.asStateFlow()

    /**
     * Per-post displayed-language override (`postId -> language code`) set by a flag
     * tap. Kept outside the cache stream so the viewer's choice survives every
     * background refresh and re-projection (instant-app: no reset on re-emit).
     */
    private val activeLanguageOverride = MutableStateFlow<Map<String, String>>(emptyMap())

    /**
     * Socket-arrived posts (`post:created`) that sit above the cache-projected feed,
     * plus the "new posts" banner count. Kept outside the cache stream so a just-arrived
     * post is never erased by a background refresh (the protective realtime-head merge).
     */
    private val realtimeHead = MutableStateFlow(FeedRealtimeHead())

    /** L'écran demande la retenue de tête ([holdHead]) : lecteur loin du haut, ou fil hors de l'écran (#16676). */
    private var headHoldRequested = false

    /**
     * La retenue de tête en cours ([FeedHeadHold]) : ce qui arrive en tête attend, compté par la bannière. Lue au moment
     * de projeter, jamais combinée au flux du cache : un maillon de plus y décalait l'ordre entre l'émission du cache et
     * son rappel d'erreur, et l'avis « chargement impossible » se changeait en état d'erreur sur un fil lisible.
     */
    private var headHold = FeedHeadHold()

    /** Les dernières entrées projetées : la retenue qui change rejoue la projection sans attendre une émission. */
    private var latestInputs: FeedInputs? = null

    /** Le post qu'une carte a demandé de montrer, placé en tête du fil s'il y manque ([FeedFocus], #21338). */
    private var focusedPost: ApiPost? = null

    /** The raw posts currently displayed — the flag-tap handler resolves against these. */
    private var latestPosts: List<ApiPost> = emptyList()

    /** The cache-projected posts alone (excludes the realtime head), kept across re-emits. */
    private var latestCachePosts: List<ApiPost> = emptyList()

    /**
     * Groups impressions before sending them (feature-parity §F). Owns its own scope rather
     * than [viewModelScope] — see [ImpressionBatcher]'s own doc for why [onCleared]'s flush
     * would otherwise race the ViewModel's own teardown.
     */
    private val impressionBatcher = ImpressionBatcher(
        source = ImpressionSource.FEED,
        surface = ContentSurface.FEED,
        deliver = engagement::deliver,
    )

    /** [postId] just appeared on screen — call once per composition entry. */
    fun trackImpression(postId: String) {
        impressionBatcher.record(postId)
    }

    /** Le fil sort de l'écran ou passe en arrière-plan : le lot d'impressions part, il n'est pas jeté (iOS `flushNow`). */
    fun flushImpressions() {
        impressionBatcher.flushNowAsync()
    }

    override fun onCleared() {
        super.onCleared()
        impressionBatcher.flushNowAsync()
    }

    init {
        viewModelScope.launch {
            network.isOnline.collect { online -> _state.update { it.copy(isOffline = !online) } }
        }
        viewModelScope.launch {
            publications.notices.collect { notice -> _state.update { it.copy(notice = notice.feedNotice) } }
        }
        viewModelScope.launch {
            // Un j'aime ou un favori que la file a perdu : le retour arrière est déjà fait, le fil le DIT.
            postRepository.gestureRefusals.collect { refusal -> _state.update { it.copy(notice = refusal.feedNotice) } }
        }
        viewModelScope.launch {
            combine(
                postRepository.feedStream(
                    onSyncError = { _ -> _state.update { it.withLoadFailure() } },
                ),
                sessionRepository.currentUser.followingTranslationDisplay(),
                postRepository.feedHasMore,
                activeLanguageOverride,
                realtimeHead,
            ) { result, user, hasMore, overrides, head -> FeedInputs(result, user, hasMore, overrides, head) }
                .collect { inputs ->
                    latestInputs = inputs
                    render(inputs)
                }
        }
        viewModelScope.launch {
            socialSocket.postCreated.collect { payload ->
                val cacheIds = latestCachePosts.mapTo(HashSet()) { it.id }
                realtimeHead.update { FeedRealtimeReducer.accept(it, payload.post, cacheIds) }
            }
        }
        viewModelScope.launch {
            // post:reposted — someone reposted a post; the gateway broadcast the repost as a
            // COMPLETE new post to every visibility-filtered feed room. A repost is itself a
            // new feed post, so route it through the SAME head-accept path as post:created
            // (dedup against the cache-projected feed and the buffered head, prepend
            // newest-first, bump the banner). Mirror of iOS FeedSocketHandler routing
            // post:reposted through handlePostUpsert. A repost served as a story or a status
            // lives in the tray, never the feed (iOS `belongsToStoryTray`, #14466).
            socialSocket.postReposted.collect { payload ->
                if (postTypeFromWire(payload.repost.type) in TRAY_TYPES) return@collect
                val cacheIds = latestCachePosts.mapTo(HashSet()) { it.id }
                realtimeHead.update { FeedRealtimeReducer.accept(it, payload.repost, cacheIds) }
            }
        }
        viewModelScope.launch {
            socialSocket.postDeleted.collect { payload ->
                realtimeHead.update { FeedRealtimeReducer.remove(it, payload.postId) }
            }
        }
        viewModelScope.launch {
            socialSocket.postLiked.collect { payload ->
                val mine = if (payload.userId == currentUserId()) true else null
                realtimeHead.update { FeedRealtimeReducer.like(it, payload.postId, payload.likesCount, mine) }
            }
        }
        viewModelScope.launch {
            socialSocket.postUnliked.collect { payload ->
                val mine = if (payload.userId == currentUserId()) false else null
                realtimeHead.update { FeedRealtimeReducer.like(it, payload.postId, payload.likesCount, mine) }
            }
        }
        viewModelScope.launch {
            socialSocket.postBookmarked.collect { payload ->
                realtimeHead.update {
                    FeedRealtimeReducer.bookmark(it, payload.postId, payload.bookmarkCount, payload.bookmarked)
                }
            }
        }
        viewModelScope.launch {
            socialSocket.commentAdded.collect { payload ->
                realtimeHead.update { FeedRealtimeReducer.comment(it, payload.postId, payload.commentCount) }
            }
        }
        viewModelScope.launch {
            socialSocket.commentDeleted.collect { payload ->
                realtimeHead.update { FeedRealtimeReducer.comment(it, payload.postId, payload.commentCount) }
            }
        }
        viewModelScope.launch {
            // Prisme, push side: the gateway translated a post server-side and broadcast
            // the finished entry. Fold it into the feed cache so the open card re-renders
            // in the reader's preferred language the instant it lands — the reader's own
            // resolution chain (preferences + active override) decides whether to surface
            // it, so no override is forced here (parity with iOS applyPostTranslation and
            // the story-viewer realtime merge).
            socialSocket.writePostTranslationsTo(postRepository)
        }
        viewModelScope.launch {
            // Prisme, push side (#6280): the gateway translated a PostMedia.caption
            // server-side and broadcast the finished entry. Fold it into the feed
            // cache so the open card re-renders the media's caption in the reader's
            // preferred language the instant it lands — the media-caption sibling of
            // post:translation-updated above (parity with iOS
            // FeedViewModel.applyMediaCaptionTranslation).
            socialSocket.writeMediaCaptionTranslationsTo(postRepository)
        }
        viewModelScope.launch {
            // post:updated — the author edited the post (caption, media, mood, ...) and the
            // gateway broadcast the whole new post. Fold it onto the cached card so the edit
            // shows in place, preserving the viewer's own like/bookmark/view/reaction state
            // (the broadcast is unpersonalized). Mirror of iOS FeedViewModel's post:updated
            // sink, and the content-edit sibling of post:translation-updated above.
            socialSocket.writePostUpdatesTo(postRepository)
        }
        viewModelScope.launch {
            // post:reaction-added / -removed — le compte ABSOLU d'un emoji s'ecrit dans le fil (iOS handlePostReaction).
            socialSocket.writePostReactionsTo(postRepository)
        }
        viewModelScope.launch {
            // Reconnexion de la socket : les evenements emis pendant la coupure sont perdus, la tete se relit en silence
            // (la fusion garde les pages defilees et la tete temps reel) — iOS `didReconnect`.
            socialSocket.reconnected.collect { postRepository.refresh() }
        }
    }

    /**
     * The signed-in user's id, or null for an anonymous session — used to tell the
     * viewer's own `post:liked`/`post:unliked` echo (flip `isLiked`) from another
     * user's like (count only). Mirrors the iOS `data.userId == currentUser.id` guard.
     */
    private fun currentUserId(): String? = sessionRepository.currentUser.value?.id

    /** La projection du fil depuis [inputs], la retenue de tête appliquée (#16676). */
    private fun render(inputs: FeedInputs) {
        val (result, user, hasMore, overrides, head) = inputs
        val cachePosts = result.postsOrNull() ?: latestCachePosts
        latestCachePosts = cachePosts
        val cacheIds = cachePosts.mapTo(HashSet()) { it.id }

        // Prune buffered posts the cache has surfaced (memory hygiene) and release
        // like overlays the cache has caught up to; the display work below already
        // keeps buffered posts from double-rendering.
        val prunedHead = FeedRealtimeReducer.reconcile(head, cacheIds)
        val reconciledLikes = FeedRealtimeReducer.reconcileLikes(prunedHead, cachePosts)
        val reconciledBookmarks = FeedRealtimeReducer.reconcileBookmarks(reconciledLikes, cachePosts)
        val reconciled = FeedRealtimeReducer.reconcileComments(reconciledBookmarks, cachePosts)
        if (reconciled !== head) realtimeHead.value = reconciled

        // Tombstoned posts (live `post:deleted`) are hidden from both the head and
        // the cache-projected list until a refresh drops them from the cache. Live
        // like overlays (`post:liked`/`post:unliked`) and bookmark overlays
        // (`post:bookmarked`) override the cache count/own-state.
        val removed = reconciled.removedIds
        val likes = reconciled.likes
        val bookmarks = reconciled.bookmarks
        val comments = reconciled.comments
        val marks = reconciled.reposts
        val visibleCache = cachePosts
            .let { if (removed.isEmpty()) it else it.filterNot { p -> p.id in removed } }
            .withLikeOverlays(likes)
            .withBookmarkOverlays(bookmarks)
            .withCommentOverlays(comments)
            .withRepostMarks(marks)
        val visibleRealtime = reconciled.posts
            .filterNot { it.id in cacheIds || it.id in removed }
            .withLikeOverlays(likes)
            .withBookmarkOverlays(bookmarks)
            .withCommentOverlays(comments)
            .withRepostMarks(marks)
        val candidate = visibleRealtime + visibleCache
        latestPosts = FeedFocus.placing(focusedPost, candidate) { it.id }

        // Lecteur loin du haut ou fil hors de l'écran : ce qui arrive en tête attend, la liste ne bouge pas
        // au-dessus du post lu et la position restaurée retombe sur lui (#16676).
        val split = headHold.steered(headHoldRequested, candidate.map { it.id }).split(candidate) { it.id }
        headHold = split.next
        _state.update {
            it.project(
                result = result,
                posts = FeedFocus.placing(focusedPost, split.displayed) { it.id },
                user = user,
                mediaBaseUrl = config.apiBaseUrl,
                overrides = overrides,
                newPostsCount = FeedHeadHold.bannerCount(reconciled.newPostsCount, split.held.size),
            ).copy(hasMore = hasMore)
        }
    }

    /**
     * **Le fil se place sur [postId]** (#21338, iOS `FeedFocusDoor`) : celui du fil s'il y est, sinon le cache puis le
     * réseau ; il entre en tête s'il manquait, puis devient la cible que l'écran amène en haut. Introuvable : l'avis
     * « plus disponible », et rien ne bouge.
     */
    fun focus(postId: String) {
        viewModelScope.launch {
            val post = latestPosts.firstOrNull { it.id == postId }
                ?: postRepository.cachedPost(postId)
                ?: (postRepository.getPost(postId) as? NetworkResult.Success)?.data
            if (post == null) {
                _state.update { it.copy(notice = FeedNotice.CONTENT_UNAVAILABLE) }
                return@launch
            }
            focusedPost = post
            latestInputs?.let(::render)
            _state.update { it.copy(scrollTarget = postId) }
        }
    }

    fun consumeScrollTarget() {
        _state.update { it.copy(scrollTarget = null) }
    }

    /**
     * Tap on the "new posts" banner (scroll-to-top): clear the banner count and let the held
     * posts in at the head ([FeedHeadHold]), even before the list has reached the top. Port of
     * iOS `acknowledgeNewPosts`.
     */
    fun acknowledgeNewPosts() {
        headHold = headHold.release()
        realtimeHead.update { FeedRealtimeReducer.acknowledge(it) }
        latestInputs?.let(::render)
    }

    /**
     * L'écran pilote la retenue de tête (#16676) : [holding] vrai quand le premier élément visible est un post ou que
     * le fil n'est pas à l'écran (quitté, recouvert, en arrière-plan) ; faux quand le lecteur est revenu en haut, ce
     * qui laisse entrer ce qui attendait.
     */
    fun holdHead(holding: Boolean) {
        if (holding == headHoldRequested) return
        headHoldRequested = holding
        latestInputs?.let(::render)
    }

    /**
     * Tap on a post's Prisme language-flag chip: switch the post's displayed
     * language, or revert to the default resolution when the chip is already active.
     * The pure [LanguageFlagTapResolver] owns the decision (SSOT with chat); here we
     * only apply it to the per-post override map. Tapping a configured-but-absent
     * language ([LanguageFlagTapResolver.Result.RequestTranslation]) translates it on
     * demand and switches to it once it lands — the same flow as a chat bubble.
     */
    fun onPostFlagTap(postId: String, code: String) {
        val post = latestPosts.firstOrNull { it.id == postId } ?: return
        val preferences = sessionRepository.currentUser.value ?: EmptyContentPreferences
        val result = LanguageFlagTapResolver.resolve(
            tappedCode = code,
            activeCode = FeedPostBuilder.resolveActiveCode(post, preferences, activeLanguageOverride.value[postId]),
            originalLanguage = post.originalLanguage,
            translations = post.translations.toTranslationRows(),
        )
        when (result) {
            is LanguageFlagTapResolver.Result.Activate ->
                activeLanguageOverride.update { it + (postId to result.code) }
            LanguageFlagTapResolver.Result.Revert ->
                activeLanguageOverride.update { it - postId }
            is LanguageFlagTapResolver.Result.RequestTranslation ->
                requestOnDemandTranslation(postId, result.targetLanguage)
            LanguageFlagTapResolver.Result.None -> Unit
        }
    }

    /** Rend la carte à la résolution du Prisme : défait le choix manuel de langue (iOS `clearTranslationOverride`). */
    fun clearLanguageOverride(postId: String) {
        activeLanguageOverride.update { it - postId }
    }

    /**
     * Pick in the post's language explorer sheet (iOS `PostTranslationSheet.onSelectLanguage`):
     * the chosen language becomes the card's text. Unlike a flag chip, picking the language already
     * read never reverts to the default — it is simply the current one.
     */
    fun onPostLanguageSelected(postId: String, code: String) {
        val post = latestPosts.firstOrNull { it.id == postId } ?: return
        val preferences = sessionRepository.currentUser.value ?: EmptyContentPreferences
        val result = LanguageFlagTapResolver.resolve(
            tappedCode = code,
            activeCode = FeedPostBuilder.resolveActiveCode(post, preferences, activeLanguageOverride.value[postId]),
            originalLanguage = post.originalLanguage,
            translations = post.translations.toTranslationRows(),
        )
        when (result) {
            is LanguageFlagTapResolver.Result.Activate ->
                activeLanguageOverride.update { it + (postId to result.code) }
            is LanguageFlagTapResolver.Result.RequestTranslation ->
                requestOnDemandTranslation(postId, result.targetLanguage)
            LanguageFlagTapResolver.Result.Revert, LanguageFlagTapResolver.Result.None -> Unit
        }
    }

    /**
     * The viewer tapped a configured language the post has no content for yet:
     * translate it on demand, then switch the card to it. The merged translation
     * arrives through the cache stream (so the strip's translatable chip becomes a
     * live content chip), and the active override points the card at it. A failed or
     * inert translation leaves the translatable chip in place to retry; a second tap
     * while the request is in flight is ignored. Mirrors the chat bubble's
     * `requestOnDemandTranslation`, keyed per post rather than per message.
     */
    private fun requestOnDemandTranslation(postId: String, targetLanguage: String) {
        val key = "$postId|$targetLanguage"
        if (key in _state.value.translatingLanguages) return
        _state.update { it.copy(translatingLanguages = it.translatingLanguages + key) }
        viewModelScope.launch {
            try {
                val stored = postRepository.requestOnDemandTranslation(postId, targetLanguage)
                if (stored) {
                    activeLanguageOverride.update { it + (postId to targetLanguage) }
                }
            } catch (cancellation: CancellationException) {
                throw cancellation
            } catch (error: Exception) {
                _state.update { it.copy(notice = FeedNotice.TRANSLATION_FAILED) }
            } finally {
                _state.update { it.copy(translatingLanguages = it.translatingLanguages - key) }
            }
        }
    }

    /**
     * Open the fullscreen media gallery on the image at [imageIndex] of the post
     * [postId]. Resolves against the projected posts (the URLs already carry the
     * media base), so an unknown post id — or one with no image — is inert: the
     * gallery only opens when there is something to show.
     */
    fun openImageViewer(postId: String, imageIndex: Int) {
        val post = _state.value.posts.firstOrNull { it.id == postId } ?: return
        val gallery = FeedMediaGallery.ofVisuals(post, imageIndex)
        _state.update { it.copy(imageViewer = gallery.takeUnless(FeedGallery::isEmpty)) }
    }

    /** Dismiss the fullscreen media gallery. */
    fun dismissImageViewer() {
        _state.update { it.copy(imageViewer = null) }
    }

    /**
     * Infinite-scroll trigger (port of FeedViewModel.loadMoreIfNeeded): once the
     * given post is within [LOAD_MORE_THRESHOLD] of the tail and more pages remain,
     * fetch the next page. Re-entrancy is guarded by [FeedUiState.isLoadingMore];
     * failures are swallowed so the user can simply scroll again.
     */
    fun loadMoreIfNeeded(postId: String) {
        val current = _state.value
        val index = current.posts.indexOfFirst { it.id == postId }
        if (index < 0 || index < current.posts.size - LOAD_MORE_THRESHOLD) return
        if (!current.hasMore || current.isLoadingMore) return

        _state.update { it.copy(isLoadingMore = true) }
        viewModelScope.launch {
            try {
                postRepository.loadMore()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // Silent: the next scroll re-triggers the fetch.
            } finally {
                _state.update { it.copy(isLoadingMore = false) }
            }
        }
    }

    fun refresh() {
        headHold = headHold.release()
        realtimeHead.update { FeedRealtimeReducer.clear(it) }
        latestInputs?.let(::render)
        _state.update { it.copy(loadFailed = false, isSyncing = true) }
        viewModelScope.launch {
            val failure = try {
                postRepository.refreshReporting()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                e
            }
            _state.update { if (failure == null) it.copy(isSyncing = false) else it.withLoadFailure() }
        }
    }

    /** The toast for [FeedUiState.notice] has been shown. */
    fun consumeNotice() {
        _state.update { it.copy(notice = null) }
    }

    /** Un commentaire de l'utilisateur vient d'être confirmé depuis la feuille : le compteur de la carte suit, sans attendre l'écho. */
    fun onCommentSent(postId: String) {
        val current = _state.value.posts.firstOrNull { it.id == postId }?.commentCount ?: return
        realtimeHead.update { FeedRealtimeReducer.comment(it, postId, me.meeshy.sdk.model.comments.CommentsTitleCount.afterSend(current)) }
    }

    /**
     * Toggles the post's like state through the durable outbox
     * ([PostRepository.toggleLike]'s KDoc), then schedules [OutboxFlushWorker] —
     * the offline-tap replay trigger every other outbox producer already sets
     * (`ChatViewModel`, `SettingsViewModel`, ...). Without this, a like made
     * while offline sits `PENDING` forever: nothing else in the app schedules a
     * flush on its behalf.
     */
    fun toggleLike(postId: String) {
        viewModelScope.launch {
            try {
                postRepository.toggleLike(postId)
                workManager.enqueue(OutboxFlushWorker.buildRequest())
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _state.update { it.copy(notice = FeedNotice.LIKE_FAILED) }
            }
        }
    }

    /**
     * Repost simple (pas de quote) puis refresh : le repost cree une publication nouvelle
     * cote serveur, que seul un re-fetch peut faire apparaitre en tete de flux.
     *
     * Le [RepostCommand] resout la cible et le format : reposter un repost vise sa RACINE,
     * jamais le partage intermediaire (le gateway n'hydrate `repostOf` que sur un niveau), et
     * la publication garde le format de la CARTE (iOS `RepostTargeting.target(cardType:)`).
     */
    fun repost(postId: String) {
        val card = cardOf(postId)
        sendRepost(postId, RepostCommand.of(postId, card?.repostOf, quote = false, commentary = null, cardType = card?.type))
    }

    /**
     * Ouvre le compositeur de citation pour [postId] (le repost accompagne d'un
     * commentaire). Inerte si le post n'est pas charge — rien a citer. Mirror d'iOS
     * qui presente sa feuille de composition avec `quotePost` renseigne.
     */
    fun beginQuote(postId: String) {
        val source = latestPosts.firstOrNull { it.id == postId } ?: return
        _state.update { it.copy(quoteComposer = QuoteComposerState.quoting(source, sessionRepository.currentUser.value)) }
    }

    fun onQuoteTextChange(text: String) {
        _state.update { s -> s.quoteComposer?.let { s.copy(quoteComposer = it.copy(text = text)) } ?: s }
    }

    fun cancelQuote() {
        _state.update { it.copy(quoteComposer = null) }
    }

    /**
     * Publie la citation : reposte la RACINE de la source avec le commentaire. Un
     * commentaire vide/blanc degrade en repost simple (surpasse iOS qui enverrait
     * `content = ""`). La feuille se ferme aussitot (parite iOS : dismiss + toast
     * d'erreur eventuel), le refresh fait remonter le nouveau post.
     */
    fun submitQuote() {
        val composer = _state.value.quoteComposer ?: return
        val card = cardOf(composer.postId)
        val command = RepostCommand.of(
            composer.postId,
            card?.repostOf,
            quote = true,
            commentary = composer.text,
            cardType = card?.type,
        )
        _state.update { it.copy(quoteComposer = null) }
        sendRepost(composer.postId, command)
    }

    private fun cardOf(postId: String): ApiPost? = latestPosts.firstOrNull { it.id == postId }

    /**
     * La carte touchée ([cardId]) compte la republication et se marque au geste ; le serveur confirme (« Repartage »,
     * puis le fil se recharge pour montrer la nouvelle publication) ou refuse, et la carte reprend son état d'avant
     * avec « Erreur lors du repost ». Un second geste pendant l'envoi n'envoie rien (iOS `FeedView.togglePostRepost`).
     */
    private fun sendRepost(cardId: String, command: RepostCommand) {
        val before = realtimeHead.value.reposts
        val begun = before.begun(cardId, cardOf(cardId)?.repostCount ?: 0) ?: return
        realtimeHead.update { it.copy(reposts = begun) }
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
            if (!confirmed) {
                realtimeHead.update { it.copy(reposts = it.reposts.refused(cardId, before)) }
                _state.update { it.copy(notice = FeedNotice.REPOST_FAILED) }
                return@launch
            }
            realtimeHead.update { it.copy(reposts = it.reposts.confirmed(cardId)) }
            _state.update { it.copy(notice = FeedNotice.REPOSTED) }
            try {
                postRepository.refresh()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
            }
        }
    }

    private val postActions = FeedPostActionsDelegate(
        posts = postRepository,
        reports = reportRepository,
        scope = viewModelScope,
        head = realtimeHead,
        notify = { notice -> _state.update { it.copy(notice = notice) } },
        commentSettings = commentSettings,
    )

    /** #16541 — ferme ou rouvre les commentaires d'une carte ; voir [FeedPostActionsDelegate.toggleComments]. */
    fun toggleComments(postId: String) {
        val post = _state.value.posts.firstOrNull { it.id == postId } ?: return
        postActions.toggleComments(postId, disabled = !post.commentsDisabled)
    }

    /** Epingle un de SES PROPRES posts (iOS `pinPost`) ; voir [FeedPostActionsDelegate.pin]. */
    fun pinPost(postId: String) = postActions.pin(postId)

    /** Suppression confirmee, OPTIMISTE (iOS `withdrawPost`) ; voir [FeedPostActionsDelegate.delete]. */
    fun deletePost(postId: String) = postActions.delete(postId)

    /** Signale [postId] pour [reason] (iOS `feed.post.reported`) ; voir [FeedPostActionsDelegate.report]. */
    fun reportPost(postId: String, reason: ReportReason) = postActions.report(postId, reason)

    /** Bookmark analogue of [toggleLike] — same durable-outbox toggle, same flush schedule. */
    fun toggleBookmark(postId: String) {
        val adding = cardOf(postId)?.isBookmarkedByMe != true
        viewModelScope.launch {
            try {
                val accepted = postRepository.toggleBookmark(postId)
                workManager.enqueue(OutboxFlushWorker.buildRequest())
                if (accepted && adding) _state.update { it.copy(notice = FeedNotice.BOOKMARKED) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _state.update { it.copy(notice = FeedNotice.BOOKMARK_FAILED) }
            }
        }
    }

    private companion object {
        const val LOAD_MORE_THRESHOLD = 5
        val TRAY_TYPES = setOf(PostType.STORY, PostType.STATUS)
    }
}

/** The combined inputs of the feed projection (Kotlin has no built-in Quintuple). */
private data class FeedInputs(
    val result: CacheResult<List<ApiPost>>,
    val user: MeeshyUser?,
    val hasMore: Boolean,
    val overrides: Map<String, String>,
    val head: FeedRealtimeHead,
)

/**
 * Overlay each post's live like state (absolute count + viewer-own flip) when a
 * `post:liked`/`post:unliked` overlay targets it. An absent overlay leaves the post
 * untouched; a `null` [LikeOverlay.mine] keeps the cache's `isLikedByMe` (another user's
 * like), so only the count moves. Returns the same list when no overlay applies.
 */
private fun List<ApiPost>.withLikeOverlays(likes: Map<String, LikeOverlay>): List<ApiPost> {
    if (likes.isEmpty()) return this
    return map { post ->
        val overlay = likes[post.id] ?: return@map post
        post.copy(
            likeCount = overlay.count,
            isLikedByMe = overlay.mine ?: post.isLikedByMe,
        )
    }
}

/**
 * Overlay each post's live bookmark state (absolute count + viewer-own flip) when a
 * `post:bookmarked` overlay targets it. An absent overlay leaves the post untouched.
 * Because the event is personal, both the count and `isBookmarkedByMe` are authoritative.
 * Returns the same list when no overlay applies.
 */
private fun List<ApiPost>.withBookmarkOverlays(bookmarks: Map<String, BookmarkOverlay>): List<ApiPost> {
    if (bookmarks.isEmpty()) return this
    return map { post ->
        val overlay = bookmarks[post.id] ?: return@map post
        post.copy(
            bookmarkCount = overlay.count,
            isBookmarkedByMe = overlay.mine,
        )
    }
}

/**
 * Overlay each post's live comment count (absolute) when a `comment:added`/`comment:deleted`
 * overlay targets it. An absent overlay leaves the post untouched. There is no viewer-own
 * dimension — a comment count is public. Returns the same list when no overlay applies.
 */
private fun List<ApiPost>.withCommentOverlays(comments: Map<String, Int>): List<ApiPost> {
    if (comments.isEmpty()) return this
    return map { post ->
        val overlay = comments[post.id] ?: return@map post
        post.copy(commentCount = overlay)
    }
}

/** The posts a cache result carries, or null when it holds none (keep the prior list). */
private fun CacheResult<List<ApiPost>>.postsOrNull(): List<ApiPost>? = when (this) {
    is CacheResult.Fresh -> value
    is CacheResult.Stale -> value
    is CacheResult.Syncing -> value
    CacheResult.Empty -> emptyList()
}

private fun List<ApiPost>.toPresentations(
    preferences: LanguageResolver.ContentLanguagePreferences,
    mediaBaseUrl: String,
    overrides: Map<String, String>,
    viewerRole: String?,
): List<FeedPostPresentation> =
    map { FeedPostBuilder.build(it, preferences, mediaBaseUrl, activeLanguageCode = overrides[it.id], viewerRole = viewerRole) }

/**
 * Projects the displayed posts (the real-time head, disjoint from the cache, then the
 * cache-projected list, minus what the head hold keeps aside) into the UI state; skeleton
 * shows only when there is genuinely nothing to display.
 */
private fun FeedUiState.project(
    result: CacheResult<List<ApiPost>>,
    posts: List<ApiPost>,
    user: MeeshyUser?,
    mediaBaseUrl: String,
    overrides: Map<String, String>,
    newPostsCount: Int,
): FeedUiState {
    val prefs = user ?: EmptyContentPreferences
    val projected = posts.toPresentations(prefs, mediaBaseUrl, overrides, user?.role)
    val stillFailed = loadFailed && result !is CacheResult.Fresh && projected.isEmpty()
    val isSyncing = when (result) {
        is CacheResult.Fresh -> false
        is CacheResult.Stale -> true
        is CacheResult.Syncing -> true
        CacheResult.Empty -> false
    }
    val showSkeleton = when (result) {
        is CacheResult.Fresh, is CacheResult.Stale -> false
        is CacheResult.Syncing, CacheResult.Empty -> projected.isEmpty() && !stillFailed
    }
    return copy(
        posts = projected,
        isSyncing = isSyncing,
        showSkeleton = showSkeleton,
        loadFailed = stillFailed,
        newPostsCount = newPostsCount,
        currentUserId = user?.id,
        currentUserName = user?.let { getUserDisplayName(it, fallback = "M") },
        currentUserAvatarUrl = user?.avatar?.takeIf { it.isNotBlank() }?.let { resolveFeedMediaUrl(it, mediaBaseUrl) },
    )
}

/**
 * A load failure: with nothing on screen, the drawn error state; with posts already shown,
 * only the localized toast — the reader keeps reading what the cache holds. Offline, the band
 * already says why: no toast over a readable feed (#14263).
 */
private fun FeedUiState.withLoadFailure(): FeedUiState = when {
    posts.isEmpty() -> copy(loadFailed = true, isSyncing = false, showSkeleton = false)
    isOffline -> copy(isSyncing = false, showSkeleton = false)
    else -> copy(notice = FeedNotice.LOAD_FAILED, isSyncing = false, showSkeleton = false)
}

