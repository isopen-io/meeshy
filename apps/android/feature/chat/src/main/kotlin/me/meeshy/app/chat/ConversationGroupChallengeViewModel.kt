package me.meeshy.app.chat

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.game.GameDevicePrefsStore
import me.meeshy.sdk.game.GameGroupChallengeServiceProviding
import me.meeshy.sdk.game.GroupChallengeLiveProviding
import me.meeshy.sdk.game.GroupChallengeOutcome
import me.meeshy.sdk.model.conversationinfo.ConversationTypeKind
import me.meeshy.sdk.model.game.GameGroupChallengeLaw
import me.meeshy.sdk.model.game.GroupChallengeChoiceFailure
import me.meeshy.sdk.model.game.GroupChallengeRefusal
import me.meeshy.sdk.model.game.GroupChallengeView
import me.meeshy.sdk.model.game.GroupChallengeWeek
import me.meeshy.sdk.network.NetworkMonitor
import me.meeshy.sdk.session.SessionRepository

/**
 * La semaine lue, par compte et par conversation, le temps du processus (iOS `ConversationGroupChallengeModel.memory`) :
 * rouvrir la fiche la peint sans attendre, puis la revalide en fond.
 */
@Singleton
class GroupChallengeWeekMemory @Inject constructor() {
    private val weeks = ConcurrentHashMap<String, GroupChallengeWeek>()

    operator fun get(key: String): GroupChallengeWeek? = weeks[key]

    operator fun set(key: String, week: GroupChallengeWeek) {
        weeks[key] = week
    }
}

/** Ce que la section rend : la loi décide de la vue, le reste dit ce qui se passe autour du choix. */
data class ConversationGroupChallengeState(
    val asks: Boolean = false,
    val week: GroupChallengeWeek? = null,
    val busy: Boolean = false,
    val online: Boolean = true,
    /** Un choix qui n'est pas passé : un refus avec sa raison, ou [GroupChallengeChoiceFailure.Other]. */
    val feedback: GroupChallengeChoiceFailure? = null,
) {
    val view: GroupChallengeView get() = if (asks) GameGroupChallengeLaw.view(week) else GroupChallengeView.Hidden
}

/**
 * LE DÉFI DU GROUPE DANS LA FICHE D'UNE CONVERSATION (#21074, iso de `ConversationGroupChallengeSection` iOS #21073 et
 * de la tranche web #21069, chantier #17380). Un membre d'un groupe voit les trois défis de la semaine, en choisit un
 * en un geste, puis voit celui que le groupe a choisi. Rien ne nomme personne.
 *
 * CACHE D'ABORD : une semaine déjà lue se peint tout de suite et se revalide en fond ; rien ne paraît tant qu'aucune
 * n'est lue. LE CHOIX EST OPTIMISTE : le défi touché paraît choisi avant la réponse ; un refus remet la semaine d'avant
 * et dit sa raison ; « déjà choisi » relit la semaine. Hors ligne, rien ne part.
 *
 * EN DIRECT (#21257, iso du web #21222) : la fiche ouverte relit sa semaine quand `group-challenge:progressed` annonce
 * CETTE conversation, et à chaque reconnexion de la socket. Les annonces rapprochées se fondent en une relecture ; un
 * choix en cours n'est pas écrasé, sa réponse porte déjà la semaine.
 */
@HiltViewModel
class ConversationGroupChallengeViewModel @Inject constructor(
    private val service: GameGroupChallengeServiceProviding,
    private val prefs: GameDevicePrefsStore,
    private val session: SessionRepository,
    private val network: NetworkMonitor,
    private val memory: GroupChallengeWeekMemory,
    private val live: GroupChallengeLiveProviding,
) : ViewModel() {

    private val _state = MutableStateFlow(ConversationGroupChallengeState(online = network.isOnline.value))
    val state: StateFlow<ConversationGroupChallengeState> = _state.asStateFlow()

    private var target: Target? = null
    private var watching: Job? = null

    private data class Target(val conversationId: String, val kind: ConversationTypeKind?)

    private data class Viewer(val userId: String?, val gameHidden: Boolean)

    init {
        viewModelScope.launch { network.isOnline.collect { online -> _state.update { it.copy(online = online) } } }
    }

    /** Suit [conversationId] de genre [kind] ; sans effet s'il est déjà suivi tel quel. */
    fun start(conversationId: String, kind: ConversationTypeKind?) {
        val next = Target(conversationId, kind)
        if (target == next) return
        target = next
        watching?.cancel()
        _state.update { ConversationGroupChallengeState(online = it.online) }
        watching = viewModelScope.launch {
            combine(session.currentUser, prefs.prefs) { user, devicePrefs ->
                Viewer(userId = user?.takeIf { it.isAnonymous != true }?.id, gameHidden = devicePrefs.hidden)
            }.distinctUntilChanged().collectLatest { viewer -> follow(next, viewer) }
        }
    }

    /** Le geste : le défi touché paraît choisi tout de suite ; la réponse confirme ou remet la semaine d'avant. */
    fun choose(templateKey: String) {
        val current = _state.value
        val conversationId = target?.conversationId ?: return
        val userId = signedInUserId() ?: return
        val before = current.week ?: return
        if (!current.asks || !current.online || current.busy) return
        _state.update {
            it.copy(week = GameGroupChallengeLaw.withChosen(before, templateKey), feedback = null, busy = true)
        }
        viewModelScope.launch {
            val requestId = UUID.randomUUID().toString()
            when (val outcome = service.chooseGroupChallenge(conversationId, templateKey, requestId)) {
                is GroupChallengeOutcome.Done -> {
                    keep(userId, conversationId, outcome.week)
                    _state.update { it.copy(busy = false) }
                }
                is GroupChallengeOutcome.Refused -> {
                    _state.update {
                        it.copy(week = before, busy = false, feedback = GroupChallengeChoiceFailure.Refused(outcome.reason))
                    }
                    if (outcome.reason == GroupChallengeRefusal.ALREADY_CHOSEN) load(userId, conversationId)
                }
                GroupChallengeOutcome.Offline, GroupChallengeOutcome.Unavailable, GroupChallengeOutcome.Failed ->
                    _state.update { it.copy(week = before, busy = false, feedback = GroupChallengeChoiceFailure.Other) }
            }
        }
    }

    private suspend fun follow(target: Target, viewer: Viewer) {
        val userId = viewer.userId
        val asks = GameGroupChallengeLaw.mayAsk(target.kind, signedIn = userId != null, gameHidden = viewer.gameHidden)
        if (!asks || userId == null) {
            _state.update { it.copy(asks = false, week = null, feedback = null, busy = false) }
            return
        }
        _state.update { it.copy(asks = true, week = memory[key(userId, target.conversationId)]) }
        reads(target.conversationId).collect {
            if (!_state.value.busy) load(userId, target.conversationId)
        }
    }

    /** La lecture d'ouverture, puis une par annonce de CETTE conversation ou par reconnexion, les rapprochées fondues. */
    private fun reads(conversationId: String): Flow<Unit> = flow {
        emit(Unit)
        emitAll(merge(live.progressed.filter { it == conversationId }.map { }, live.reconnected))
    }.conflate()

    private suspend fun load(userId: String, conversationId: String) {
        val outcome = service.fetchGroupChallengeWeek(conversationId)
        if (outcome is GroupChallengeOutcome.Done) keep(userId, conversationId, outcome.week)
    }

    private fun keep(userId: String, conversationId: String, week: GroupChallengeWeek) {
        memory[key(userId, conversationId)] = week
        if (target?.conversationId == conversationId && signedInUserId() == userId) _state.update { it.copy(week = week) }
    }

    private fun signedInUserId(): String? = session.currentUser.value?.takeIf { it.isAnonymous != true }?.id

    private fun key(userId: String, conversationId: String): String = "$userId:$conversationId"
}
