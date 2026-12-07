package me.meeshy.app.conversations.links

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.link.LinkStatsRepository
import me.meeshy.sdk.link.LinksCache
import me.meeshy.sdk.model.LinkStatsSnapshot
import me.meeshy.sdk.model.links.LinksHubSummary
import me.meeshy.sdk.model.links.LinksProfileLink
import me.meeshy.sdk.model.profile.MyAddress
import me.meeshy.sdk.model.profile.MyAddressDraft
import me.meeshy.sdk.profile.MyAddressRefusal
import me.meeshy.sdk.profile.MyAddressWrite
import me.meeshy.sdk.profile.MyAddressesRepository
import me.meeshy.sdk.profile.MyAddressesWriter
import me.meeshy.sdk.session.SessionRepository
import javax.inject.Inject

data class LinksHubUiState(
    val figures: LinkStatsSnapshot = LinkStatsSnapshot(),
    val isRefreshing: Boolean = false,
    /** Mon lien de profil et son QR ; `null` sans pseudo partageable. */
    val profileLink: LinksProfileLink? = null,
    /** « Mes adresses » ; vide tant que le serveur n'en sert pas : la section n'apparaît alors pas. */
    val addresses: List<MyAddress> = emptyList(),
)

/** Ce que l'écran dit une fois, hors de la liste : un geste sur « Mes adresses » que le serveur a refusé, tout de suite ou au rejeu. */
sealed interface LinksHubEvent {
    data class AddressRefused(val reason: MyAddressRefusal) : LinksHubEvent
}

/**
 * Le hub « Mes liens » : les quatre cartes se peignent d'abord du dernier tableau en cache, puis les
 * quatre sources se rechargent EN PARALLÈLE ([LinkStatsRepository.load]). Une source qui échoue garde
 * son ancien chiffre — jamais un zéro inventé. Mon lien de profil SUIT la session (aucune attente, et un pseudo changé change
 * le QR sans rechargement) ; « Mes adresses » se peignent du cache avant de se revalider ; un échec garde la liste d'avant.
 */
@HiltViewModel
class LinksHubViewModel @Inject constructor(
    private val stats: LinkStatsRepository,
    private val cache: LinksCache,
    private val addresses: MyAddressesRepository,
    private val writer: MyAddressesWriter,
    private val session: SessionRepository,
) : ViewModel() {

    private val _state = MutableStateFlow(
        LinksHubUiState(
            figures = cache.figures() ?: LinkStatsSnapshot(),
            profileLink = LinksProfileLink.from(session.currentUser.value?.username),
            addresses = addresses.cached().orEmpty(),
        ),
    )
    val state: StateFlow<LinksHubUiState> = _state.asStateFlow()

    private val _events = Channel<LinksHubEvent>(Channel.BUFFERED)
    val events: Flow<LinksHubEvent> = _events.receiveAsFlow()

    private var job: Job? = null

    init {
        viewModelScope.launch {
            addresses.addresses.collect { list -> _state.update { it.copy(addresses = list.orEmpty()) } }
        }
        viewModelScope.launch { writer.settled.collect { addresses.refresh() } }
        viewModelScope.launch { writer.refused.collect { _events.send(LinksHubEvent.AddressRefused(it)) } }
        viewModelScope.launch {
            session.currentUser
                .map { LinksProfileLink.from(it?.username) }
                .distinctUntilChanged()
                .collect { link -> _state.update { it.copy(profileLink = link) } }
        }
        refresh()
    }

    fun refresh() {
        if (job?.isActive == true) return
        _state.update { it.copy(isRefreshing = true) }
        job = viewModelScope.launch {
            val freshAddresses = async { addresses.refresh() }
            val fresh = stats.load()
            val merged = LinksHubSummary.merge(_state.value.figures, fresh)
            cache.putFigures(merged)
            freshAddresses.await()
            _state.update { it.copy(figures = merged, isRefreshing = false) }
        }
    }

    fun addAddress(draft: MyAddressDraft) = write { writer.add(draft) }

    fun editAddress(id: String, draft: MyAddressDraft) = write { writer.edit(id, draft) }

    fun setAddressShown(id: String, shown: Boolean) = write { writer.setShown(id, shown) }

    fun deleteAddress(id: String) = write { writer.remove(id) }

    fun moveAddress(from: Int, to: Int) = write { writer.move(from, to) }

    /** L'écran a déjà peint le geste (écriture optimiste du rédacteur) : seul un refus se dit, une écriture en file reste silencieuse. */
    private fun write(gesture: suspend () -> MyAddressWrite) {
        viewModelScope.launch {
            val outcome = gesture()
            if (outcome is MyAddressWrite.Refused) _events.send(LinksHubEvent.AddressRefused(outcome.reason))
        }
    }
}
