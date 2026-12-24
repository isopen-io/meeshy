package me.meeshy.sdk.socket

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import me.meeshy.core.common.DefaultDispatcher
import me.meeshy.sdk.model.SocketEventsPeeking
import me.meeshy.sdk.model.presence.ConversationPeekers
import me.meeshy.sdk.model.presence.PeekingChange
import me.meeshy.sdk.model.presence.PeekingEvent
import me.meeshy.sdk.model.presence.PeekingJournal
import me.meeshy.sdk.model.presence.PeekingSession
import me.meeshy.sdk.model.presence.PeekingTiming
import me.meeshy.sdk.model.socket.SocketEventNames
import me.meeshy.sdk.net.TokenStore
import me.meeshy.sdk.session.SessionRepository
import org.json.JSONObject
import timber.log.Timber
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Branche « épie la conversation » 👀 (#26259) sur la session socket, à côté de [ConversationViewingBinding] :
 *
 * - REÇOIT `peeking:start/stop/snapshot` et tient [peekers]. L'audience est décidée par la passerelle ; rien n'est
 *   fabriqué. Un épieur muet depuis [PeekingTiming.CLIENT_EXPIRY_MS] est oublié, tout l'est à la coupure ;
 * - en DÉRIVE le [journal] des épiages de la session (#26295), à l'horloge du téléphone : en mémoire seulement, fermé à
 *   la coupure de notre lien, effacé quand le compte s'en va ([detach]) ;
 * - ÉCOUTE `viewing:start/stop/snapshot` pour une seule raison : « est dans la conversation » l'emporte sur 👀 ;
 * - PILOTE le [ConversationPeekingReporter] : premier plan, renouvellement toutes les 10 s tant qu'un aperçu est
 *   affiché, ré-annonce à la (re)connexion.
 *
 * Les écouteurs se reposent à chaque session : [SocketManager.disconnect] les a oubliés à la déconnexion du compte.
 */
@Singleton
class ConversationPeekingBinding internal constructor(
    private val socketManager: SocketManager,
    private val reporter: ConversationPeekingReporter,
    private val appState: AppStatePresenceReporter,
    private val rooms: ConversationRoomRegistry,
    private val currentUserId: () -> String?,
    private val dispatcher: CoroutineDispatcher,
    private val now: () -> Long = System::currentTimeMillis,
) : RealtimeBinding {

    @Inject
    constructor(
        socketManager: SocketManager,
        reporter: ConversationPeekingReporter,
        appState: AppStatePresenceReporter,
        rooms: ConversationRoomRegistry,
        sessionRepository: SessionRepository,
        tokenStore: TokenStore,
        @DefaultDispatcher dispatcher: CoroutineDispatcher,
    ) : this(
        socketManager,
        reporter,
        appState,
        rooms,
        { (sessionRepository.currentUserId ?: tokenStore.userId)?.takeIf { it.isNotBlank() } },
        dispatcher,
    )

    private val lock = Any()
    private var peeking = PeekingSession()
    private val _peekers = MutableStateFlow(ConversationPeekers())

    /** Qui épie quelle conversation. Un renouvellement ne change pas la valeur : il n'émet donc rien. */
    val peekers: StateFlow<ConversationPeekers> = _peekers.asStateFlow()

    private val _journal = MutableStateFlow(PeekingJournal())

    /** Les épiages vus depuis l'ouverture de la session, par conversation. Jamais écrits, jamais envoyés. */
    val journal: StateFlow<PeekingJournal> = _journal.asStateFlow()

    private var active = false
    private var scope: CoroutineScope? = null
    private val expiries = HashMap<PeekingChange, Job>()

    override fun attach() {
        synchronized(lock) {
            if (active) return
            active = true
            LISTENED.forEach { event -> socketManager.on(event) { args -> receive(event, args) } }
            val session = CoroutineScope(SupervisorJob() + dispatcher)
            scope = session
            session.launch { socketManager.connected.collect { reporter.renew() } }
            session.launch { socketManager.disconnected.collect { apply(PeekingEvent.LinkLost) } }
            session.launch {
                socketManager.connectionState.collect { if (it != SocketConnectionState.CONNECTED) apply(PeekingEvent.LinkLost) }
            }
            session.launch { rooms.left.collect { apply(PeekingEvent.RoomLeft(it)) } }
            session.launch { appState.foreground.collect { it?.let(reporter::setForeground) } }
            session.launch {
                reporter.announced.collectLatest { id ->
                    if (id == null) return@collectLatest
                    while (true) {
                        delay(PeekingTiming.RENEW_MS)
                        reporter.renew()
                    }
                }
            }
        }
        if (socketManager.isConnected) reporter.renew()
    }

    /** La session du compte se ferme (déconnexion, changement de compte), jamais une simple coupure de la socket. */
    override fun detach() {
        synchronized(lock) {
            apply(PeekingEvent.AccountLeft)
            active = false
            scope?.cancel()
            scope = null
        }
    }

    private fun receive(event: String, args: Array<Any>) {
        try {
            val raw = args.firstOrNull() as? JSONObject ?: return
            SocketEventsPeeking.decode(event, raw.toString())?.let(::apply)
        } catch (failure: Exception) {
            Timber.e(failure, "%s en echec", event)
        }
    }

    private fun apply(event: PeekingEvent) = synchronized(lock) {
        if (!active) return@synchronized
        peeking = peeking.applying(event, currentUserId(), now())
        renewExpiries(peeking.ledger.peekers, event.announced)
        _journal.value = peeking.journal
        _peekers.value = peeking.ledger.peekers
    }

    /** Chaque nouvelle d'un épieur ([announced]) repousse son oubli ; qui n'épie plus n'a plus de minuterie. */
    private fun renewExpiries(peekers: ConversationPeekers, announced: Set<PeekingChange>) {
        (expiries.keys.filterNot { peekers.holds(it) } + announced).forEach { expiries.remove(it)?.cancel() }
        val session = scope ?: return
        announced.filter { peekers.holds(it) }.forEach { peek ->
            expiries[peek] = session.launch {
                delay(PeekingTiming.CLIENT_EXPIRY_MS)
                // Un renouvellement annule sous ce même verrou : une minuterie déjà échue n'efface pas ce qu'il vient de dire.
                synchronized(lock) { if (isActive) apply(PeekingEvent.Stopped(peek)) }
            }
        }
    }

    private companion object {
        val LISTENED = listOf(
            SocketEventNames.PEEKING_START,
            SocketEventNames.PEEKING_STOP,
            SocketEventNames.PEEKING_SNAPSHOT,
            SocketEventNames.VIEWING_START,
            SocketEventNames.VIEWING_STOP,
            SocketEventNames.VIEWING_SNAPSHOT,
        )
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface ConversationPeekingBindingModule {
    @Binds
    @IntoSet
    fun bindsConversationPeekingBinding(impl: ConversationPeekingBinding): RealtimeBinding
}
