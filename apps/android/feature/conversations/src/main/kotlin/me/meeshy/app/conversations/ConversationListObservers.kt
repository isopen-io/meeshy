package me.meeshy.app.conversations

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.cache.valueOrNull
import me.meeshy.sdk.category.CategoryRepository
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.StatusEntry
import me.meeshy.sdk.model.StatusEntryFold
import me.meeshy.sdk.model.UserCategoryCatalog
import me.meeshy.sdk.socket.CategorySocketManager
import me.meeshy.sdk.socket.MessageSocketManager
import me.meeshy.sdk.socket.SocialSocketManager
import me.meeshy.sdk.status.StatusBarCache
import me.meeshy.sdk.status.StatusFeedMode
import me.meeshy.sdk.status.toStatusEntry
import me.meeshy.sdk.story.StoryRepository
import me.meeshy.sdk.story.toStoryGroups

/**
 * Observateurs decoratifs de la liste : catalogue de categories, frappe,
 * anneaux de story et humeur (peinte du cache, puis suivie en direct). Tous tournent dans le [scope] du ViewModel.
 */
internal class ConversationListObservers(
    private val scope: CoroutineScope,
    private val state: MutableStateFlow<ConversationListUiState>,
    private val messageSocketManager: MessageSocketManager,
    private val categoryRepository: CategoryRepository,
    private val categorySocketManager: CategorySocketManager,
    private val storyRepository: StoryRepository,
    private val statusBarCache: StatusBarCache,
    private val sectionExpansion: ConversationSectionExpansionStore = ConversationSectionExpansionStore(),
    /** #18930 — the realtime mood deltas; `null`: the row moods stay as the cache painted them. */
    private val socialSocketManager: SocialSocketManager? = null,
) {

    /** Corpus vivant des categories : re-seme par le cache, plie par les evenements socket. */
    private var categoryCatalog: UserCategoryCatalog = UserCategoryCatalog.EMPTY

    /** Minuteries de securite de frappe, par `(conversationId, userId)`. */
    private val typingCleanupJobs = mutableMapOf<String, Job>()

    /** Hydratation cache-first du catalogue puis evenements temps reel. */
    fun startCategories() {
        scope.launch {
            categoryRepository.categoriesStream().collect { categories ->
                adopt(UserCategoryCatalog.of(categories))
            }
        }
        scope.launch {
            categorySocketManager.categoryEvents.collect { event ->
                adopt(categoryCatalog.apply(event))
            }
        }
    }

    /** Frappe, anneaux de story, humeur (demarres tot : flux chauds sans rejeu). */
    fun startLive() {
        observeTyping()
        observeStoryGroups()
        paintMoodStatusesFromCache()
        observeMoodStatuses()
    }

    /** Adopte le nouveau catalogue ; un pli changé depuis un autre appareil s'applique à la mémoire de session. */
    private fun adopt(next: UserCategoryCatalog) {
        ConversationSectionExpansionStore.remoteChanges(categoryCatalog.sorted, next.sorted)
            .forEach { (id, expanded) -> sectionExpansion.applyRemote(id, expanded) }
        categoryCatalog = next
        state.update { it.copy(categories = categoryCatalog.sorted) }
    }

    private fun paintMoodStatusesFromCache() {
        val statuses = statusBarCache.load(StatusFeedMode.FRIENDS).valueOrNull.orEmpty()
        if (statuses != state.value.moodStatuses) {
            state.update { it.copy(moodStatuses = statuses) }
        }
    }

    /**
     * #18930 — iso iOS (`StatusViewModel.subscribeToSocketEvents`, que la liste lit en direct) : une humeur créée,
     * modifiée ou supprimée repeint les humeurs des lignes sans relancer la liste, par le pli que la barre applique
     * ([StatusEntryFold]). Un delta qui ne change rien laisse l'état tel quel.
     */
    private fun observeMoodStatuses() {
        val social = socialSocketManager ?: return
        scope.launch {
            social.statusCreated.collect { payload ->
                payload.status.toStatusEntry()?.let { entry -> foldMoods { StatusEntryFold.onCreated(it, entry) } }
            }
        }
        scope.launch {
            social.statusUpdated.collect { payload ->
                payload.status.toStatusEntry()?.let { entry -> foldMoods { StatusEntryFold.onUpdated(it, entry) } }
            }
        }
        scope.launch {
            social.statusDeleted.collect { payload -> foldMoods { StatusEntryFold.onDeleted(it, payload.statusId) } }
        }
    }

    private fun foldMoods(fold: (List<StatusEntry>) -> List<StatusEntry>) {
        state.update { current ->
            val next = fold(current.moodStatuses)
            if (next === current.moodStatuses) current else current.copy(moodStatuses = next)
        }
    }

    private fun observeStoryGroups() {
        scope.launch {
            // Une panne laisse les anneaux déjà montrés : ils se relisent avec les stories, jamais par la liste.
            storyRepository.storiesStream().collect { result ->
                val posts = when (result) {
                    is CacheResult.Fresh -> result.value
                    is CacheResult.Stale -> result.value
                    is CacheResult.Syncing -> result.value
                    CacheResult.Empty -> null
                    is CacheResult.Failed -> result.value
                } ?: return@collect
                val groups = posts.toStoryGroups(currentUserId = state.value.currentUserId)
                state.update { it.copy(storyGroups = groups) }
            }
        }
    }

    private fun observeTyping() {
        scope.launch {
            messageSocketManager.typingStarted.collect { event ->
                val before = state.value.typers
                val after = ConversationTypingRoster.started(before, event, state.value.currentUserId)
                if (after === before) return@collect
                state.update { it.copy(typers = after) }
                armTypingCleanup(event.conversationId, event.userId)
            }
        }
        scope.launch { messageSocketManager.messageReceived.collect(::endTypingOnMessage) }
        scope.launch {
            messageSocketManager.typingStopped.collect { event ->
                typingCleanupJobs.remove("${event.conversationId} ${event.userId}")?.cancel()
                state.update {
                    it.copy(typers = ConversationTypingRoster.stopped(it.typers, event.conversationId, event.userId))
                }
            }
        }
    }

    /** Le message de X est la preuve qu'il a fini d'ecrire : sa frappe s'eteint sans attendre `typing:stop`. */
    private fun endTypingOnMessage(message: ApiMessage) {
        listOfNotNull(message.senderId, message.sender?.resolvedUserId).distinct().forEach { userId ->
            typingCleanupJobs.remove("${message.conversationId} $userId")?.cancel()
            state.update {
                it.copy(typers = ConversationTypingRoster.stopped(it.typers, message.conversationId, userId))
            }
        }
    }

    private fun armTypingCleanup(conversationId: String, userId: String) {
        val key = "$conversationId $userId"
        typingCleanupJobs.remove(key)?.cancel()
        typingCleanupJobs[key] = scope.launch {
            delay(TYPING_SAFETY_TIMEOUT_MS)
            state.update {
                it.copy(typers = ConversationTypingRoster.stopped(it.typers, conversationId, userId))
            }
            typingCleanupJobs.remove(key)
        }
    }

    private companion object {
        /** iOS parity: a typer with no `typing:stop` is force-cleared after 15 seconds. */
        const val TYPING_SAFETY_TIMEOUT_MS = 15_000L
    }
}
