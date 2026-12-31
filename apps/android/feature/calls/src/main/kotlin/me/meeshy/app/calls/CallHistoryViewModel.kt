package me.meeshy.app.calls

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.call.CallHistoryRepository
import me.meeshy.sdk.model.call.CallJournalQuery
import me.meeshy.sdk.model.call.CallRecord
import me.meeshy.sdk.net.NetworkResult
import javax.inject.Inject

/**
 * UDF ViewModel for the recent/missed-calls list — port of the iOS call-history
 * screen. Cache-first: the cached journal paints immediately from
 * [CallHistoryRepository.historyStream] (SWR), older pages are appended via
 * [CallHistoryRepository.fetchPage], and the missed-only filter is applied
 * client-side (instant, with the video filter, the typed name and the erased lines), paging on by itself when the loaded pages hold too few. All list algebra lives in the pure
 * [CallHistoryList]; this class only orchestrates intents and side-effects.
 */
@OptIn(FlowPreview::class)
@HiltViewModel
class CallHistoryViewModel @Inject constructor(
    private val repository: CallHistoryRepository,
    private val names: CallNamePrivacy = CallNamePrivacy.None,
) : ViewModel() {

    private val _state = MutableStateFlow(CallHistoryUiState())
    val state: StateFlow<CallHistoryUiState> = _state.asStateFlow()

    /** Authoritative cache head; [CallHistoryUiState.records] is the derived view. */
    private var streamRecords: List<CallRecord> = emptyList()

    /** Older pages appended by [loadMoreIfNeeded]. */
    private var pagedRecords: List<CallRecord> = emptyList()

    /** Cursor for the next [CallHistoryRepository.fetchPage]; `null` starts at the head. */
    private var nextCursor: String? = null

    /** Lines erased by the reader that the gateway has not confirmed yet — they stay off the list. */
    private var hiddenIds: Set<String> = emptySet()

    /** What the reader asks for now; the server search follows it after [SEARCH_DEBOUNCE_MS]. */
    private val queryFlow = MutableStateFlow(CallJournalQuery())

    /** The gateway's answer for ONE query: only shown while it is still the query on screen. */
    private var searched: Pair<CallJournalQuery, List<CallRecord>>? = null

    init {
        viewModelScope.launch {
            queryFlow
                .debounce { if (it.foldedSearch.isEmpty()) 0L else SEARCH_DEBOUNCE_MS }
                .distinctUntilChanged()
                .collectLatest { searchServer(it) }
        }
        viewModelScope.launch { names.changes.drop(1).collect { _state.update { it.withVisible() } } }
        viewModelScope.launch {
            repository.historyStream(
                onSyncError = { error ->
                    _state.update {
                        it.copy(errorMessage = error.message, isSyncing = false, showSkeleton = false)
                    }
                },
            ).collect { result ->
                streamRecords = result.recordsOr(streamRecords)
                _state.update { it.applyResultFlags(result).withVisible() }
            }
        }
    }

    /**
     * Toggles the missed-only filter and re-derives the visible list. The filter is
     * client-side, so a head page without missed calls would leave the list empty
     * and nothing on screen to trigger the next page: [fillFilteredList] pages on by
     * itself until it finds enough missed calls, runs out of pages, or fails.
     */
    fun setMissedOnly(value: Boolean) {
        _state.update { it.copy(missedOnly = value).withVisible() }
        queryFlow.value = _state.value.query
        fillFilteredList()
    }

    /** Le filtre « Vidéo » (iOS `setType(.video)`) : local et immédiat, la liste se remplit en paginant. */
    fun setVideoOnly(value: Boolean) {
        _state.update { it.copy(videoOnly = value).withVisible() }
        queryFlow.value = _state.value.query
        fillFilteredList()
    }

    /** Le nom tapé : la liste répond à chaque frappe sur les lignes déjà chargées, puis pagine si besoin. */
    fun setSearchQuery(value: String) {
        _state.update { it.copy(searchQuery = value).withVisible() }
        queryFlow.value = _state.value.query
        fillFilteredList()
    }

    /**
     * Efface UNE ligne de MON journal (les autres participants gardent le leur). Optimiste : la
     * ligne part tout de suite ; si la passerelle refuse, elle revient à sa place et la bannière
     * d'échec se lève.
     */
    fun hide(callId: String) = erase(listOf(callId)) { repository.hide(callId) }

    /** Efface TOUT mon journal, avec le même retour arrière que [hide]. */
    fun clearAll() {
        val ids = (streamRecords + pagedRecords).map { it.callId }
        if (ids.isEmpty()) return
        erase(ids) { repository.clearAll() }
    }

    /**
     * Asks the gateway for [query] over the whole window (`q`, server side). Typing already
     * answered from the loaded lines; this completes the list with older matches. A failure
     * (offline) leaves the local answer in place, silently — typing never raises an error.
     */
    private suspend fun searchServer(query: CallJournalQuery) {
        if (query.foldedSearch.isEmpty()) {
            searched = null
            _state.update { it.withVisible() }
            return
        }
        try {
            repository.journalStream(query, UNKNOWN_PEER).collect { result ->
                if (queryFlow.value != query) return@collect
                val answer = when (result) {
                    is CacheResult.Fresh -> result.value
                    is CacheResult.Stale -> result.value
                    is CacheResult.Syncing -> result.value
                    CacheResult.Empty -> null
                    is CacheResult.Failed -> result.value
                } ?: return@collect
                searched = query to answer
                _state.update { it.withVisible() }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            return
        }
    }

    fun dismissEraseFailure() {
        _state.update { it.copy(eraseFailed = false) }
    }

    private fun erase(callIds: List<String>, remote: suspend () -> NetworkResult<*>) {
        val gone = callIds.toSet()
        hiddenIds = hiddenIds + gone
        _state.update { it.copy(eraseFailed = false).withVisible() }
        viewModelScope.launch {
            val applied = try {
                remote() is NetworkResult.Success
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                false
            }
            if (applied) return@launch
            hiddenIds = hiddenIds - gone
            _state.update { it.copy(eraseFailed = true).withVisible() }
        }
    }

    /** « Réessayer » : revalidates an empty journal, else refetches the page that failed. */
    fun retry() {
        _state.update { it.copy(errorMessage = null) }
        if (streamRecords.isEmpty() && pagedRecords.isEmpty()) refresh() else loadMore()
    }

    /**
     * Infinite-scroll trigger: once [callId] is within [LOAD_MORE_THRESHOLD] of the
     * visible tail and more pages remain, fetch the next page and append it
     * (de-duplicated by [CallHistoryList.combine]). Re-entrancy is guarded by
     * [CallHistoryUiState.isLoadingMore]; a failure surfaces a message and the
     * next scroll re-triggers the fetch.
     */
    fun loadMoreIfNeeded(callId: String) {
        val current = _state.value
        val index = current.records.indexOfFirst { it.callId == callId }
        if (index < 0 || index < current.records.size - LOAD_MORE_THRESHOLD) return
        loadMore()
    }

    /**
     * Fetches the next older page when more remain and none is in flight — the
     * list footer's trigger, also used by [retry] and the missed-filter fill.
     */
    fun loadMore() = fetchNextPage(fillBudget = 0)

    private fun fetchNextPage(fillBudget: Int) {
        val current = _state.value
        if (!current.hasMore || current.isLoadingMore) return

        _state.update { it.copy(isLoadingMore = true) }
        viewModelScope.launch {
            var succeeded = false
            try {
                when (val result = repository.fetchPage(cursor = nextCursor)) {
                    is NetworkResult.Success -> {
                        nextCursor = result.data.nextCursor
                        pagedRecords = pagedRecords + result.data.records
                        _state.update { it.copy(hasMore = result.data.hasMore, errorMessage = null).withVisible() }
                        succeeded = true
                    }
                    is NetworkResult.Failure ->
                        _state.update { it.copy(errorMessage = result.error.message) }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _state.update { it.copy(errorMessage = e.message) }
            } finally {
                _state.update { it.copy(isLoadingMore = false) }
            }
            if (succeeded && fillBudget > 0) fillFilteredList(fillBudget)
        }
    }

    private fun fillFilteredList(budget: Int = MAX_FILL_PAGES) {
        val current = _state.value
        if (!current.isFiltered || current.records.size >= FILL_TARGET) return
        fetchNextPage(fillBudget = budget - 1)
    }

    /**
     * Pull-to-refresh: revalidates the cached head (the stream re-emits) and
     * resets paging so a changed journal is not shown alongside stale older pages.
     * The visible spinner tracks this user gesture only ([isUserRefreshing]);
     * silent background SWR revalidations stay in [isSyncing].
     */
    fun refresh() {
        pagedRecords = emptyList()
        nextCursor = null
        _state.update {
            it.copy(
                errorMessage = null,
                isSyncing = true,
                isUserRefreshing = true,
                hasMore = true,
            ).withVisible()
        }
        viewModelScope.launch {
            try {
                repository.refresh()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _state.update { it.copy(errorMessage = e.message, showSkeleton = false) }
            } finally {
                _state.update { it.copy(isUserRefreshing = false, isSyncing = false) }
            }
        }
    }

    /** L'appel tel que sa fiche ouverte a le droit de le montrer, son chat rangé entre-temps compris (#26800). */
    fun shown(record: CallRecord): CallRecord = names.shown(record)

    /** L'appel d'un chat rangé dans le Kernel paraît sans son nom, et jamais dans une recherche (#26800). */
    private fun CallHistoryUiState.withVisible(): CallHistoryUiState {
        val visible = CallHistoryList.visible(
            records = CallHistoryList.combine(streamRecords, pagedRecords),
            query = query,
            hidden = hiddenIds,
            fallbackName = UNKNOWN_PEER,
            searched = searched?.takeIf { it.first == query }?.second.orEmpty(),
        )
        return copy(records = if (isSearching) names.searchable(visible) else visible.map(names::shown))
    }

    /**
     * Maps a [CacheResult]'s SWR flags onto the screen state — skeleton only on a
     * cold, error-free empty cache. The visible list is derived separately by
     * [withVisible] so the missed-only filter never triggers the cold skeleton.
     */
    private fun CallHistoryUiState.applyResultFlags(result: CacheResult<List<CallRecord>>): CallHistoryUiState {
        val combinedEmpty = streamRecords.isEmpty() && pagedRecords.isEmpty()
        return when (result) {
            is CacheResult.Fresh -> copy(isSyncing = false, showSkeleton = false, errorMessage = null)
            is CacheResult.Stale -> copy(isSyncing = true, showSkeleton = false)
            is CacheResult.Syncing -> copy(
                isSyncing = true,
                showSkeleton = result.value == null && combinedEmpty && errorMessage == null,
            )
            CacheResult.Empty -> copy(isSyncing = false, showSkeleton = errorMessage == null)
            is CacheResult.Failed -> copy(isSyncing = false, showSkeleton = false, errorMessage = result.error.message)
        }
    }

    private companion object {
        const val LOAD_MORE_THRESHOLD = 5

        /** IOS `CallsViewModel` waits this long after the last keystroke before asking the gateway. */
        const val SEARCH_DEBOUNCE_MS = 250L

        /** Le repli de nom de `CallRecord.displayName` — ce que la recherche compare quand un appel n'a pas de nom. */
        const val UNKNOWN_PEER = "Inconnu"

        /** Missed calls the filter tries to show before it stops paging on its own. */
        const val FILL_TARGET = 10

        /** Upper bound of pages one filter toggle may fetch by itself. */
        const val MAX_FILL_PAGES = 10
    }
}

/** Extracts the list carried by a [CacheResult], keeping [fallback] when a sync carries no value yet. */
private fun CacheResult<List<CallRecord>>.recordsOr(fallback: List<CallRecord>): List<CallRecord> = when (this) {
    is CacheResult.Fresh -> value
    is CacheResult.Stale -> value
    is CacheResult.Syncing -> value ?: fallback
    CacheResult.Empty -> emptyList()
    is CacheResult.Failed -> value ?: fallback
}
