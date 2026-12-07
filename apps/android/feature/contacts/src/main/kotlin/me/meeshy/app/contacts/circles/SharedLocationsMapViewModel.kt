package me.meeshy.app.contacts.circles

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.relation.CirclePerson
import me.meeshy.sdk.model.relation.SharedLocationBounds
import me.meeshy.sdk.model.relation.SharedLocationAskFeedback
import me.meeshy.sdk.model.relation.SharedLocationAsks
import me.meeshy.sdk.model.relation.SharedLocationEndedPin
import me.meeshy.sdk.model.relation.SharedLocationPin
import me.meeshy.sdk.model.relation.SharedLocationRequestKind
import me.meeshy.sdk.model.relation.SharedLocationRequestOutcome
import me.meeshy.sdk.model.relation.SharedLocationsMap
import me.meeshy.sdk.network.NetworkMonitor
import me.meeshy.sdk.relation.CirclesGateway
import me.meeshy.sdk.relation.SharedLocationsGateway

/**
 * LA CARTE DES POSITIONS QU'ON ME PARTAGE, SUR ANDROID (#16985) — iso `SharedLocationsMapViewModel.swift` (#16983).
 *
 * - Elle PROJETTE le magasin du SDK ([SharedLocationsGateway]) : le serveur a déjà tronqué chaque position à la précision
 *   que son émetteur m'a donnée ; ce modèle ne rend rien plus fin, ne garde rien sur le disque et ne rejuge rien.
 * - Cache d'abord : le magasin se peint dès l'ouverture ; le rattrapage du MONDE à l'apparition efface une fin manquée
 *   carte fermée, puis seule l'emprise visible est redemandée, après un temps de calme (un glisser ne fait pas une requête
 *   par image).
 * - Les noms viennent de l'annuaire des cercles ; une personne inconnue reste sans nom (l'écran dit « Quelqu'un »).
 * - Un partage qui n'est plus servi reste au rail, estompé, jusqu'à ce qu'il revienne ou qu'il ait vieilli (#22646, iso
 *   `SharedLocationEndingsLog`) ; « Redemander » le lui demande une fois (`kind: reask`).
 */
@HiltViewModel
class SharedLocationsMapViewModel internal constructor(
    private val live: SharedLocationsGateway,
    private val people: suspend (List<String>) -> Map<String, CirclePerson>,
    private val calmMillis: Long,
    private val ask: suspend (String, SharedLocationRequestKind) -> SharedLocationRequestOutcome = { _, _ -> SharedLocationRequestOutcome.FAILED },
    private val online: StateFlow<Boolean> = MutableStateFlow(true),
) : ViewModel() {

    @Inject
    constructor(live: SharedLocationsGateway, circles: CirclesGateway, network: NetworkMonitor) :
        this(live, circles::people, CALM_MILLIS, ask = circles::requestLocation, online = network.isOnline)

    private val known = MutableStateFlow<Map<String, CirclePerson>>(emptyMap())
    private val _asks = MutableStateFlow(SharedLocationAsks())
    private val _askNotice = MutableStateFlow<SharedLocationAskFeedback?>(null)
    private var pending: Job? = null
    private val _peopleFailed = MutableStateFlow(false)
    private var worldReached = false

    /**
     * Le dernier rattrapage du MONDE n'a rien servi (#22678, iso `peopleState == .error` d'iOS) : la bannière « Personnes »
     * le dit, avec Réessayer. Un rattrapage d'emprise en panne ne dit rien (le suivant le rejoue au prochain glisser), et
     * hors ligne rien ne part : seule la bannière hors ligne parle.
     */
    val peopleFailed: StateFlow<Boolean> = _peopleFailed.asStateFlow()

    /**
     * Les partages qui viennent de finir, du plus récent au plus ancien : estompés au rail, jamais une position. Le journal
     * vit avec le magasin (#22679) : un partage fini carte fermée est au rail à l'ouverture.
     */
    val ended: StateFlow<List<SharedLocationEndedPin>> = combine(live.endings, known) { finished, names ->
        SharedLocationsMap.ended(finished, names)
    }.stateIn(viewModelScope, SharingStarted.Eagerly, SharedLocationsMap.ended(live.endings.value, emptyMap()))

    /** Ceux à qui « Redemander » est parti : leur entrée du rail le dit, la demande ne repart pas. */
    val asked: StateFlow<Set<String>> = _asks.map { it.asked }.stateIn(viewModelScope, SharingStarted.Eagerly, emptySet())

    /**
     * Ce qu'une demande qui n'a pas abouti dit dans la carte (#22679) : déjà demandé il y a peu, pas de connexion, pas
     * partie, pas encore possible. Un toast passerait sous la carte plein écran : la carte le dit elle-même.
     */
    val askNotice: StateFlow<SharedLocationAskFeedback?> = _askNotice.asStateFlow()

    /** « Redemander » existe-t-il encore pour cette personne ? Une personne qui a fermé la demande le perd, sans raison. */
    fun reaskable(userId: String): Boolean = _asks.value.offers(userId)

    /** Les demandes en flux (demandées, fermées, servies) : le rail s'y recompose. */
    val reasks: StateFlow<SharedLocationAsks> = _asks.asStateFlow()

    val pins: StateFlow<List<SharedLocationPin>> = combine(live.byUser, known) { byUser, names ->
        SharedLocationsMap.pins(byUser, names)
    }.stateIn(viewModelScope, SharingStarted.Eagerly, SharedLocationsMap.pins(live.byUser.value, emptyMap()))

    init {
        viewModelScope.launch {
            live.endings.collect { finished -> name(finished.endedAtMillis.keys) }
        }
        viewModelScope.launch {
            var wasOnline = online.value
            online.collect { isOnline ->
                if (isOnline && !wasOnline && !worldReached) catchUpWorld()
                wasOnline = isOnline
            }
        }
        viewModelScope.launch {
            live.byUser.collect { byUser -> name(byUser.keys) }
        }
    }

    /**
     * Quand le serveur a servi chaque position pour la dernière fois ; une personne absente : inconnue, la feuille n'affirme
     * aucune fraîcheur. Un FLUX à part des épingles : une position reservie au même endroit ne change aucune épingle (la
     * carte ne se redessine pas), mais elle rajeunit la fraîcheur que la feuille affiche.
     */
    val updatedAt: StateFlow<Map<String, Long>> = live.byUser
        .map { byUser -> byUser.mapValues { it.value.updatedAtMillis } }
        .stateIn(viewModelScope, SharingStarted.Eagerly, live.byUser.value.mapValues { it.value.updatedAtMillis })

    /** À l'apparition : le monde fait foi, une fin survenue carte fermée s'efface partout. */
    fun appeared() {
        catchUpWorld()
    }

    /** « Réessayer » sur la bannière « Personnes » : le monde se redemande, sans attendre le calme. */
    fun retryPeople() {
        catchUpWorld()
    }

    private fun catchUpWorld() {
        if (!online.value) return
        viewModelScope.launch {
            val served = live.catchUp(null)
            if (served) worldReached = true
            _peopleFailed.value = !served
        }
    }

    /**
     * Une fiche s'ouvre sur [userId] (#20242) : la fiche s'ouvre souvent avant que le magasin ne soit rattrapé (démarrage
     * à froid, socket pas encore accrochée, rattrapage d'accrochage tombé en panne et jamais rejoué). Une personne ABSENTE
     * du magasin déclenche donc un rattrapage du monde ; la lecture des épingles étant vivante, sa carte paraît dès qu'il
     * arrive. Une personne tenue n'en déclenche aucun.
     */
    fun ensure(userId: String) {
        if (live.byUser.value.containsKey(userId)) return
        viewModelScope.launch { live.catchUp(null) }
    }

    /**
     * « Redemander » à quelqu'un dont le partage a fini : une seule demande ; le geste se voit aussitôt (« Demandé »), le
     * réseau confirme, un échec le défait et se dit ([askNotice]). Hors ligne, rien ne part et la carte le dit.
     */
    fun reask(userId: String) {
        request(userId, SharedLocationRequestKind.REASK)
    }

    /** « Demander à prolonger » un partage en cours (#22569) : la même demande unique par personne que « Redemander ». */
    fun extend(userId: String) {
        request(userId, SharedLocationRequestKind.EXTEND)
    }

    private fun request(userId: String, kind: SharedLocationRequestKind) {
        if (!_asks.value.canAsk(userId)) return
        if (!online.value) {
            _askNotice.value = SharedLocationAskFeedback.OFFLINE
            return
        }
        _asks.update { it.begin(userId) }
        viewModelScope.launch {
            val outcome = ask(userId, kind)
            val (next, feedback) = _asks.value.settle(userId, outcome)
            _asks.value = next
            _askNotice.value = feedback?.takeIf { it.isSaid }
        }
    }

    /** L'avis d'une demande a été lu (ou son temps est passé) : il s'efface. */
    fun consumeAskNotice() {
        _askNotice.value = null
    }

    /** Les noms de l'annuaire pour ceux qu'on ne connaît pas encore : une personne inconnue reste « Quelqu'un ». */
    private suspend fun name(ids: Collection<String>) {
        val unnamed = ids.filterNot { it in known.value }
        if (unnamed.isEmpty()) return
        val found = people(unnamed)
        if (found.isNotEmpty()) known.update { it + found }
    }

    /** L'emprise visible a bougé : un seul rattrapage, sur la dernière emprise, après le calme. */
    fun regionChanged(bounds: SharedLocationBounds?) {
        pending?.cancel()
        pending = viewModelScope.launch {
            delay(calmMillis)
            live.catchUp(bounds)
        }
    }

    private companion object {
        const val CALM_MILLIS = 300L
    }
}
