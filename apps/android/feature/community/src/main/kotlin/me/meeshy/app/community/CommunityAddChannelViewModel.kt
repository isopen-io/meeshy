package me.meeshy.app.community

import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.community.CommunityCacheRepository
import me.meeshy.sdk.community.CommunityRepository
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.sdk.lock.nameable
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.CommunityAdditionBudget
import me.meeshy.sdk.model.CommunityChannelPicker
import me.meeshy.sdk.model.CommunityPaging
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.theme.displayTitle
import javax.inject.Inject

@Immutable
data class CommunityChannelCandidate(val id: String, val title: String, val memberCount: Int?, val belongsToOtherCommunity: Boolean)

@Immutable
data class CommunityAddChannelUiState(
    val candidates: List<CommunityChannelCandidate> = emptyList(),
    val query: String = "",
    val isLoading: Boolean = true,
    val addingId: String? = null,
    val pendingMove: CommunityChannelCandidate? = null,
    val errorMessage: String? = null,
    val additionRefusal: CommunityAdditionBudget.Refusal? = null,
    val pages: Int = 1,
    val serverHasMore: Boolean = false,
) {
    private val matching: List<CommunityChannelCandidate>
        get() = query.trim().let { q -> if (q.isEmpty()) candidates else candidates.filter { it.title.contains(q, ignoreCase = true) } }

    val visible: List<CommunityChannelCandidate> get() = matching.let { it.take(CommunityPaging.shownCount(it.size, pages)) }
    val revealsMore: Boolean get() = matching.let { CommunityPaging.hasMore(it.size, pages) }
    val hasMore: Boolean get() = revealsMore || serverHasMore
}

sealed interface CommunityAddChannelEffect {
    data object Added : CommunityAddChannelEffect
}

/**
 * Le choix d'une conversation à rattacher (iOS `CommunityAddChannelViewModel`). Le cache local des
 * conversations s'affiche à l'instant (hors ligne compris), puis la passerelle complète la liste page par
 * page, comme iOS : un cache froid ne laisse donc plus la feuille vide. Une ligne servie fait foi sur celle
 * du cache. Les candidates se limitent à celles que la passerelle accepterait ([CommunityChannelPicker]) ; un chat rangé
 * dans le Kernel ne s'y nomme pas (#26785).
 * Une conversation d'une autre communauté demande confirmation.
 */
@HiltViewModel
class CommunityAddChannelViewModel @Inject constructor(
    private val conversations: ConversationRepository,
    private val repository: CommunityRepository,
    private val cache: CommunityCacheRepository,
    private val session: SessionRepository,
    private val locks: ConversationLockStore = InMemoryConversationLockStore(),
) : ViewModel() {

    private val _state = MutableStateFlow(CommunityAddChannelUiState())
    val state: StateFlow<CommunityAddChannelUiState> = _state.asStateFlow()

    private val _effects = Channel<CommunityAddChannelEffect>(Channel.BUFFERED)
    val effects: Flow<CommunityAddChannelEffect> = _effects.receiveAsFlow()

    private var communityId: String = ""
    private var byId: Map<String, ApiConversation> = emptyMap()
    private var serverOffset = 0
    private var fetching = false

    fun start(id: String) {
        if (communityId == id) return
        communityId = id
        viewModelScope.launch {
            val cached = CommunityChannelPicker.candidates(locks.nameable(conversations.cachedConversations().first()), id)
            byId = cached.associateBy { it.id }
            _state.update { it.copy(candidates = cached.map(::candidateOf), isLoading = cached.isEmpty(), serverHasMore = true) }
            fetchServerPage(reveal = false)
        }
    }

    fun onQuery(value: String) = _state.update { it.copy(query = value, pages = 1) }

    fun loadMore() {
        val current = _state.value
        when {
            current.revealsMore -> _state.update { it.copy(pages = it.pages + 1) }
            current.serverHasMore -> viewModelScope.launch { fetchServerPage(reveal = true) }
        }
    }
    fun dismissError() = _state.update { it.copy(errorMessage = null, additionRefusal = null) }
    fun cancelMove() = _state.update { it.copy(pendingMove = null) }

    fun onPick(candidate: CommunityChannelCandidate) {
        if (_state.value.addingId != null) return
        val source = byId[candidate.id] ?: return
        if (CommunityChannelPicker.requiresMoveConfirmation(source, communityId)) {
            _state.update { it.copy(pendingMove = candidate) }
        } else {
            add(candidate)
        }
    }

    fun confirmMove() {
        val pending = _state.value.pendingMove ?: return
        _state.update { it.copy(pendingMove = null) }
        add(pending)
    }

    private fun add(candidate: CommunityChannelCandidate) {
        _state.update { it.copy(addingId = candidate.id, errorMessage = null, additionRefusal = null) }
        viewModelScope.launch {
            when (val result = repository.addConversation(communityId, candidate.id)) {
                is NetworkResult.Success -> {
                    byId[candidate.id]?.let { conversations.remember(it.copy(communityId = communityId)) }
                    cache.refreshChannels(communityId)
                    cache.refreshDetail(communityId)
                    _state.update { s -> s.copy(addingId = null, candidates = s.candidates.filterNot { it.id == candidate.id }) }
                    _effects.send(CommunityAddChannelEffect.Added)
                }
                is NetworkResult.Failure -> {
                    val refusal = result.error.communityAdditionRefusal()
                    _state.update { it.copy(addingId = null, additionRefusal = refusal, errorMessage = result.error.message.takeIf { refusal == null }) }
                }
            }
        }
    }

    private suspend fun fetchServerPage(reveal: Boolean) {
        if (fetching) return
        fetching = true
        repeat(MAX_PAGES_PER_FETCH) {
            when (val result = conversations.listPage(serverOffset, CommunityPaging.CHANNEL_PAGE_SIZE)) {
                is NetworkResult.Failure -> {
                    _state.update { it.copy(isLoading = false, serverHasMore = false) }
                    fetching = false
                    return
                }
                is NetworkResult.Success -> {
                    val page = result.data
                    serverOffset += page.size
                    val gained = absorb(page)
                    val more = page.size >= CommunityPaging.CHANNEL_PAGE_SIZE
                    _state.update { it.copy(isLoading = false, serverHasMore = more, pages = if (reveal && gained) it.pages + 1 else it.pages) }
                    if (gained || !more) {
                        fetching = false
                        return
                    }
                }
            }
        }
        fetching = false
    }

    private fun absorb(page: List<ApiConversation>): Boolean {
        val accepted = CommunityChannelPicker.candidates(locks.nameable(page), communityId).associateBy { it.id }
        val refused = page.mapTo(HashSet()) { it.id } - accepted.keys
        val known = _state.value.candidates.mapTo(HashSet()) { it.id }
        val fresh = accepted.values.filter { it.id !in known }
        byId = byId - refused + accepted
        _state.update { s ->
            val kept = s.candidates.filterNot { it.id in refused }.map { c -> accepted[c.id]?.let(::candidateOf) ?: c }
            s.copy(candidates = kept + fresh.map(::candidateOf))
        }
        return fresh.isNotEmpty()
    }

    private fun candidateOf(c: ApiConversation) =
        CommunityChannelCandidate(c.id, c.displayTitle(session.currentUserId), c.memberCount.takeIf { it > 0 }, c.communityId != null)

    private companion object {
        const val MAX_PAGES_PER_FETCH = 5
    }
}
