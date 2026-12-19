package me.meeshy.app.conversations

import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.cache.valueOrNull
import me.meeshy.sdk.friend.ConnectionActionController
import me.meeshy.sdk.friend.FriendshipCache
import me.meeshy.sdk.friend.SuggestionsRepository
import me.meeshy.sdk.model.friend.FriendSuggestion
import me.meeshy.sdk.model.friend.FriendSuggestionStrip
import me.meeshy.sdk.net.NetworkResult

/** Les cartes de la bande, dans l'ordre servi ; vide = la bande est absente. */
@Immutable
data class FriendSuggestionStripUiState(
    val cards: List<FriendSuggestionStrip.Card> = emptyList(),
)

/**
 * La bande de suggestions d'amis de la liste de conversations (#21316). Cache d'abord : les
 * suggestions du jour en cache se peignent sans attendre, le réseau revalide derrière. Rien n'est
 * lu tant que [start] n'a pas été appelé — seul un nouvel arrivant déclenche la lecture.
 *
 * « Ajouter » passe par le [ConnectionActionController] partagé : la carte dit « En attente » tout
 * de suite et revient à « Ajouter » si l'envoi échoue. « Écarter » retire la carte tout de suite et
 * la remet si la passerelle refuse.
 */
@HiltViewModel
class FriendSuggestionStripViewModel @Inject constructor(
    private val suggestionsRepository: SuggestionsRepository,
    private val friendshipCache: FriendshipCache,
    private val controller: ConnectionActionController,
) : ViewModel() {

    private data class Inputs(
        val served: List<FriendSuggestion> = emptyList(),
        val dismissedIds: Set<String> = emptySet(),
    )

    private val inputs = MutableStateFlow(Inputs())
    private val _state = MutableStateFlow(FriendSuggestionStripUiState())
    val state: StateFlow<FriendSuggestionStripUiState> = _state.asStateFlow()

    private var streamJob: Job? = null

    init {
        viewModelScope.launch {
            friendshipCache.version.drop(1).collect { project() }
        }
    }

    /** Démarre la lecture cache d'abord ; sans effet si elle tourne déjà. */
    fun start() {
        if (streamJob?.isActive == true) return
        streamJob = viewModelScope.launch {
            suggestionsRepository.suggestionsStream().collect { result ->
                val served = result.valueOrNull
                if (served != null) {
                    inputs.update { it.copy(served = served) }
                    project()
                }
            }
        }
    }

    fun add(userId: String) {
        controller.send(userId)
    }

    fun cancel(userId: String) {
        controller.cancel(userId)
    }

    fun dismiss(userId: String) {
        if (userId.isBlank()) return
        inputs.update { it.copy(dismissedIds = it.dismissedIds + userId) }
        project()
        viewModelScope.launch {
            val dismissed = try {
                suggestionsRepository.dismiss(userId) is NetworkResult.Success
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                false
            }
            if (!dismissed) {
                inputs.update { it.copy(dismissedIds = it.dismissedIds - userId) }
                project()
            }
        }
    }

    private fun project() {
        val current = inputs.value
        _state.value = FriendSuggestionStripUiState(
            cards = FriendSuggestionStrip.cards(current.served, current.dismissedIds, friendshipCache::status),
        )
    }
}
