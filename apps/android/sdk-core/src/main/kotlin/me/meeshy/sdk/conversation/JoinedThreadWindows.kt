package me.meeshy.sdk.conversation

import android.app.ActivityManager
import android.app.ActivityManager.RunningAppProcessInfo
import dagger.Binds
import dagger.Lazy
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import me.meeshy.core.common.IoDispatcher
import me.meeshy.core.database.dao.ConversationDao
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.chat.MessagePrefetchPlan
import me.meeshy.sdk.model.sync.SocketAbsence
import me.meeshy.sdk.model.sync.SyncThreadWindow
import me.meeshy.sdk.socket.RealtimeBinding
import me.meeshy.sdk.socket.SocketConnectionState
import me.meeshy.sdk.socket.SocketManager
import timber.log.Timber

/** Un fil dont la fenêtre peut arriver avec la liste ; [land] la range comme une lecture d'ouverture. */
internal class ExpectedThreadWindow(
    /** Le dernier message du serveur que l'appareil tient. */
    val newestHeld: Long?,
    /** Rien de ce fil n'est sur l'appareil : une page ne peut rien y contredire. */
    val isUnread: Boolean,
    /** [land] garde avec le validateur les langues que la requête a demandées, comme la lecture du fil. */
    val land: suspend (messages: List<ApiMessage>, etag: String?, languages: String?) -> Unit,
)

/** Les fenêtres des fils changés que `/sync` joint à la liste ; [None] : la liste seule, comme avant. */
interface ThreadWindowJoining {
    /** Ce qu'il faut demander avec la liste qui part de [since], ou `null` : aucune fenêtre ne servirait. */
    suspend fun expect(since: Long): Expected?

    interface Expected {
        val windowSize: Int

        /**
         * Range les fenêtres servies, demandées dans [languages] ; un fil sans fenêtre se lit par sa route, au préchargement ou
         * à l'ouverture.
         */
        suspend fun adopt(windows: Map<String, SyncThreadWindow>, languages: String?)

        /** La liste a répondu : l'absence est rattrapée. */
        fun caughtUp()
    }

    companion object {
        val None: ThreadWindowJoining = object : ThreadWindowJoining {
            override suspend fun expect(since: Long): Expected? = null
        }
    }
}

/**
 * Au retour d'une absence, dix fils actifs coûtent une requête au lieu de onze (#26651, miroir de `ServedThreadWindows` iOS).
 *
 * Les fenêtres se demandent seulement au premier plan, quand la socket a manqué une minute ou plus ([SocketAbsence]) et que les
 * push n'ont rien apporté depuis : connecté ou suivi par eux, l'appareil tient déjà ces messages.
 *
 * Ce que l'appareil tient est relevé AVANT la requête, fil par fil : la page range, retire et valide alors exactement comme la
 * lecture du fil, et l'ouvrir ensuite ne redemande rien. Un fil changé qui n'a pas été relevé, et dont l'appareil tient quelque
 * chose, se lit par sa route.
 */
@Singleton
internal class JoinedThreadWindows(
    private val expecting: suspend (conversationId: String) -> ExpectedThreadWindow,
    private val threads: suspend (limit: Int) -> List<String>,
    private val connections: Flow<Boolean>,
    private val isForeground: () -> Boolean,
    private val io: CoroutineDispatcher,
    private val absence: SocketAbsence = SocketAbsence(System::currentTimeMillis),
) : ThreadWindowJoining, RealtimeBinding {

    @Inject
    constructor(
        messages: Lazy<MessageRepository>,
        conversations: ConversationDao,
        socket: SocketManager,
        @IoDispatcher io: CoroutineDispatcher,
    ) : this(
        expecting = { messages.get().expectWindow(it) },
        threads = { limit -> conversations.recentByUpdatedAt(limit).map { it.id } },
        connections = socket.connectionState.map { it == SocketConnectionState.CONNECTED },
        isForeground = ::appIsForeground,
        io = io,
    )

    private var scope: CoroutineScope? = null

    override fun attach() {
        detach()
        val live = CoroutineScope(SupervisorJob() + io).also { scope = it }
        live.launch { connections.collect { if (it) absence.connected() else absence.disconnected() } }
    }

    override fun detach() {
        scope?.coroutineContext?.get(Job)?.cancel()
        scope = null
        absence.disconnected()
    }

    override suspend fun expect(since: Long): ThreadWindowJoining.Expected? {
        val away = absence.since() ?: return null
        if (!isForeground()) return null
        val held = threads(MessagePrefetchPlan.MAX_CONVERSATIONS).associateWith { expecting(it) }
        val from = maxOf(away, since)
        if (held.values.any { thread -> thread.newestHeld?.let { it > from } == true }) {
            absence.caughtUp(away)
            return null
        }
        return Expectation(held, away)
    }

    private inner class Expectation(
        private val held: Map<String, ExpectedThreadWindow>,
        private val away: Long,
    ) : ThreadWindowJoining.Expected {
        override val windowSize: Int get() = MessagePrefetchPlan.MINIMUM_HELD_WINDOW

        override suspend fun adopt(windows: Map<String, SyncThreadWindow>, languages: String?) = coroutineScope {
            windows.forEach { (id, window) -> launch { land(id, window, languages) } }
        }

        private suspend fun land(id: String, window: SyncThreadWindow, languages: String?) {
            try {
                val thread = held[id] ?: expecting(id).takeIf { it.isUnread } ?: return
                thread.land(window.messages, window.etag, languages)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (@Suppress("TooGenericExceptionCaught") failure: Exception) {
                Timber.w("Fenêtre jointe non rangée (%s)", failure.javaClass.simpleName)
            }
        }

        override fun caughtUp() = absence.caughtUp(away)
    }
}

/** L'app est devant l'utilisateur : ni un push, ni un service ne l'a réveillée. */
private fun appIsForeground(): Boolean {
    val state = RunningAppProcessInfo()
    ActivityManager.getMyMemoryState(state)
    return state.importance == RunningAppProcessInfo.IMPORTANCE_FOREGROUND
}

@Module
@InstallIn(SingletonComponent::class)
internal interface JoinedThreadWindowsModule {
    @Binds
    fun joining(windows: JoinedThreadWindows): ThreadWindowJoining

    @Binds
    @IntoSet
    fun realtime(windows: JoinedThreadWindows): RealtimeBinding
}
