package me.meeshy.app.calls

import androidx.lifecycle.ViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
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
) {
    /** Au plus une reprise, à la première connexion ; rien si l'appareil est déjà en appel ou l'appel n'est plus dû. */
    fun resumes(): Flow<CallLaunchResumeRequest> = flow {
        connections.firstOrNull() ?: return@flow
        emitAll(flow { check()?.let { emit(it) } })
    }

    suspend fun check(): CallLaunchResumeRequest? {
        val me = currentUserId()?.takeIf { it.isNotEmpty() } ?: return null
        if (!isIdle()) return null
        val session = runCatching { ownActiveCall() }.getOrNull() ?: return null
        if (!isIdle() || !CallResumePolicy.shouldResumeOnLaunch(session, me)) return null
        val others = session.participants.filter { it.userId != me && !it.hasLeft }
        val isGroup = others.size > 1
        val remote = session.remoteParticipant(me)
        return CallLaunchResumeRequest(
            callId = session.id,
            conversationId = session.conversationId,
            peerId = if (isGroup) session.conversationId else remote?.userId.orEmpty(),
            peerName = remote?.user?.displayName ?: remote?.user?.username ?: fallbackPeerName,
            isVideo = session.isVideo,
            isGroupConversation = isGroup,
        )
    }
}

/** Le pont Hilt de [CallLaunchResume] : un seul lecteur par session d'app, sans toucher à `CallViewModel`. */
@HiltViewModel
class CallLaunchResumeViewModel @Inject constructor(
    private val socket: SocketManager,
    private val calls: ActiveCallRepository,
    private val session: SessionRepository,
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
        ).resumes()
}
