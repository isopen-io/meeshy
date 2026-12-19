package me.meeshy.app.contacts.circles

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.relation.CirclePerson
import me.meeshy.sdk.model.relation.OwnLocationCandidate
import me.meeshy.sdk.model.relation.OwnLocationShareCandidates
import me.meeshy.sdk.model.relation.OwnLocationViewer
import me.meeshy.sdk.model.relation.OwnLocationViewers
import me.meeshy.sdk.model.relation.RelationLink
import me.meeshy.sdk.model.relation.SharedLocationPointReplacement
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import me.meeshy.sdk.model.relation.SharedLocationRoster
import me.meeshy.sdk.model.relation.SharedLocationShareDuration
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.relation.CirclesGateway
import me.meeshy.sdk.relation.SharedLocationShareProblem
import me.meeshy.sdk.relation.SharedLocationSharing

/** Un partage à plusieurs qui attend la réponse à « Montrer ta position réelle ? » : rien n'est parti au-delà du premier. */
data class OwnLocationPendingShare(
    val userIds: List<String>,
    val precision: SharedLocationPrecision,
    val duration: SharedLocationShareDuration,
    val asked: SharedLocationPointReplacement,
)

/** Ce que ma fiche et la feuille de partage peignent. */
data class OwnLocationSharingState(
    val roster: SharedLocationRoster = SharedLocationRoster.EMPTY,
    val viewers: List<OwnLocationViewer> = emptyList(),
    val links: List<RelationLink> = emptyList(),
    val directory: Map<String, CirclePerson> = emptyMap(),
    val isBusy: Boolean = false,
    val problem: SharedLocationShareProblem? = null,
    val replacing: OwnLocationPendingShare? = null,
    val recents: List<String> = emptyList(),
) {
    /** Qui la feuille propose : qui me voit déjà, sinon mes cercles d'Ami au Sang. */
    fun candidates(someone: String): List<OwnLocationCandidate> =
        OwnLocationShareCandidates.make(OwnLocationShareCandidates.ofViewers(viewers, someone), links, directory)
}

/**
 * MA POSITION SUR LA CARTE, SUR ANDROID (#21572, #21573) — iso `UnifiedMapSelfCard` et `ShareMyLocationSheet` (iOS,
 * #21559, #21560). Projette le partage du compte ([SharedLocationSharing]) : qui me voit, nommé par l'annuaire des
 * cercles, et la feuille qui partage ma position à plusieurs. Le partage lui-même vit dans le centre, un par compte :
 * fermer la carte ne l'arrête pas, et la passerelle rejuge la loi à chaque envoi.
 */
@HiltViewModel
class OwnLocationSharingViewModel internal constructor(
    private val sharing: SharedLocationSharing,
    private val circles: CirclesGateway,
    private val recentsStore: OwnLocationRecentsStore,
    private val clock: () -> Long,
) : ViewModel() {

    @Inject
    constructor(
        sharing: SharedLocationSharing,
        circles: CirclesGateway,
        @ApplicationContext context: Context,
    ) : this(sharing, circles, OwnLocationRecentsStore.of(context), System::currentTimeMillis)

    private val links = MutableStateFlow<List<RelationLink>>(emptyList())
    private val directory = MutableStateFlow<Map<String, CirclePerson>>(emptyMap())
    private val problem = MutableStateFlow<SharedLocationShareProblem?>(null)
    private val replacing = MutableStateFlow<OwnLocationPendingShare?>(null)
    private val recents = MutableStateFlow(recentsStore.ids)

    val state: StateFlow<OwnLocationSharingState> = combine(
        combine(sharing.roster, sharing.isBusy, recents, ::Triple),
        links,
        directory,
        problem,
        replacing,
    ) { (roster, busy, recent), known, people, notice, pending ->
        OwnLocationSharingState(
            roster = roster,
            viewers = OwnLocationViewers.of(roster, clock(), people, known),
            links = known,
            directory = people,
            isBusy = busy,
            problem = notice,
            replacing = pending,
            recents = recent,
        )
    }.stateIn(viewModelScope, SharingStarted.Eagerly, OwnLocationSharingState())

    /** À l'ouverture : la liste gardée, mes cercles (le cache d'abord), puis les noms de qui me voit et de mes proches. */
    fun appeared() {
        sharing.restore()
        viewModelScope.launch {
            circles.cachedLinks()?.let { links.value = it }
            nameEveryone()
            (circles.refreshLinks() as? NetworkResult.Success)?.let { links.value = it.data }
            nameEveryone()
        }
    }

    private suspend fun nameEveryone() {
        val ids = (sharing.roster.value.recipients.map { it.userId } + OwnLocationShareCandidates.circleIds(links.value))
            .distinct()
            .filterNot { it in directory.value }
        if (ids.isEmpty()) return
        val found = circles.people(ids)
        if (found.isNotEmpty()) directory.value = directory.value + found
    }

    /** Partager ma position avec [userIds], à cette précision et pour cette durée ; la permission est déjà demandée. */
    fun share(userIds: Set<String>, precision: SharedLocationPrecision, duration: SharedLocationShareDuration) {
        viewModelScope.launch { send(userIds.toList(), precision, duration, replacing = null) }
    }

    /** « Montrer ma position réelle » : le partage en attente repart, chacun avec la question posée. */
    fun confirmReplacingPoint() {
        val pending = replacing.value ?: return
        replacing.value = null
        viewModelScope.launch { send(pending.userIds, pending.precision, pending.duration, pending.asked) }
    }

    /** « Garder le point choisi » : rien ne part. */
    fun keepChosenPoint() {
        replacing.value = null
    }

    fun stop(userId: String) {
        viewModelScope.launch { problem.value = sharing.stopSharing(userId) }
    }

    fun consumeProblem() {
        problem.value = null
    }

    private suspend fun send(
        userIds: List<String>,
        precision: SharedLocationPrecision,
        duration: SharedLocationShareDuration,
        replacing: SharedLocationPointReplacement?,
    ) {
        userIds.forEachIndexed { index, id ->
            when (val answer = sharing.share(id, precision, duration, replacing)) {
                null -> {
                    recents.value = recentsStore.remember(listOf(id))
                }
                is SharedLocationShareProblem.ReplacesChosenPoint -> {
                    this.replacing.value = OwnLocationPendingShare(userIds.drop(index), precision, duration, answer.asked)
                    return
                }
                else -> {
                    problem.value = answer
                    return
                }
            }
        }
    }
}
