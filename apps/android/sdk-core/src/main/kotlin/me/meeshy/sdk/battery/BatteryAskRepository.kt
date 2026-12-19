package me.meeshy.sdk.battery

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import me.meeshy.core.common.DefaultDispatcher
import me.meeshy.sdk.model.battery.BatteryAsk
import me.meeshy.sdk.model.battery.BatteryAskAnswer
import me.meeshy.sdk.model.battery.BatteryAskAnswerBody
import me.meeshy.sdk.model.battery.BatteryAskAnswerOutcome
import me.meeshy.sdk.model.battery.BatteryAskAnswerPayload
import me.meeshy.sdk.model.battery.BatteryAskAnswered
import me.meeshy.sdk.model.battery.BatteryAskBody
import me.meeshy.sdk.model.battery.BatteryAskInbox
import me.meeshy.sdk.model.battery.BatteryAskOutcome
import me.meeshy.sdk.model.battery.BatteryAskPayload
import me.meeshy.sdk.model.battery.BatteryReportBodies
import me.meeshy.sdk.model.battery.BatteryReportBody
import me.meeshy.sdk.model.socket.SocketAck
import me.meeshy.sdk.model.socket.SocketAckCodes
import me.meeshy.sdk.model.socket.SocketAckPayloadSource
import me.meeshy.sdk.model.socket.SocketEventNames
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.BatteryApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.socket.BatterySocketEventsManager
import me.meeshy.sdk.socket.SocketAckEmitter
import me.meeshy.sdk.socket.SocketManager
import org.json.JSONObject

/** Ce que l'interface lit et fait de « Tu as la charge ? ». */
interface BatteryAskGateway {
    /** La demande reçue à montrer dans la modale ; `null` quand il n'y en a pas. */
    val pending: StateFlow<BatteryAsk?>

    /** Les réponses à MES demandes, dans l'ordre du fil (le snackbar « Y a de la charge »). */
    val answers: SharedFlow<BatteryAskAnswered>

    /**
     * Demande à [userId] s'il a la charge ; MON niveau part avec, quand l'appareil le connaît. [name] est retenu pour
     * dire sa réponse (« [name] a de la charge »).
     */
    suspend fun ask(userId: String, name: String? = null): BatteryAskOutcome

    /** Le nom retenu à la demande, pour dire la réponse ; `null` s'il n'est pas connu. */
    fun nameOf(userId: String): String? = null

    /** Oui ou Non, depuis l'application : mon niveau part une fois ; la demande se ferme dans tous les cas. */
    suspend fun answer(askId: String, answer: BatteryAskAnswer): BatteryAskAnswerOutcome

    /** Oui ou Non depuis l'action d'une notification, application fermée : REST seulement. */
    suspend fun answerFromNotification(askId: String, answer: BatteryAskAnswer): BatteryAskAnswerOutcome

    /** Une demande ouverte depuis la notification (toucher, ou push reçu application ouverte). */
    fun offer(ask: BatteryAsk)

    /** Fermer la modale : RIEN ne part, la demande expirera d'elle-même. */
    fun dismiss(askId: String)
}

/** L'émission d'une demande ou d'une réponse : la socket d'abord, le REST quand il n'y a pas de socket. */
internal class BatteryAskPorts(
    val asked: Flow<BatteryAsk>,
    val answered: Flow<BatteryAskAnswered>,
    val emitAsk: suspend (BatteryAskPayload) -> SocketAck<*>,
    val postAsk: suspend (String, BatteryAskBody) -> NetworkResult<*>,
    val emitAnswer: suspend (BatteryAskAnswerPayload) -> SocketAck<*>,
    val postAnswer: suspend (String, BatteryAskAnswerBody) -> NetworkResult<*>,
    val report: () -> BatteryReportBody?,
    val adopt: (BatteryAskAnswered) -> Unit,
    val now: () -> Long,
)

/**
 * « TU AS LA CHARGE ? » (remplace « Demander un relevé »). La demande et la réponse partent par la socket
 * (`battery:ask`, `battery:ask-answer`) et ne passent par le REST que sans socket — un refus n'est jamais rejoué par un
 * autre transport. `battery:asked` nourrit la modale ([pending], réduite par [BatteryAskInbox]) ; `battery:ask-answered`
 * pose le niveau de l'autre sur son avatar (le magasin de batterie) et nourrit [answers].
 */
@Singleton
class BatteryAskRepository internal constructor(
    private val ports: BatteryAskPorts,
    dispatcher: CoroutineDispatcher,
) : BatteryAskGateway, PerAccountCache {

    @Inject
    constructor(
        api: BatteryApi,
        sockets: BatterySocketEventsManager,
        socketManager: SocketManager,
        reader: DeviceBatteryReader,
        store: BatteryStore,
        json: Json,
        @DefaultDispatcher dispatcher: CoroutineDispatcher,
    ) : this(
        ports = SocketAckEmitter(socketManager).let { acks ->
            BatteryAskPorts(
                asked = sockets.asked,
                answered = sockets.askAnswered,
                emitAsk = { payload ->
                    acks.emitWithAck(
                        SocketEventNames.BATTERY_ASK,
                        JSONObject(json.encodeToString(BatteryAskPayload.serializer(), payload)),
                        ACK_TIMEOUT_MS,
                        SocketAckPayloadSource.DATA,
                    )
                },
                postAsk = { userId, body -> apiCall { api.ask(userId, body) } },
                emitAnswer = { payload ->
                    acks.emitWithAck(
                        SocketEventNames.BATTERY_ASK_ANSWER,
                        JSONObject(json.encodeToString(BatteryAskAnswerPayload.serializer(), payload)),
                        ACK_TIMEOUT_MS,
                        SocketAckPayloadSource.DATA,
                    )
                },
                postAnswer = { askId, body -> apiCall { api.answerAsk(askId, body) } },
                report = { reader.read()?.let { BatteryReportBodies.of(it, System.currentTimeMillis(), reader.deviceLabel) } },
                adopt = { answered -> store.adopt(answered.asState()) },
                now = System::currentTimeMillis,
            )
        },
        dispatcher = dispatcher,
    )

    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private var inbox = BatteryAskInbox()
    private val _pending = MutableStateFlow<BatteryAsk?>(null)
    override val pending: StateFlow<BatteryAsk?> = _pending.asStateFlow()

    private val _answers = MutableSharedFlow<BatteryAskAnswered>(extraBufferCapacity = ANSWER_BUFFER)
    override val answers: SharedFlow<BatteryAskAnswered> = _answers.asSharedFlow()

    init {
        scope.launch { ports.asked.collect(::offer) }
        scope.launch {
            ports.answered.collect { answered ->
                runCatching { ports.adopt(answered) }
                _answers.tryEmit(answered)
            }
        }
    }

    private val names = java.util.concurrent.ConcurrentHashMap<String, String>()

    override fun nameOf(userId: String): String? = names[userId.lowercase()]

    override suspend fun ask(userId: String, name: String?): BatteryAskOutcome {
        name?.trim()?.takeIf { it.isNotEmpty() }?.let { names[userId.lowercase()] = it }
        val own = ports.report()
        return when (val ack = ports.emitAsk(BatteryAskPayload(userId, own))) {
            is SocketAck.Accepted -> BatteryAskOutcome.SENT
            is SocketAck.Refused -> if (ack.refusal.code == SocketAckCodes.NO_SOCKET) {
                when (val result = ports.postAsk(userId, BatteryAskBody(own))) {
                    is NetworkResult.Success -> BatteryAskOutcome.SENT
                    is NetworkResult.Failure -> BatteryAskOutcome.ofRefusal(result.error.code)
                }
            } else {
                BatteryAskOutcome.ofRefusal(ack.refusal.code)
            }
            SocketAck.Timeout -> BatteryAskOutcome.UNAVAILABLE
        }
    }

    override suspend fun answer(askId: String, answer: BatteryAskAnswer): BatteryAskAnswerOutcome {
        close(askId)
        val report = ports.report() ?: return BatteryAskAnswerOutcome.FAILED
        return when (val ack = ports.emitAnswer(BatteryAskAnswerPayload(askId, answer.wire, report))) {
            is SocketAck.Accepted -> BatteryAskAnswerOutcome.DONE
            is SocketAck.Refused -> if (ack.refusal.code == SocketAckCodes.NO_SOCKET) {
                post(askId, answer, report)
            } else {
                BatteryAskAnswerOutcome.ofRefusal(ack.refusal.code)
            }
            SocketAck.Timeout -> BatteryAskAnswerOutcome.FAILED
        }
    }

    override suspend fun answerFromNotification(askId: String, answer: BatteryAskAnswer): BatteryAskAnswerOutcome {
        close(askId)
        val report = ports.report() ?: return BatteryAskAnswerOutcome.FAILED
        return post(askId, answer, report)
    }

    private suspend fun post(askId: String, answer: BatteryAskAnswer, report: BatteryReportBody): BatteryAskAnswerOutcome =
        when (val result = ports.postAnswer(askId, BatteryAskAnswerBody(answer.wire, report))) {
            is NetworkResult.Success -> BatteryAskAnswerOutcome.DONE
            is NetworkResult.Failure -> BatteryAskAnswerOutcome.ofRefusal(result.error.code)
        }

    override fun offer(ask: BatteryAsk) = reduce { it.offer(ask, ports.now()) }

    override fun dismiss(askId: String) = close(askId)

    private fun close(askId: String) = reduce { it.close(askId) }

    override suspend fun clear() {
        names.clear()
        reduce { BatteryAskInbox() }
    }

    private fun reduce(transition: (BatteryAskInbox) -> BatteryAskInbox) {
        synchronized(_pending) {
            inbox = transition(inbox)
            _pending.value = inbox.pending
        }
    }

    internal companion object {
        const val ACK_TIMEOUT_MS: Long = 8_000L
        private const val ANSWER_BUFFER = 8
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface BatteryAskModule {
    @Binds
    fun bindGateway(repository: BatteryAskRepository): BatteryAskGateway

    @Binds
    @IntoSet
    fun bindAccountCache(repository: BatteryAskRepository): PerAccountCache
}
