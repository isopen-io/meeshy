package me.meeshy.app.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.agent.AgentAssistantCache
import me.meeshy.sdk.agent.AgentAssistantProviding
import me.meeshy.sdk.feedback.FeedbackToastCenter
import me.meeshy.sdk.model.agent.AgentAssistantState
import me.meeshy.sdk.model.agent.AgentGestureOutcome
import me.meeshy.sdk.model.agent.AgentSettingsChange
import me.meeshy.sdk.network.NetworkMonitor
import me.meeshy.sdk.session.AccountFence

/**
 * [OPENING] : la mémoire de l'appareil n'a pas encore répondu, l'écran ne montre rien, pas même un squelette.
 * [LOADING] : elle est vide, la passerelle est attendue. [UNAVAILABLE] : ni l'une ni l'autre n'a rendu d'état.
 */
enum class AgentLoadState { OPENING, LOADING, LOADED, UNAVAILABLE }

data class AgentSettingsUiState(
    val loadState: AgentLoadState = AgentLoadState.OPENING,
    /** Le dernier état rendu par la passerelle, sans ce que l'écran a déjà posé par-dessus. */
    val served: AgentAssistantState? = null,
    /** Les réglages posés à l'écran que la passerelle n'a pas encore rendus ; le premier est en route. */
    val pendingChanges: List<AgentSettingsChange> = emptyList(),
    /** L'interrupteur demandé, tant que la passerelle n'a pas répondu. */
    val requestedSwitch: Boolean? = null,
    val isForgetting: Boolean = false,
    val isConsentPresented: Boolean = false,
) {
    /** Ce que l'écran montre : l'état servi, plus les gestes en route. */
    val agent: AgentAssistantState? = served?.let { known ->
        known.copy(
            granted = requestedSwitch ?: known.granted,
            settings = pendingChanges.fold(known.settings) { settings, change -> settings.applying(change) },
        )
    }

    /** Activer exige un agent qui peut répondre ; couper reste toujours possible. */
    val canSwitch: Boolean get() = agent != null && requestedSwitch != false && (agent.available || agent.granted)

    val canWrite: Boolean get() = agent?.granted == true && requestedSwitch == null && !isForgetting
}

/**
 * « Agent Meeshy », dans les Réglages (#24284, iOS `AgentSettingsViewModel`) : activer après un accord lu, couper à tout
 * moment, régler, oublier.
 *
 * - **Cache d'abord, par compte** : le dernier état connu s'affiche tout de suite, celui de la passerelle le remplace en
 *   silence. Une lecture qui a croisé un geste est jetée : elle raconterait l'état d'avant.
 * - **Chaque réponse ne remplace que ce que son geste gouverne** : un réglage enregistré pendant que la personne coupe
 *   l'agent ne rallume pas l'interrupteur.
 * - **Les réglages partent un par un, dans l'ordre** : posés à l'écran au toucher, rendus un par un si la passerelle les
 *   refuse. Hors ligne rien ne part, et l'écran le dit.
 * - **Couper gagne toujours**, même pendant une activation qui traîne.
 * - **Un geste appartient au compte qui l'a fait** ([AccountFence]) : il s'achève même si l'écran se ferme, et se tait si
 *   le compte s'est fermé entre-temps.
 */
@HiltViewModel
class AgentSettingsViewModel @Inject constructor(
    private val service: AgentAssistantProviding,
    private val network: NetworkMonitor,
    private val cache: AgentAssistantCache,
    private val fence: AccountFence,
    private val toasts: FeedbackToastCenter,
    private val strings: AgentNoticeStrings,
) : ViewModel() {

    private val _state = MutableStateFlow(AgentSettingsUiState())
    val state: StateFlow<AgentSettingsUiState> = _state.asStateFlow()

    private val _openConversation = Channel<String>(Channel.BUFFERED)

    /** La conversation que « Écrire » ouvre. */
    val openConversation: Flow<String> = _openConversation.receiveAsFlow()

    private val ticket = fence.ticket()
    private val served: AgentAssistantState? get() = _state.value.served
    private var isSendingChanges = false
    private var switchGesture = 0

    /** Avance à chaque geste, au départ et à l'arrivée : une lecture partie avant ne vaut plus. */
    private var revision = 0

    init {
        viewModelScope.launch {
            cache.read(ticket.ownerId)?.let { known ->
                _state.update { it.copy(served = known, loadState = AgentLoadState.LOADED) }
            }
            refresh()
        }
    }

    fun load() {
        viewModelScope.launch { refresh() }
    }

    private suspend fun refresh() {
        if (served == null) _state.update { it.copy(loadState = AgentLoadState.LOADING) }
        val before = revision
        val fresh = fence.guard(ticket) { service.state() }
        if (before != revision || !fence.isCurrent(ticket)) return
        if (fresh != null) return keep(fresh)
        if (served == null) _state.update { it.copy(loadState = AgentLoadState.UNAVAILABLE) }
    }

    /** Le geste sur l'interrupteur : allumer ouvre le texte d'accord, éteindre coupe tout de suite. */
    fun toggle(on: Boolean) {
        if (on == (_state.value.agent?.granted ?: false)) return
        if (on) _state.update { it.copy(isConsentPresented = true) } else launchGesture { turnOff() }
    }

    fun dismissConsent() = _state.update { it.copy(isConsentPresented = false) }

    /** « J'accepte et j'active », sur la version lue à l'écran. */
    fun acceptConsent() {
        dismissConsent()
        launchGesture { turnOn() }
    }

    /** « Écrire à l'agent ». Après « Oublier », la conversation n'existe plus : elle se rouvre au passage. */
    fun write() {
        if (!_state.value.canWrite) return
        launchGesture {
            val conversationId = served?.conversationId ?: turnOn()
            if (conversationId != null) _openConversation.send(conversationId)
        }
    }

    /** Rend la conversation ouverte ; `null` quand rien n'a été activé ou que la personne a coupé entre-temps. */
    private suspend fun turnOn(): String? {
        val version = served?.policyVersion
        if (version == null || _state.value.requestedSwitch != null || !isReachable()) return null
        val gesture = beginSwitch(on = true)
        val outcome = send { service.activate(version) } ?: return null
        if (gesture != switchGesture) return null
        endSwitch()
        when (outcome) {
            is AgentGestureOutcome.Saved -> {
                keepSwitch(outcome.state)
                return outcome.state.conversationId
            }
            AgentGestureOutcome.PolicyChanged -> {
                refresh()
                tell(AgentNotice.POLICY_CHANGED)
                _state.update { it.copy(isConsentPresented = true) }
            }
            AgentGestureOutcome.Unavailable -> {
                tell(AgentNotice.NOT_ACTIVATED)
                refresh()
            }
            AgentGestureOutcome.Busy, AgentGestureOutcome.TooManyRequests, AgentGestureOutcome.Failed -> {
                tell(AgentNotice.ofRefusal(outcome))
                refresh()
            }
        }
        return null
    }

    private suspend fun turnOff() {
        val version = served?.policyVersion
        if (version == null || !isReachable()) return
        val gesture = beginSwitch(on = false)
        val first = send { service.deactivate(version) } ?: return
        val outcome = if (first == AgentGestureOutcome.Busy) send { service.deactivate(version) } ?: return else first
        if (gesture != switchGesture) return
        endSwitch()
        if (outcome is AgentGestureOutcome.Saved) return keepSwitch(outcome.state)
        tell(AgentNotice.NOT_TURNED_OFF)
        refresh()
    }

    private fun beginSwitch(on: Boolean): Int {
        _state.update { it.copy(requestedSwitch = on) }
        switchGesture += 1
        return switchGesture
    }

    private fun endSwitch() = _state.update { it.copy(requestedSwitch = null) }

    fun change(change: AgentSettingsChange) {
        val settings = _state.value.agent?.settings ?: return
        if (settings.applying(change) == settings || !isReachable()) return
        _state.update { state ->
            val sending = if (isSendingChanges) state.pendingChanges.take(1) else emptyList()
            val waiting = state.pendingChanges.drop(sending.size).filterNot { it.concernsSameSettingAs(change) }
            state.copy(pendingChanges = sending + waiting + change)
        }
        if (isSendingChanges) return
        isSendingChanges = true
        launchGesture {
            try {
                sendPendingChanges()
            } finally {
                isSendingChanges = false
            }
        }
    }

    private suspend fun sendPendingChanges() {
        while (true) {
            val next = _state.value.pendingChanges.firstOrNull() ?: return
            val outcome = send { service.update(next) } ?: return
            _state.update { it.copy(pendingChanges = it.pendingChanges.drop(1)) }
            val known = served
            if (outcome is AgentGestureOutcome.Saved && known != null) {
                keep(known.copy(settings = outcome.state.settings))
            } else {
                tell(AgentNotice.ofRefusal(outcome))
            }
        }
    }

    /** La conversation est supprimée des deux côtés ; l'accord et les réglages restent. */
    fun forgetExchange() {
        if (_state.value.isForgetting || served?.conversationId == null || !isReachable()) return
        _state.update { it.copy(isForgetting = true) }
        launchGesture {
            val outcome = send { service.forgetExchange() } ?: return@launchGesture
            _state.update { it.copy(isForgetting = false) }
            val known = served
            if (outcome is AgentGestureOutcome.Saved && known != null) {
                keep(known.copy(conversationId = outcome.state.conversationId))
                tell(AgentNotice.FORGOTTEN)
            } else {
                tell(AgentNotice.NOT_FORGOTTEN)
                refresh()
            }
        }
    }

    /** Un geste s'achève même si l'écran se ferme : couper doit aboutir, et son refus se dire. */
    private fun launchGesture(work: suspend () -> Unit) {
        viewModelScope.launch(NonCancellable) { work() }
    }

    /** `null` : le compte s'est fermé avant la réponse ; ni avis, ni suite. */
    private suspend fun send(work: suspend () -> AgentGestureOutcome): AgentGestureOutcome? {
        revision += 1
        return fence.guard(ticket, work).also { revision += 1 }
    }

    private fun isReachable(): Boolean {
        if (network.isOnline.value) return true
        tell(AgentNotice.OFFLINE)
        return false
    }

    private fun tell(notice: AgentNotice) = toasts.show(strings.text(notice), notice.kind)

    /** L'interrupteur, la conversation et la disponibilité viennent de cette réponse ; les réglages, non. */
    private suspend fun keepSwitch(fresh: AgentAssistantState) = keep(fresh.copy(settings = served?.settings ?: fresh.settings))

    private suspend fun keep(state: AgentAssistantState) {
        _state.update { it.copy(served = state, loadState = AgentLoadState.LOADED) }
        fence.commit(ticket) { cache.write(ticket.ownerId, state) }
    }
}
