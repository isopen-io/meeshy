package me.meeshy.sdk.e2ee.libsignal

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import java.time.Instant
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.math.abs
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import me.meeshy.core.e2ee.content.E2eeSignalAction
import me.meeshy.core.e2ee.open.E2eeOpenOutcome
import me.meeshy.core.e2ee.signal.E2eeSignalAuthority
import me.meeshy.core.e2ee.signal.E2eeSignalVerdict
import me.meeshy.core.e2ee.store.E2eeReceivedSignal
import me.meeshy.core.e2ee.store.isSameAccount
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.RealtimeBinding
import me.meeshy.sdk.socket.SocketManager
import timber.log.Timber

/** Ce que devient un signal jugé applicable : appliqué, en attente de sa ligne, ou retenu sans rien détruire. */
private enum class SignalApplication { DONE, WAITING, HELD }

/** Ce qu'une réaction a fait de la ligne locale : sans ligne, rien n'est gardé. */
internal enum class ReactionWrite { NO_ROW, UNCHANGED, MOVED }

/** Ce que l'application d'un signal écrit sur cet appareil ; `false` ([pin], [markViewOnceOpened]) : la ligne n'y est pas encore. */
internal interface EndToEndSignalStore {
    /** La conversation de la ligne locale de [messageId] ; `null` quand cet appareil n'en a pas. */
    suspend fun conversationOf(messageId: String): String?

    /** Émet quand la ligne de l'un de ces messages existe. */
    fun arrivals(messageIds: Set<String>): Flow<Unit>
    suspend fun markDeleted(messageId: String, conversationId: String, deletedAtIso: String)

    /** La bulle se masque comme sur une annonce : le clair reste au coffre. */
    suspend fun maskDeleted(messageId: String, conversationId: String, deletedAtIso: String)
    suspend fun markViewOnceOpened(messageId: String, conversationId: String, openedBy: String): Boolean
    suspend fun react(messageId: String, conversationId: String, emoji: String, adding: Boolean, userId: String): ReactionWrite
    suspend fun pin(messageId: String, conversationId: String, pinnedAtIso: String?, pinnedBy: String?): Boolean
    fun typing(conversationId: String, userId: String, active: Boolean)
}

/**
 * **Appliquer un signal chiffré reçu** (#13142, #14618), miroir de `EndToEndSignalApplier` (iOS). Chaque signal est jugé par
 * [E2eeSignalAuthority] contre l'auteur AUTHENTIFIÉ du message visé, lu au coffre — jamais contre ce que la passerelle
 * annonce —, puis appliqué et RÉGLÉ. Un signal qui devance son message, ou la LIGNE de son message, attend au coffre, au plus
 * [AWAIT_LIMIT_MILLIS], et se rejuge à l'arrivée de la ligne ; ceux qui le suivent sur la même cible attendent avec lui.
 *
 * Une suppression pour tous d'un CONTACT dont un changement d'identité (clé remplacée, appareil ajouté) n'est pas encore lu
 * MASQUE la bulle sans vider le coffre, et reste en attente jusqu'à ce que l'utilisateur ait lu l'alerte (#24341, iOS
 * `EndToEndSignalErasure`) : une paire substituée par un serveur compromis ne détruit pas un clair avant d'avoir été montrée.
 * Mes propres appareils ne sont pas retenus ; un coffre illisible retient. Alerte lue ou absente, le coffre retient encore
 * le clair qu'un AUTRE appareil du contact, non vérifié, demande d'effacer (#24493) : même masque, même attente.
 *
 * La modification, les accusés et la progression de lecture sont reconnus et réglés sans effet, comme sur iOS.
 * Journal : jamais d'identifiant ni de contenu, des motifs et des classes d'erreur.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@Singleton
internal class EndToEndSignalApplier internal constructor(
    private val signaling: EndToEndSignaling,
    private val store: EndToEndSignalStore,
    private val account: () -> String?,
    private val opened: Flow<E2eeOpenOutcome>,
    private val reconnections: Flow<Unit>,
    private val scope: CoroutineScope,
    /** `(moi, expéditeur)` : `true` tant qu'un changement d'identité de l'expéditeur n'est pas lu, ou qu'on ne peut pas le savoir. */
    private val senderUnsettled: suspend (String, String) -> Boolean,
    private val nowMillis: () -> Long = System::currentTimeMillis,
) : RealtimeBinding {

    @Inject
    constructor(runtime: EndToEndMessagingRuntime, store: RoomEndToEndSignalStore, session: SessionRepository, socket: SocketManager) : this(
        runtime,
        store,
        { session.currentUserId },
        runtime.opened,
        merge(socket.connected, runtime.identityVersion.drop(1).map { }),
        CoroutineScope(SupervisorJob() + Dispatchers.IO),
        runtime::identityUnsettled,
    )

    private val draining = Mutex()
    private var jobs: List<Job> = emptyList()

    /** Les messages que des signaux attendent. */
    private val awaited = MutableStateFlow<Set<String>>(emptySet())

    override fun attach() {
        detach()
        jobs = listOf(
            scope.launch { opened.collect { if (it is E2eeOpenOutcome.Signal || it is E2eeOpenOutcome.Opened) guarded { drain() } } },
            scope.launch { reconnections.collect { guarded { drain() } } },
            scope.launch {
                awaited.flatMapLatest { ids -> if (ids.isEmpty()) emptyFlow() else store.arrivals(ids) }.collect { guarded { drain() } }
            },
            scope.launch { guarded { drain() } },
        )
    }

    override fun detach() {
        jobs.forEach { it.cancel() }
        jobs = emptyList()
    }

    /** Juge, applique et règle chaque signal en attente du compte de la session. */
    suspend fun drain(): Unit = draining.withLock {
        val me = account()?.takeIf { it.isNotBlank() } ?: return@withLock
        val pending = signaling.pending(me)
        if (pending.isEmpty()) {
            awaited.value = emptySet()
            return@withLock
        }
        val targets = pending.flatMap(::targetsOf).distinct()
        val entries = signaling.plaintexts(me, targets)
        val rows = targets.mapNotNull { id -> store.conversationOf(id)?.let { id to it } }.toMap()
        val waiting = mutableSetOf<String>()
        val held = mutableSetOf<String>()
        val settled = pending.filter { received ->
            val target = received.target
            val done = when {
                target != null && target in waiting -> false
                else -> when (val verdict = E2eeSignalAuthority.verdict(received, me, target?.let(entries::get), rows::get)) {
                    E2eeSignalVerdict.Apply -> when (applied(received, me)) {
                        SignalApplication.DONE -> true
                        SignalApplication.WAITING -> false
                        SignalApplication.HELD -> {
                            target?.let(held::add)
                            false
                        }
                    }
                    E2eeSignalVerdict.AwaitTarget -> false
                    is E2eeSignalVerdict.Reject -> {
                        Timber.w("e2ee signal refused: %s", verdict.reason)
                        true
                    }
                }
            }
            if (!done && target != null) waiting += target
            done || nowMillis() - received.storedAt > AWAIT_LIMIT_MILLIS
        }
        signaling.settle(me, settled.map { it.signalId })
        // Une suppression retenue n'attend pas une ligne : elle se rejuge quand l'alerte d'identité a été lue, ou l'appareil vérifié.
        awaited.value = (waiting - held).take(MAX_AWAITED_TARGETS).toSet()
    }

    private fun targetsOf(received: E2eeReceivedSignal): List<String> =
        (received.signal.action as? E2eeSignalAction.Receipt)?.targets ?: listOfNotNull(received.target)

    /** [SignalApplication.WAITING] quand la ligne manque encore ou que la base a refusé « pas maintenant » : le signal reste en attente. */
    private suspend fun applied(received: E2eeReceivedSignal, me: String): SignalApplication = try {
        when {
            holdsBack(received, me) -> SignalApplication.HELD
            else -> apply(received, me)
        }
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (failure: Exception) {
        Timber.w("e2ee signal not applied: %s", failure.javaClass.simpleName)
        SignalApplication.WAITING
    }

    /**
     * `true` : la suppression vient d'un contact dont l'identité a changé sans que je l'aie lu. La bulle est masquée, rien
     * n'est effacé. Toute incertitude (coffre illisible, base qui refuse) retient aussi.
     */
    private suspend fun holdsBack(received: E2eeReceivedSignal, me: String): Boolean {
        val action = received.signal.action as? E2eeSignalAction.DeleteForEveryone ?: return false
        if (isSameAccount(received.senderUserId, me)) return false
        val unsettled = try {
            senderUnsettled(me, received.senderUserId)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            Timber.w("e2ee sender standing unreadable: %s", failure.javaClass.simpleName)
            true
        }
        if (!unsettled) return false
        mask(action, received)
        return true
    }

    private suspend fun mask(action: E2eeSignalAction.DeleteForEveryone, received: E2eeReceivedSignal) {
        try {
            store.maskDeleted(action.target, received.conversationId, sentAtIso(received))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            Timber.w("e2ee held deletion not masked: %s", failure.javaClass.simpleName)
        }
    }

    /**
     * Le coffre décide DANS sa transaction : il efface, ou retient le clair d'un message que l'appareil du signal n'a pas
     * écrit et que je n'ai pas vérifié (#24493). Retenu, la bulle se masque et le signal attend, comme sous une alerte non lue.
     */
    private suspend fun delete(action: E2eeSignalAction.DeleteForEveryone, received: E2eeReceivedSignal, me: String): SignalApplication {
        if (!signaling.eraseDeleted(me, received)) {
            mask(action, received)
            return SignalApplication.HELD
        }
        store.markDeleted(action.target, received.conversationId, sentAtIso(received))
        return SignalApplication.DONE
    }

    /** L'heure est celle que l'expéditeur a écrite : elle ne dépasse jamais la mienne. */
    private fun sentAtIso(received: E2eeReceivedSignal): String =
        Instant.ofEpochMilli(minOf(received.signal.sentAt, nowMillis())).toString()

    private suspend fun apply(received: E2eeReceivedSignal, me: String): SignalApplication {
        val conversation = received.conversationId
        val sentAt = sentAtIso(received)
        val written = when (val action = received.signal.action) {
            is E2eeSignalAction.DeleteForEveryone -> return delete(action, received, me)
            is E2eeSignalAction.ViewOnceOpened -> store.markViewOnceOpened(action.target, conversation, received.senderUserId)
            is E2eeSignalAction.Reaction ->
                store.react(action.target, conversation, action.emoji, !action.removed, received.senderUserId) != ReactionWrite.NO_ROW
            is E2eeSignalAction.Pin -> store.pin(
                action.target, conversation,
                pinnedAtIso = sentAt.takeIf { action.pinned },
                pinnedBy = received.senderUserId.takeIf { action.pinned },
            )
            is E2eeSignalAction.Typing -> {
                if (abs(nowMillis() - received.signal.sentAt) <= TYPING_FRESHNESS_MILLIS) {
                    store.typing(conversation, received.senderUserId, action.active)
                }
                true
            }
            is E2eeSignalAction.Edit, is E2eeSignalAction.Receipt, is E2eeSignalAction.ReadProgress, is E2eeSignalAction.Unknown -> true
        }
        return if (written) SignalApplication.DONE else SignalApplication.WAITING
    }

    private suspend fun guarded(work: suspend () -> Unit) {
        try {
            work()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            Timber.w("e2ee signals deferred: %s", failure.javaClass.simpleName)
        }
    }

    internal companion object {
        /** La rétention des enveloppes de la passerelle : au-delà, le message visé ne viendra plus. */
        const val AWAIT_LIMIT_MILLIS = 30L * 86_400_000L

        /** Une frappe plus vieille ne dit plus rien de ce qui se passe maintenant. */
        const val TYPING_FRESHNESS_MILLIS = 30_000L

        /** La borne des identifiants qu'une requête SQLite observe. */
        const val MAX_AWAITED_TARGETS = 400
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface EndToEndSignalModule {
    @Binds
    @IntoSet
    fun bindRealtime(applier: EndToEndSignalApplier): RealtimeBinding
}
