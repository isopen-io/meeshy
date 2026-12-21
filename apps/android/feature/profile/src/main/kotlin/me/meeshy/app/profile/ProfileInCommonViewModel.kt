package me.meeshy.app.profile

import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import me.meeshy.core.common.DefaultDispatcher
import me.meeshy.sdk.model.profile.InCommonDigest
import me.meeshy.sdk.model.profile.InCommonMedia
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
    /** Les pages demandées pour un type que la première page ne couvrait pas ; la revalidation ne les efface pas. */
    val pages: Map<InCommonMediaKind, List<InCommonMedia>> = emptyMap(),
) {
    /** Le filtre montré : celui choisi s'il est servi, sinon le premier type servi. */
    fun shownFilter(digest: InCommonDigest): InCommonMediaKind? =
        filter?.takeIf { it in digest.mediaFilters } ?: digest.defaultFilter

    /** Les médias d'un type : sa page si elle est arrivée, sinon ceux de la première page. */
    fun media(kind: InCommonMediaKind, digest: InCommonDigest): List<InCommonMedia> = pages[kind] ?: digest.media(kind)
}

/**
 * « En commun » sur la fiche d'un autre (miroir de `ProfileInCommonModel` iOS) : le cache d'abord, peint sans attendre,
 * revalidé en silence ; un échec réseau garde ce qui est à l'écran et ne dit rien. La lecture d'une AUTRE personne n'est
 * jamais montrée : changer de fiche remet l'état à zéro avant de lire. Un filtre de médias que la première page ne couvre
 * pas demande sa page au serveur, sans effacer la grille.
 */
@HiltViewModel
class ProfileInCommonViewModel @Inject constructor(
    private val repository: UserInCommonRepository,
    @DefaultDispatcher private val work: CoroutineDispatcher = Dispatchers.Default,
) : ViewModel() {

    private val _state = MutableStateFlow(ProfileInCommonState())
    val state: StateFlow<ProfileInCommonState> = _state.asStateFlow()

    private var loadJob: Job? = null
    private var loadedFor: String? = null
    private val pageJobs = mutableMapOf<InCommonMediaKind, Job>()

    /** Peint le cache s'il y en a un, puis relit ; sans effet si cette fiche est déjà chargée ou en route, sauf [force]. */
    fun load(userId: String, force: Boolean = false) {
        if (userId.isBlank()) return
        if (!force && loadedFor == userId) return
        if (_state.value.userId != userId) {
            pageJobs.values.forEach { it.cancel() }
            pageJobs.clear()
            _state.value = ProfileInCommonState(userId = userId, inCommon = repository.cached(userId))
        }
        loadedFor = userId
        loadJob?.cancel()
        loadJob = viewModelScope.launch {
            val result = try {
                withContext(work) { repository.fetch(userId) }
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
        val current = _state.value
        val userId = current.userId ?: return
        val media = current.inCommon?.media ?: return
        if (kind in current.pages || pageJobs[kind]?.isActive == true) return
        if (media.shownItems.count { it.kind == kind } >= (media.countsByKind[kind] ?: 0)) return
        pageJobs[kind] = viewModelScope.launch {
            val result = try {
                withContext(work) { repository.fetchMediaPage(userId, kind) }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
            if (result is NetworkResult.Success) {
                _state.update { if (it.userId == userId) it.copy(pages = it.pages + (kind to result.data)) else it }
            }
        }
    }
}
