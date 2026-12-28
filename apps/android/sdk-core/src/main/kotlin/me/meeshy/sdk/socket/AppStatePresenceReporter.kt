package me.meeshy.sdk.socket

import me.meeshy.sdk.model.socket.SocketEventNames
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.json.JSONObject
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Déclare l'état foreground/background du process au gateway via
 * `presence:app-state` (CLIENT_EVENTS.PRESENCE_APP_STATE) — le maillon Android
 * manquant du routage sonnerie socket-vs-push (audit appels 2026-07-11 #5).
 *
 * Le gateway ne VoIP-push que les callees NON confirmés foreground
 * (`socket.data.appForeground`, CallEventsHandler) : sans cette émission, un
 * Android app-ouverte-socket-vif recevait le push full-screen EN PLUS de l'UI
 * d'appel entrant in-app — double sonnerie.
 *
 * Deux règles, celles du web (`app-state-presence.ts`) :
 * - **À chaque authentification** ([bind], #26647) — la donnée serveur est
 *   par-socket, et le gateway l'ignore tant qu'il ne connaît pas le compte de la
 *   socket. Dite à `authenticated`, elle compte du premier coup, que le gateway
 *   l'accuse ou non.
 * - **Edge-only** ensuite ([onAppStateChanged]) — un état identique répété
 *   n'émet pas, et une transition socket fermée attend l'authentification.
 *
 * Synchronized : l'émission part sous le même verrou que le changement d'état,
 * pour que le dernier état dit soit toujours le dernier reçu.
 */
@Singleton
class AppStatePresenceReporter @Inject constructor(
    private val socketManager: SocketManager,
) {
    private val lock = Any()
    private val _foreground = MutableStateFlow<Boolean?>(null)

    /**
     * Dernier état foreground connu (`null` avant la première transition) —
     * observable par le CallViewModel pour les emits per-call
     * `call:backgrounded`/`foregrounded` (grâce heartbeat in-call).
     */
    val foreground: StateFlow<Boolean?> = _foreground.asStateFlow()

    /** Déclare le dernier état connu à chaque `authenticated`. À appeler avant la première connexion. */
    fun bind(scope: CoroutineScope): Job = scope.launch {
        socketManager.authenticated.collect { declareKnownState() }
    }

    /** Transition foreground/background du process (edge-only). */
    fun onAppStateChanged(foreground: Boolean) = synchronized(lock) {
        if (_foreground.value == foreground) return
        _foreground.value = foreground
        if (socketManager.isConnected) emit(foreground)
    }

    private fun declareKnownState() = synchronized(lock) {
        _foreground.value?.let(::emit)
    }

    private fun emit(foreground: Boolean) =
        socketManager.emit(SocketEventNames.PRESENCE_APP_STATE, JSONObject().put("foreground", foreground))
}
