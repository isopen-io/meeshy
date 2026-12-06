package me.meeshy.app.profile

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
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.profile.InCommonDigest
import me.meeshy.sdk.model.profile.InCommonMediaKind
import me.meeshy.sdk.model.profile.UserInCommon
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.user.UserInCommonRepository

/** « En commun » de [userId] : la lecture rangée ou servie, `null` tant qu'aucune n'est arrivée (jamais un faux « rien »). */
@Immutable
data class ProfileInCommonState(
    val userId: String? = null,
    val inCommon: UserInCommon? = null,
    val filter: InCommonMediaKind? = null,
) {
    /** Le filtre montré : celui choisi s'il est servi, sinon le premier type servi. */
    fun shownFilter(digest: InCommonDigest): InCommonMediaKind? =
        filter?.takeIf { it in digest.mediaFilters } ?: digest.defaultFilter
}

/**
 * « En commun » sur la fiche d'un autre (miroir de `ProfileInCommonModel` iOS) : le cache d'abord, peint sans attendre,
 * revalidé en silence ; un échec réseau garde ce qui est à l'écran et ne dit rien. La lecture d'une AUTRE personne n'est
 * jamais montrée : changer de fiche remet l'état à zéro avant de lire.
 */
@HiltViewModel
class ProfileInCommonViewModel @Inject constructor(
    private val repository: UserInCommonRepository,
) : ViewModel() {

    private val _state = MutableStateFlow(ProfileInCommonState())
    val state: StateFlow<ProfileInCommonState> = _state.asStateFlow()

    private var loadJob: Job? = null
    private var loadedFor: String? = null

    /** Peint le cache s'il y en a un, puis relit ; sans effet si cette fiche est déjà chargée ou en route, sauf [force]. */
    fun load(userId: String, force: Boolean = false) {
        if (userId.isBlank()) return
        if (!force && loadedFor == userId) return
        if (_state.value.userId != userId) {
            _state.value = ProfileInCommonState(userId = userId, inCommon = repository.cached(userId))
        }
        loadedFor = userId
        loadJob?.cancel()
        loadJob = viewModelScope.launch {
            val result = try {
                repository.fetch(userId)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
            if (result is NetworkResult.Success) {
                _state.update { if (it.userId == userId) it.copy(inCommon = result.data) else it }
            } else if (loadedFor == userId) {
                loadedFor = null
            }
        }
    }

    fun select(kind: InCommonMediaKind) {
        _state.update { it.copy(filter = kind) }
    }
}
