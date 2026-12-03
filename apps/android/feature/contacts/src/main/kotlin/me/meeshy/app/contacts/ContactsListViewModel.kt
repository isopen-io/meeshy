package me.meeshy.app.contacts

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.cache.valueOrNull
import me.meeshy.sdk.friend.BlockCache
import me.meeshy.sdk.friend.BlockRepository
import me.meeshy.sdk.friend.FriendListRepository
import me.meeshy.sdk.friend.FriendRepository
import me.meeshy.sdk.friend.FriendshipCache
import me.meeshy.sdk.model.friend.repainted
import me.meeshy.sdk.model.UserUpdatedEvent
import me.meeshy.sdk.socket.MessageSocketManager
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.StatusEntry
import me.meeshy.sdk.model.friend.ContactFilter
import me.meeshy.sdk.model.friend.ContactName
import me.meeshy.sdk.model.friend.withContactName
import me.meeshy.sdk.model.friend.ContactFilterCounts
import me.meeshy.sdk.model.friend.ContactList
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.session.AccountTicket
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.PresenceStore
import me.meeshy.sdk.status.StatusBarCache
import me.meeshy.sdk.status.StatusFeedMode
import me.meeshy.sdk.status.statusForUser
import javax.inject.Inject

data class ContactsListUiState(
    val friends: List<FriendRequestUser> = emptyList(),
    val filter: ContactFilter = ContactFilter.All,
    val query: String = "",
    val isLoading: Boolean = false,
    val isRefreshing: Boolean = false,
    val errorMessage: String? = null,
    val moodStatuses: List<StatusEntry> = emptyList(),
) {
    /** The friend list after the active [filter] and search [query] are applied. */
    val visibleFriends: List<FriendRequestUser> get() = ContactList.visible(friends, filter, query)

    /** Per-filter counts for the chip badges, under the active search [query]. */
    val filterCounts: ContactFilterCounts get() = ContactList.counts(friends, query)

    /** True on a cold, non-erroring load with nothing yet — the only time a skeleton shows. */
    val showSkeleton: Boolean get() = isLoading && friends.isEmpty()

    /** True when a filter/search narrows a non-empty roster down to nothing. */
    val isFilteredEmpty: Boolean
        get() = friends.isNotEmpty() && visibleFriends.isEmpty()

    /** True on a settled load whose roster is genuinely empty (cold, no error). */
    val isEmpty: Boolean
        get() = friends.isEmpty() && !isLoading && errorMessage == null

    /**
     * The live mood emoji for [userId], or `null` when they have none live right
     * now — port of iOS `statusViewModel.statusForUser(userId:)?.moodEmoji`
     * (`ContactsListTab.swift`). Best-effort decoration, not primary content:
     * whatever the shared [StatusBarCache] already holds for the FRIENDS bar at
     * load time, never a dedicated fetch of its own.
     */
    fun moodEmojiFor(userId: String): String? =
        moodStatuses.statusForUser(userId)?.moodEmoji?.takeIf { it.isNotBlank() }
}

/**
 * The Contacts (all-friends) list — port of the iOS `ContactsListViewModel`.
 *
 * The friend graph is exactly the current user's accepted friend requests (there
 * is no dedicated `/friends` endpoint), so [load] first paints the last-persisted
 * roster from the Room-backed [FriendListRepository] for an instant cold-start
 * view (the Android analogue of iOS `CacheCoordinator.friends`), then reads the
 * friend graph ([FriendRepository.friendshipGraph]: accepted relations in both
 * directions plus pending requests), folds its accepted rows into the online-first
 * friend list via the pure [ContactList], writes that roster back through to the
 * cache, and hydrates the shared [FriendshipCache] from the same graph. It then reconciles the shown list against
 * that cache whenever any other surface (the Requests tab accepting, a profile
 * sheet, a socket event) mutates the friend graph: removals apply locally (and are
 * written through so the cache stays consistent without a refetch), additions
 * trigger a single silent refetch.
 */
@HiltViewModel
class ContactsListViewModel @Inject constructor(
    private val friendRepository: FriendRepository,
    private val friendListRepository: FriendListRepository,
    private val friendshipCache: FriendshipCache,
    private val sessionRepository: SessionRepository,
    private val statusBarCache: StatusBarCache,
    private val presenceStore: PresenceStore,
    private val blockCache: BlockCache = BlockCache(),
    private val blockRepository: BlockRepository? = null,
    private val messageSocket: MessageSocketManager? = null,
) : ViewModel() {

    private val _state = MutableStateFlow(ContactsListUiState())
    val state: StateFlow<ContactsListUiState> = _state.asStateFlow()

    /**
     * Le carnet tel que le SERVEUR l'a servi (REST, ou son dernier écrit relu du cache) — jamais
     * recouvert. C'est la seule source de [ContactsListUiState.friends] (recouverte de la carte de
     * présence à chaque lecture) ET la seule liste écrite en base : recouvrir l'état courant
     * ferait survivre une présence que la carte a retirée, et la repeindrait au démarrage suivant.
     */
    private var servedRoster: List<FriendRequestUser> = emptyList()

    /**
     * Le compte sous lequel [servedRoster] a été chargé (cache ou réseau) — pris AVANT la lecture,
     * jamais au moment d'une écriture dérivée : un repeint ou une réconciliation qui arrive après un
     * changement de compte écrit sous le compte du carnet, et la barrière le refuse (#13560).
     */
    private var servedTicket: AccountTicket? = null

    private var lastReconciledFriendIds: Set<String> = friendshipCache.currentFriendIds

    private val _renameFailures = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

    /** Un renommage que la passerelle n'a pas gardé : la ligne est déjà revenue à son nom d'avant. */
    val renameFailures: SharedFlow<Unit> = _renameFailures.asSharedFlow()

    /** Le dernier renommage parti pour chaque ami : seule sa réponse a le droit de repeindre la ligne. */
    private val renameGenerations = mutableMapOf<String, Int>()

    init {
        observeFriendshipCache()
        observePresence()
        observeUserUpdates()
        observeContactNames()
        load()
    }

    fun setFilter(filter: ContactFilter) = _state.update { it.copy(filter = filter) }

    fun search(query: String) = _state.update { it.copy(query = query) }

    fun dismissError() = _state.update { it.copy(errorMessage = null) }

    /**
     * Change le nom personnel de l'ami [userId] (#21419) : un texte le renomme, un texte vide rend
     * le nom de profil. La ligne est repeinte tout de suite ; la réponse de la passerelle pose le
     * nom qu'elle a gardé, et un échec remet le nom d'avant puis le signale ([renameFailures]).
     * Le carnet n'est écrit en base qu'une fois le sort du geste connu.
     */
    fun rename(userId: String, name: String?) {
        val friend = servedRoster.firstOrNull { it.id == userId } ?: return
        if (!ContactName.changes(friend.contactName, name)) return
        val wanted = ContactName.normalized(name)
        val previous = ContactName.normalized(friend.contactName)
        val ticket = servedTicket
        val generation = (renameGenerations[userId] ?: 0) + 1
        renameGenerations[userId] = generation
        paintContactName(userId, wanted)
        viewModelScope.launch {
            when (val result = friendRepository.setContactName(userId, wanted)) {
                is NetworkResult.Success -> settleContactName(userId, result.data.contactName, generation, ticket)
                is NetworkResult.Failure -> {
                    settleContactName(userId, previous, generation, ticket)
                    _renameFailures.tryEmit(Unit)
                }
            }
        }
    }

    private fun paintContactName(userId: String, name: String?) {
        val next = servedRoster.map { if (it.id == userId) it.withContactName(name) else it }
        servedRoster = next
        _state.update { it.copy(friends = withPresence(next)) }
    }

    private suspend fun settleContactName(userId: String, name: String?, generation: Int, ticket: AccountTicket?) {
        if (renameGenerations[userId] != generation) return
        if (servedTicket != ticket) return
        paintContactName(userId, name)
        if (ticket != friendListRepository.ticket()) return
        friendListRepository.persist(servedRoster, ticket)
    }

    /**
     * Un nom personnel gardé depuis une AUTRE surface (la fiche de la personne) repeint sa ligne et
     * le carnet en base ; le renommage parti d'ici est déjà peint par [rename], rien ne se rejoue.
     */
    private fun observeContactNames() {
        viewModelScope.launch {
            friendRepository.contactNames.collect { kept ->
                val friend = servedRoster.firstOrNull { it.id == kept.userId } ?: return@collect
                if (!ContactName.changes(friend.contactName, kept.contactName)) return@collect
                paintContactName(kept.userId, kept.contactName)
                val ticket = servedTicket
                if (ticket == friendListRepository.ticket()) friendListRepository.persist(servedRoster, ticket)
            }
        }
    }

    fun load() {
        paintMoodStatusesFromCache()
        viewModelScope.launch {
            paintFromCache()
            revalidate()
        }
    }

    /**
     * Best-effort read of whatever the shared FRIENDS statuses bar already has
     * cached (L1 `StatusBarCache`, populated whenever Feed's status bar has
     * loaded) — synchronous, no network call of its own. Freshness does not
     * matter for a decorative avatar badge, so [valueOrNull] collapses
     * Fresh/Stale/Syncing uniformly (mirrors the `CategoryRepository` precedent);
     * a cold [me.meeshy.sdk.cache.CacheResult.Empty] just means no badges yet,
     * exactly like iOS before its own status bar has ever loaded.
     */
    private fun paintMoodStatusesFromCache() {
        val statuses = statusBarCache.load(StatusFeedMode.FRIENDS).valueOrNull.orEmpty()
        if (statuses != _state.value.moodStatuses) {
            _state.update { it.copy(moodStatuses = statuses) }
        }
    }

    /**
     * Cache-first cold paint (ARCHITECTURE.md §4): if nothing is on screen yet,
     * replay the last-persisted roster from Room so the tab shows friends instantly
     * — no blocking spinner when the cache has data. A `null` snapshot is a cold
     * cache (never synced) → keep the skeleton until the network answers; a
     * synced-but-empty snapshot settles to an empty roster with no skeleton.
     */
    private suspend fun paintFromCache() {
        if (_state.value.friends.isNotEmpty()) return
        val ticket = friendListRepository.ticket()
        val cached = friendListRepository.cachedSnapshot()
        if (cached != null) {
            servedRoster = BlockedExclusion.friends(cached, blockCache.currentBlockedIds)
            servedTicket = ticket
        }
        _state.update {
            if (cached == null) it.copy(isLoading = true)
            else it.copy(friends = withPresence(servedRoster), isLoading = false)
        }
    }

    /** Pull-to-refresh (iOS `.refreshable { loadFriends(forceNetwork: true) }`): network, never gated by the cache. */
    fun refresh() {
        viewModelScope.launch {
            _state.update { it.copy(isRefreshing = true) }
            try {
                revalidate()
            } finally {
                _state.update { it.copy(isRefreshing = false) }
            }
        }
    }

    private fun refetch() {
        viewModelScope.launch { revalidate() }
    }

    private suspend fun revalidate() {
        val currentUserId = sessionRepository.currentUserId.orEmpty()
        val ticket = friendListRepository.ticket()
        val served = coroutineScope {
            val blocks = async { blockRepository?.listBlocked() }
            val graphCall = async { friendRepository.friendshipGraph(currentUserId) }
            blocks.await()
            graphCall.await()
        }
        when (val graph = served) {
            is NetworkResult.Success -> {
                val blockedIds = blockCache.currentBlockedIds
                val sent = BlockedExclusion.requests(graph.data.sent, blockedIds)
                val received = BlockedExclusion.requests(graph.data.received, blockedIds)
                friendshipCache.hydrate(sent = sent, received = received, ticket = ticket)
                lastReconciledFriendIds = friendshipCache.currentFriendIds
                servedRoster = ContactList.fromAcceptedRequests(received + sent, currentUserId)
                servedTicket = ticket
                val persisted = servedRoster
                _state.update { it.copy(friends = withPresence(persisted), isLoading = false, errorMessage = null) }
                friendListRepository.persist(persisted, ticket)
            }
            is NetworkResult.Failure -> _state.update {
                it.copy(
                    isLoading = false,
                    errorMessage = if (it.friends.isEmpty()) graph.error.message else it.errorMessage,
                )
            }
        }
    }

    private fun observeFriendshipCache() {
        viewModelScope.launch {
            friendshipCache.version.drop(1).collect { onFriendshipCacheChanged() }
        }
    }

    /**
     * Superpose la carte de présence UNIQUE de la session ([PresenceStore.entries] : `user:status`,
     * `presence:snapshot`, frappe) sur le carnet — sans cela un ami qui passe en ligne ne se
     * peindrait qu'au prochain `/friends`. La carte est gardée en état : un carnet ouvert après le
     * snapshot la voit déjà.
     */
    private fun observePresence() {
        viewModelScope.launch {
            presenceStore.entries.collect { entries ->
                _state.update { it.copy(friends = PresenceOverlay.apply(servedRoster, entries)) }
            }
        }
    }

    /**
     * `user:updated` (nom, photo) repeint la ligne en place — sans relecture du carnet. Le carnet
     * SERVI est repeint (et réécrit en base) : la carte de présence se recouvre ensuite par-dessus.
     */
    private fun observeUserUpdates() {
        val updates = messageSocket?.userUpdated ?: return
        viewModelScope.launch {
            updates.collect { event ->
                try {
                    repaint(event)
                } catch (cancelled: kotlinx.coroutines.CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    Unit
                }
            }
        }
    }

    private suspend fun repaint(event: UserUpdatedEvent) {
        val ticket = servedTicket
        if (ticket != friendListRepository.ticket()) return
        var changed = false
        val next = servedRoster.map { friend ->
            event.repainted(friend)?.also { changed = true } ?: friend
        }
        if (!changed) return
        servedRoster = next
        _state.update { it.copy(friends = withPresence(next)) }
        friendListRepository.persist(next, ticket)
    }

    private fun withPresence(friends: List<FriendRequestUser>): List<FriendRequestUser> =
        PresenceOverlay.apply(friends, presenceStore.entriesNow())

    private suspend fun onFriendshipCacheChanged() {
        val cacheIds = friendshipCache.currentFriendIds
        if (cacheIds == lastReconciledFriendIds) return
        lastReconciledFriendIds = cacheIds

        val current = servedRoster
        val result = ContactList.reconcile(current, cacheIds)
        if (result.friends != current) {
            servedRoster = result.friends
            _state.update { it.copy(friends = withPresence(result.friends)) }
            val ticket = servedTicket
            viewModelScope.launch { friendListRepository.persist(result.friends, ticket) }
        }
        if (result.needsRefetch) refetch()
    }
}
