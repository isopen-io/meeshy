package me.meeshy.sdk.socket

import me.meeshy.sdk.model.socket.SocketAck
import me.meeshy.sdk.model.socket.SocketAckParsing
import me.meeshy.sdk.model.socket.SocketAckPayloadSource
import me.meeshy.sdk.model.socket.SocketEventNames
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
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
 * d'appel entrant in-app — double sonnerie. Miroir de l'émission iOS
 * (`AppStatePresenceReporter.swift`).
 *
 * Trois règles, symétriques d'iOS :
 * - **Edge-only** sur [onAppStateChanged] — un état identique répété n'émet pas.
 * - **Replay sur (re)connexion** ([onSocketConnected]) — la donnée serveur est
 *   par-socket ; une socket fraîche ne sait rien tant qu'on ne re-déclare pas.
 * - **Redit UNE fois si refusé** ([onSocketAuthenticated], #26647) — le gateway
 *   accuse l'état une fois appliqué au compte de la socket. `NOT_AUTHENTICATED`
 *   dit qu'il est arrivé avant la fin de l'authentification, et que la sonnerie
 *   n'en tient pas compte. Un gateway antérieur n'accuse rien : rien ne repart,
 *   la connexion suivante redira l'état.
 *
 * Synchronized : les transitions lifecycle, les callbacks de connexion et les
 * accusés arrivent sur des threads différents ; l'émission part sous le même
 * verrou, pour que le dernier état dit soit toujours le dernier reçu.
 */
@Singleton
class AppStatePresenceReporter @Inject constructor(
    private val socketManager: SocketManager,
) {
    /**
     * Ce que la connexion courante a appris de sa déclaration : un refus et
     * `authenticated` arrivent dans un ordre ou dans l'autre, et l'état n'est
     * redit qu'à leur rencontre.
     */
    private enum class Standing { SILENT, REFUSED, AUTHENTICATED, RESTATED }

    private val lock = Any()
    private val _foreground = MutableStateFlow<Boolean?>(null)
    private var connection = 0
    private var standing = Standing.SILENT

    /**
     * Dernier état foreground connu (`null` avant la première transition) —
     * observable par le CallViewModel pour les emits per-call
     * `call:backgrounded`/`foregrounded` (grâce heartbeat in-call).
     */
    val foreground: StateFlow<Boolean?> = _foreground.asStateFlow()

    /** Transition foreground/background du process (edge-only). */
    fun onAppStateChanged(foreground: Boolean) = synchronized(lock) {
        if (_foreground.value == foreground) return
        _foreground.value = foreground
        emit(foreground)
    }

    /** Une socket vient de (re)monter : re-déclare le dernier état connu. */
    fun onSocketConnected() = synchronized(lock) {
        connection += 1
        standing = Standing.SILENT
        declareKnownState()
    }

    /** `authenticated` : le gateway connaît maintenant le compte de la socket. */
    fun onSocketAuthenticated() = synchronized(lock) { learn(Standing.AUTHENTICATED) }

    /** [refusedOn] nomme la connexion qui a reçu le refus : celui d'une connexion passée ne dit rien de la courante. */
    private fun onRefusedBeforeAuthentication(refusedOn: Int) = synchronized(lock) {
        if (refusedOn == connection) learn(Standing.REFUSED)
    }

    private fun learn(news: Standing) {
        when (standing) {
            Standing.SILENT -> standing = news
            Standing.REFUSED, Standing.AUTHENTICATED -> if (news != standing) {
                standing = Standing.RESTATED
                declareKnownState()
            }
            Standing.RESTATED -> Unit
        }
    }

    private fun declareKnownState() {
        _foreground.value?.let(::emit)
    }

    private fun emit(foreground: Boolean) {
        val emittedOn = connection
        socketManager.emit(SocketEventNames.PRESENCE_APP_STATE, JSONObject().put("foreground", foreground)) { reply ->
            if (isRefusedBeforeAuthentication(reply)) onRefusedBeforeAuthentication(emittedOn)
        }
    }

    private fun isRefusedBeforeAuthentication(reply: Array<Any>): Boolean {
        val ack = SocketAckParsing.parse((reply.firstOrNull() as? JSONObject)?.toString(), SocketAckPayloadSource.NONE)
        return (ack as? SocketAck.Refused)?.refusal?.code == NOT_AUTHENTICATED
    }

    private companion object {
        const val NOT_AUTHENTICATED = "NOT_AUTHENTICATED"
    }
}
