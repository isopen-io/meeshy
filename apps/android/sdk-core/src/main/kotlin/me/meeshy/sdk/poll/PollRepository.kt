package me.meeshy.sdk.poll

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.poll.PollCreateOutcome
import me.meeshy.sdk.model.poll.PollCreateRequest
import me.meeshy.sdk.model.poll.PollErrorCodes
import me.meeshy.sdk.model.poll.PollLedger
import me.meeshy.sdk.model.poll.PollReading
import me.meeshy.sdk.model.poll.PollResults
import me.meeshy.sdk.model.poll.PollView
import me.meeshy.sdk.model.poll.PollVoteOutcome
import me.meeshy.sdk.model.poll.PollVoteRequest
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.PollApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.socket.PollSocketEventsManager

/**
 * LE SONDAGE DANS UN MESSAGE, CÔTÉ ANDROID (#21277) — miroir de `apps/web/src/lib/api/polls.ts`.
 *
 * [polls] tient, par message, les résultats connus : lus par [read], écrits par le geste du lecteur ([vote], optimiste
 * et rendu au refus), par la création ([create]) et par le temps réel (`poll:voted`, `poll:closed`), qui n'apporte jamais
 * le choix du lecteur. Un sondage absent du registre n'est pas inventé par une diffusion.
 */
interface PollGateway {
    /** `messageId → résultats`, borné ([PollLedger]). */
    val polls: StateFlow<Map<String, PollResults>>

    /** Relit le sondage d'un message, et le range dans [polls] ; ce qui était connu reste quand rien n'est servi. */
    suspend fun read(conversationId: String, messageId: String): PollReading

    /** [read], pour qui n'attend que le registre ; `false` quand rien n'a été servi. */
    suspend fun refresh(conversationId: String, messageId: String): Boolean = read(conversationId, messageId) is PollReading.Served

    /** Pose, remplace ou — choix vide — retire le vote du lecteur. */
    suspend fun vote(conversationId: String, messageId: String, optionIds: List<String>): PollVoteOutcome

    /** Crée le message `poll` et son sondage ; la bulle arrive par `message:new`. */
    suspend fun create(conversationId: String, request: PollCreateRequest): PollCreateOutcome
}

@Singleton
class PollRepository internal constructor(
    private val api: PollApi,
    pushed: Flow<PollResults>,
    scope: CoroutineScope,
) : PollGateway, PerAccountCache {

    @Inject
    constructor(api: PollApi, sockets: PollSocketEventsManager) : this(
        api = api,
        pushed = sockets.events,
        scope = CoroutineScope(SupervisorJob() + Dispatchers.IO),
    )

    private val _polls = MutableStateFlow<Map<String, PollResults>>(emptyMap())
    override val polls: StateFlow<Map<String, PollResults>> = _polls.asStateFlow()

    init {
        scope.launch { pushed.collect { applyPushed(it) } }
    }

    override suspend fun read(conversationId: String, messageId: String): PollReading =
        when (val served = apiCall { api.results(conversationId, messageId) }) {
            is NetworkResult.Success ->
                if (served.data.messageId == messageId) PollReading.Served(served.data).also { store(it.poll) } else PollReading.Refused
            is NetworkResult.Failure -> if (served.error.isOffline) PollReading.Offline else PollReading.Refused
        }

    override suspend fun vote(conversationId: String, messageId: String, optionIds: List<String>): PollVoteOutcome {
        val before = _polls.value[messageId]
        val placed = before?.let { PollView.withMyChoice(it, optionIds) }
        if (placed != null) store(placed)
        val served = apiCall {
            if (optionIds.isEmpty()) {
                api.retractVote(conversationId, messageId)
            } else {
                api.vote(conversationId, messageId, PollVoteRequest(optionIds))
            }
        }
        return when (served) {
            is NetworkResult.Success -> PollVoteOutcome.DONE.also { store(served.data) }
            is NetworkResult.Failure -> voteOutcome(served.error).also {
                if (before != null && placed != null) rollBack(messageId, placed, before)
            }
        }
    }

    override suspend fun create(conversationId: String, request: PollCreateRequest): PollCreateOutcome =
        when (val served = apiCall { api.create(conversationId, request) }) {
            is NetworkResult.Success -> PollCreateOutcome.SENT.also { store(served.data.poll) }
            is NetworkResult.Failure -> if (served.error.isOffline) PollCreateOutcome.OFFLINE else PollCreateOutcome.REFUSED
        }

    override suspend fun clear() {
        _polls.value = emptyMap()
    }

    private fun store(poll: PollResults) {
        _polls.update { PollLedger.stored(it, poll) }
    }

    private fun rollBack(messageId: String, placed: PollResults, before: PollResults) {
        _polls.update { ledger ->
            PollView.rolledBack(now = ledger[messageId], placed = placed, before = before)
                ?.let { PollLedger.stored(ledger, it) }
                ?: ledger
        }
    }

    private fun applyPushed(pushed: PollResults) {
        _polls.update { ledger ->
            ledger[pushed.messageId]
                ?.let { known -> PollLedger.stored(ledger, PollView.pushed(known = known, pushed = pushed)) }
                ?: ledger
        }
    }

    private fun voteOutcome(error: ApiError): PollVoteOutcome = when {
        error.isOffline -> PollVoteOutcome.OFFLINE
        error.code == PollErrorCodes.CLOSED -> PollVoteOutcome.CLOSED
        else -> PollVoteOutcome.FAILED
    }

    private val ApiError.isOffline: Boolean get() = code == NETWORK_CODE

    private companion object {
        /** Le code que `apiCall` pose sur une coupure de transport (`ioApiError`). */
        const val NETWORK_CODE = "NETWORK"
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface PollGatewayModule {
    @Binds
    fun bindPollGateway(repository: PollRepository): PollGateway

    @Binds
    @IntoSet
    fun bindAccountCache(repository: PollRepository): PerAccountCache
}
