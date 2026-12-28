package me.meeshy.app.calls

import androidx.lifecycle.ViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import java.util.concurrent.atomic.AtomicBoolean
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.firstOrNull
import kotlinx.coroutines.flow.flow
import me.meeshy.sdk.call.ActiveCallRepository
import me.meeshy.sdk.model.call.ActiveCallSession
import me.meeshy.sdk.model.call.CallResumePolicy
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.SocketManager

/** L'appel que le serveur garde encore à l'utilisateur, prêt à être rejoint (#24466). */
data class CallLaunchResumeRequest(
    val callId: String,
    val conversationId: String,
    val peerId: String,
    val peerName: String,
    val isVideo: Boolean,
    val isGroupConversation: Boolean,
)

/**
 * **Une relecture par session d'app** (iOS `CallLaunchResume.armed`) : l'activité recréée (rotation, thème, langue,
 * retour depuis le lanceur) recompose `MeeshyApp` et relance son effet ; le loquet, tenu par le processus, l'empêche
 * de rejoindre une seconde fois un appel que l'utilisateur vient de quitter pendant la grâce du serveur.
 */
@Singleton
class CallLaunchResumeLatch @Inject constructor() {
    private val spent = AtomicBoolean(false)

    val isSpent: Boolean get() = spent.get()

    /** Vrai pour le seul premier appelant. */
    fun spend(): Boolean = spent.compareAndSet(false, true)
}

/**
 * **L'appel que cet appareil REPREND** (iOS `CallResumeLedger`) : tant que sa liaison ne s'est pas rétablie, une panne
 * n'est pas une fin — l'appareil s'accorde la grâce du serveur et renonce en silence ([CallResumePolicy]). Tenu par le
 * processus : la reprise est inscrite avant que l'écran d'appel ne la construise.
 */
@Singleton
class CallResumeLedger @Inject constructor() {
    @Volatile
    private var resumingCallId: String? = null

    fun begin(callId: String) {
        resumingCallId = callId
    }

    fun isResuming(callId: String): Boolean = callId.isNotEmpty() && callId == resumingCallId
}

/**
 * **Reprendre au lancement l'appel que le serveur garde encore** (#9111, iOS `CallLaunchResume`).
 *
 * L'app tuée ou plantée pendant un appel : la passerelle tient la ligne du partant pendant la grâce de reprise. À la
 * PREMIÈRE connexion du socket, l'appel en cours de l'utilisateur est relu (`GET /calls/active`) ; si sa ligne est
 * encore vivante et que quelqu'un l'attend ([CallResumePolicy.shouldResumeOnLaunch]), la reprise est due. Rien ne
 * se construit d'autre : la pile d'appel n'est sollicitée que par le consommateur d'une reprise due.
 */
class CallLaunchResume(
    private val connections: Flow<Unit>,
    private val ownActiveCall: suspend () -> ActiveCallSession?,
    private val currentUserId: () -> String?,
    private val isIdle: () -> Boolean,
    private val fallbackPeerName: String = "",
    private val latch: CallLaunchResumeLatch = CallLaunchResumeLatch(),
    private val ledger: CallResumeLedger = CallResumeLedger(),
) {
    /**
     * Au plus une reprise par session d'app, à la première connexion ; rien si l'appareil est déjà en appel ou l'appel
     * n'est plus dû. Le loquet ne se consomme qu'une fois la relecture FAITE : un effet annulé avant la connexion ou
     * pendant la lecture laisse la reprise au suivant, et deux lecteurs concurrents n'en rendent qu'une.
     */
    fun resumes(): Flow<CallLaunchResumeRequest> = flow {
        if (latch.isSpent) return@flow
        connections.firstOrNull() ?: return@flow
        val due = check()
        if (!latch.spend() || due == null) return@flow
        ledger.begin(due.callId)
        emit(due)
    }

    suspend fun check(): CallLaunchResumeRequest? {
        val me = currentUserId()?.takeIf { it.isNotEmpty() } ?: return null
        if (!isIdle()) return null
        val session = readOwnCall() ?: return null
        if (!isIdle() || !CallResumePolicy.shouldResumeOnLaunch(session, me)) return null
        // iOS compte TOUS les autres membres, partis compris : un groupe dont un membre est sorti reste un groupe.
        val isGroup = session.participants.map { it.userId }.toSet().minus(me).size > 1
        val remote = session.remoteParticipant(me)
        return CallLaunchResumeRequest(
            callId = session.id,
            conversationId = session.conversationId,
            // Un groupe n'a pas de pair à négocier : comme « Rejoindre » du fil, le maillage prend la conversation.
            peerId = if (isGroup) "" else remote?.userId.orEmpty(),
            peerName = remote?.user?.displayName ?: remote?.user?.username ?: fallbackPeerName,
            isVideo = session.isVideo,
            isGroupConversation = isGroup,
        )
    }

    /** Une relecture en échec vaut « rien à reprendre » ; annulée, elle n'a rien appris et ne consomme pas la reprise. */
    private suspend fun readOwnCall(): ActiveCallSession? = try {
        ownActiveCall()
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        null
    }
}

/** Le pont Hilt de [CallLaunchResume] : un seul lecteur par session d'app, sans toucher à `CallViewModel`. */
@HiltViewModel
class CallLaunchResumeViewModel @Inject constructor(
    private val socket: SocketManager,
    private val calls: ActiveCallRepository,
    private val session: SessionRepository,
    private val latch: CallLaunchResumeLatch,
    private val ledger: CallResumeLedger,
) : ViewModel() {

    /** La reprise due à la première connexion, au plus une ; [isIdle] est relu au moment de la décision. */
    fun resumes(isIdle: () -> Boolean): Flow<CallLaunchResumeRequest> =
        CallLaunchResume(
            connections = flow {
                if (socket.isConnected) emit(Unit)
                emitAll(socket.connected)
            },
            ownActiveCall = { calls.ownActiveCall() },
            currentUserId = { session.currentUser.value?.id },
            isIdle = isIdle,
            latch = latch,
            ledger = ledger,
        ).resumes()
}
