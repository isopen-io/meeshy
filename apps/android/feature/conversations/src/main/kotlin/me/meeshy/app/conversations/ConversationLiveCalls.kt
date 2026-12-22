package me.meeshy.app.conversations

import androidx.compose.runtime.Immutable
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.call.CallEndedSignal
import me.meeshy.sdk.model.call.WaitingCall
import me.meeshy.sdk.socket.CallSignalManager

/**
 * Un appel en cours que la liste peut proposer de rejoindre (iOS `ConversationLiveCall`, #23770) : ce que la
 * sonnerie a dit de lui, et rien d'autre — l'appel se rejoint par son identifiant serveur, jamais par un nouvel appel.
 */
@Immutable
data class ConversationLiveCall(
    val callId: String,
    val conversationId: String,
    val isVideo: Boolean,
    val isGroupConversation: Boolean,
    val groupTitle: String?,
    val callerId: String,
    val callerName: String,
)

/**
 * Les appels en cours par conversation, tels que la passerelle les a annoncés (`call:initiated`, y compris la relecture
 * `call:check-active` à la connexion) et retirés (`call:ended` / `call:missed` / `call:force-leave`). Un instantané
 * immuable : un appel de plus ou de moins donne un autre carnet, jamais une mutation.
 */
@Immutable
data class ConversationLiveCalls(val byConversation: Map<String, ConversationLiveCall> = emptyMap()) {

    fun forConversation(conversationId: String): ConversationLiveCall? = byConversation[conversationId]

    val conversationIds: Set<String> get() = byConversation.keys

    /** Une sonnerie sans conversation n'a pas de ligne où se poser : elle ne dit rien ici. */
    fun offered(call: WaitingCall): ConversationLiveCalls {
        if (call.conversationId.isBlank()) return this
        val live = ConversationLiveCall(
            callId = call.callId,
            conversationId = call.conversationId,
            isVideo = call.isVideo,
            isGroupConversation = call.isGroupConversation,
            groupTitle = call.groupTitle,
            callerId = call.callerId,
            callerName = call.callerName,
        )
        return copy(byConversation = byConversation + (call.conversationId to live))
    }

    /**
     * La fin d'un appel retire sa ligne. `call:already-answered` n'est PAS une fin : l'appel vit ailleurs, et la ligne
     * continue de le proposer.
     */
    fun ended(signal: CallEndedSignal): ConversationLiveCalls {
        if (signal.answeredElsewhere) return this
        val remaining = byConversation.filterValues { it.callId != signal.callId }
        return if (remaining.size == byConversation.size) this else copy(byConversation = remaining)
    }
}

/**
 * Le carnet des appels en cours, tenu à l'échelle de l'application : il écoute dès sa première lecture et non à
 * l'ouverture de la liste, si bien qu'un appel annoncé pendant qu'on est dans un fil ou dans l'écran d'appel est
 * encore là au retour (le flux de la liste, lui, s'éteint cinq secondes après sa dernière lecture).
 */
@Singleton
class ConversationLiveCallRegistry internal constructor(
    offers: Flow<WaitingCall>,
    endings: Flow<CallEndedSignal>,
    scope: CoroutineScope,
) {
    @Inject
    constructor(callSignals: CallSignalManager) : this(
        offers = callSignals.incomingOffers,
        endings = callSignals.endedCalls,
        scope = CoroutineScope(SupervisorJob() + Dispatchers.Default),
    )

    private val _calls = MutableStateFlow(ConversationLiveCalls())
    val calls: StateFlow<ConversationLiveCalls> = _calls.asStateFlow()

    init {
        scope.launch {
            merge(
                offers.map { offer -> { book: ConversationLiveCalls -> book.offered(offer) } },
                endings.map { ending -> { book: ConversationLiveCalls -> book.ended(ending) } },
            ).collect { step -> _calls.update(step) }
        }
    }
}
