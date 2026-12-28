package me.meeshy.app.calls

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import me.meeshy.sdk.socket.CallSignalManager
import me.meeshy.sdk.socket.SocketManager
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Ce qu'une socket qui (re)naît rattrape des appels, à CHAQUE authentification, comme le web (`call-socket-bridge.ts`) :
 * d'abord les fins et les refus que la passerelle n'a pas accusés, puis les appels qui sonnent encore et dont cette
 * socket a manqué l'annonce. À la simple connexion, la passerelle ignorerait la question et refuserait les fins (#26647).
 */
@Singleton
class CallCatchUp @Inject constructor(
    private val sockets: SocketManager,
    private val signals: CallSignalManager,
    private val ends: CallEndReconciler,
) {
    /** À appeler avant la première connexion. */
    fun bind(scope: CoroutineScope): Job = scope.launch {
        sockets.authenticated.collect {
            ends.onSocketAuthenticated()
            signals.emitCheckActive()
        }
    }
}
