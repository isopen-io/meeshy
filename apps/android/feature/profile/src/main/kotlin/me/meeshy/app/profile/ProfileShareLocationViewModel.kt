package me.meeshy.app.profile

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.relation.LocationAskStatus
import me.meeshy.sdk.model.relation.SharedLocationPointReplacement
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import me.meeshy.sdk.model.relation.SharedLocationRoster
import me.meeshy.sdk.model.relation.SharedLocationShareDuration
import me.meeshy.sdk.relation.LocationAskGateway
import me.meeshy.sdk.relation.SharedLocationKnownPeople
import me.meeshy.sdk.relation.SharedLocationShareProblem
import me.meeshy.sdk.relation.SharedLocationSharing

/** Ce que la ligne « Partager ma position » d'une fiche peint. */
data class ProfileShareLocationState(
    /**
     * Ce que la personne voit de ma position et jusqu'à quand ; `null` : je ne la lui montre pas. Une échéance passée
     * reste là tant que le serveur ne l'a pas soldée : « Arrêter » ne disparaît jamais avant le partage.
     */
    val entry: SharedLocationRoster.Entry? = null,
    val isBusy: Boolean = false,
    /** Ce qui n'a pas abouti, dit une fois puis consommé. */
    val problem: SharedLocationShareProblem? = null,
    /**
     * Le partage montre un point choisi à la main sur un autre appareil (#20212) : le choix fait attend la réponse à
     * « Montrer ta position réelle ? », qui ne vaut que pour le partage qu'elle décrit (#20248). Rien n'est parti.
     */
    val replacingPoint: ProfileShareReplacement? = null,
)

/**
 * La question « Montrer ta position réelle ? » en cours : le choix qui attend, le partage qu'elle décrit ([asked]) et
 * les noms que l'appareil connaît déjà pour nommer ceux qui verront la position réelle.
 */
data class ProfileShareReplacement(
    val choice: ProfileShareChoice,
    val asked: SharedLocationPointReplacement,
    val knownNames: List<Pair<String, String>> = emptyList(),
)

/**
 * Ceux que la question nomme : la personne de la fiche d'abord (son nom vaut celui du carnet), puis les amis du carnet
 * gardé — seulement s'ils voient le point choisi.
 */
fun ProfileShareReplacement.audience(userId: String, displayName: String): SharedLocationPointReplacement.Audience =
    asked.audience(listOf(userId to displayName) + knownNames)

/** Ce que la personne verra de ma position, et pour combien de temps. */
data class ProfileShareChoice(val precision: SharedLocationPrecision, val duration: SharedLocationShareDuration)

/**
 * « Partager ma position » sur la fiche d'un Ami (#16985), iso `ProfileShareLocationRow.swift` (#16983). La ligne ne
 * paraît que dès Ami (`SharedLocationOfferRule`) ; la passerelle rejuge la loi à chaque envoi. Le partage lui-même vit
 * dans [SharedLocationSharing], un par compte : quitter la fiche ne l'arrête pas. « Tu es où ? » (#23317) se pose à côté :
 * la demande part par [LocationAskGateway], et son issue se dit sous les gestes ([askStatus]).
 */
@HiltViewModel
class ProfileShareLocationViewModel @Inject constructor(
    private val sharing: SharedLocationSharing,
    private val knownPeople: SharedLocationKnownPeople = SharedLocationKnownPeople.NONE,
    private val asking: LocationAskGateway = LocationAskGateway.NONE,
) : ViewModel() {

    private val userId = MutableStateFlow<String?>(null)
    private val problem = MutableStateFlow<SharedLocationShareProblem?>(null)
    private val replacing = MutableStateFlow<ProfileShareReplacement?>(null)
    private val ask = MutableStateFlow(LocationAskStatus())

    /** « Tu es où ? » : « Demande envoyée » dès le geste, puis ce que la passerelle en a dit. */
    val askStatus: StateFlow<LocationAskStatus> = ask.asStateFlow()

    val state: StateFlow<ProfileShareLocationState> =
        combine(userId, sharing.roster, sharing.isBusy, problem, replacing) { id, roster, busy, notice, pending ->
            ProfileShareLocationState(
                entry = id?.let { roster.entry(it) },
                isBusy = busy,
                problem = notice,
                replacingPoint = pending,
            )
        }.stateIn(viewModelScope, SharingStarted.Eagerly, ProfileShareLocationState())

    fun load(userId: String) {
        sharing.restore()
        this.userId.value = userId
    }

    /** Après le choix de la feuille : la permission a déjà été demandée par l'écran. */
    fun share(precision: SharedLocationPrecision, duration: SharedLocationShareDuration) {
        send(ProfileShareChoice(precision, duration), replacing = null)
    }

    /**
     * « Montrer ma position réelle » : le choix en attente part avec la question posée ; le centre la relit contre le
     * partage servi et, s'il a changé (autre démarrage, personne ajoutée), la question se repose à jour.
     */
    fun confirmReplacingPoint() {
        val pending = replacing.value ?: return
        replacing.value = null
        send(pending.choice, replacing = pending.asked)
    }

    /** « Garder le point choisi » : rien ne part. */
    fun keepChosenPoint() {
        replacing.value = null
    }

    private fun send(choice: ProfileShareChoice, replacing: SharedLocationPointReplacement?) {
        val id = userId.value ?: return
        viewModelScope.launch {
            when (val answer = sharing.share(id, choice.precision, choice.duration, replacing)) {
                is SharedLocationShareProblem.ReplacesChosenPoint ->
                    this@ProfileShareLocationViewModel.replacing.value =
                        ProfileShareReplacement(choice, answer.asked, knownPeople.known())
                else -> problem.value = answer
            }
        }
    }

    fun stop() {
        val id = userId.value ?: return
        viewModelScope.launch { problem.value = sharing.stopSharing(id) }
    }

    fun consumeProblem() {
        problem.value = null
    }

    /** « Tu es où ? » : une demande à la fois ; le geste se voit avant la réponse de la passerelle. */
    fun askLocation() {
        val id = userId.value ?: return
        if (ask.value.isSending) return
        ask.value = ask.value.begin()
        viewModelScope.launch { ask.value = ask.value.settle(asking.ask(id)) }
    }

    fun consumeAskNotice() {
        ask.update { if (it.isSending) it else it.dismissed() }
    }
}
