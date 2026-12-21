package me.meeshy.app.calls

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.onEach
import me.meeshy.app.calls.CallDisconnectDebounce.Verdict
import me.meeshy.sdk.call.WebRtcEngine
import me.meeshy.sdk.socket.CallSignalManager
import org.webrtc.PeerConnection.PeerConnectionState

/**
 * Réconciliation ICE ↔ FSM/serveur — le maillon résilience : avant lui, un
 * handoff réseau (WiFi→LTE) figeait le média Android pour toujours, l'appel
 * restant « actif » côté serveur (les heartbeats de la socket survivent au média
 * mort). Parité iOS `WebRTCService+ClientDelegate` et `CallManager+WebRTCDelegate`.
 *
 * L'autorité est l'état de connexion COMPLET du pair (`PeerConnectionState`, ICE + DTLS), comme iOS
 * `RTCPeerConnectionState` ; l'état ICE n'est plus qu'un diagnostic (journal réseau).
 *  - `DISCONNECTED` mid-call = souffle transitoire (souvent auto-guéri) : débouncé
 *    [CallDisconnectDebounce.DISCONNECT_DEBOUNCE_MS] (3,5 s, iOS `disconnectDebounceSeconds`). Une coupure qui
 *    guérit avant l'échéance n'émet rien : ni signal, ni libellé, ni tentative consommée. À l'échéance, toujours
 *    coupé : FSM Reconnecting + `call:reconnecting` + restart ICE.
 *  - `DISCONNECTED` pendant un cycle déjà ouvert = soubresaut du restart en vol : ignoré, la relance en cours et le
 *    budget de tentatives du VM tiennent la boucle (iOS : `.reconnecting where !isFatal`). Le relancer à chaque
 *    échéance renégocierait toutes les 3,5 s et rendrait périmée la réponse d'un réseau lent avant qu'elle arrive.
 *  - `FAILED` mid-call = cycle + restart ICE immédiats, y compris pendant un cycle ouvert (iOS `escalate: true`) ;
 *    renégociation par le côté qui a vu la coupure, appelé compris (iOS) ; une collision est tranchée par le rôle de
 *    négociation parfaite — c'est le [restartIce] fourni qui le décide.
 *  - retour `CONNECTED` après un stall = `call:reconnected` + MediaConnected (FSM Reconnecting → Connected).
 * L'ICE pré-connexion (checking initial) reste hors sujet : c'est la phase
 * Connecting de la FSM, pas un stall.
 */
internal class CallIceStateMonitor(
    private val engine: WebRtcEngine,
    private val signals: CallSignalManager,
    private val debounceMs: Long = CallDisconnectDebounce.DISCONNECT_DEBOUNCE_MS,
) {
    private var pendingDisconnect: Job? = null

    private var callId: String = ""
    private var selfId: String = ""
    private var connected: Boolean = false
    private var onMediaConnected: (() -> Unit)? = null
    private var onMediaStalled: (() -> Unit)? = null
    private var restartIce: () -> Unit = {}

    /** `true` between a mid-call ICE stall and its recovery; gates the reconnect signalling. */
    var stalled: Boolean = false
        private set

    /** 1-based count of stall cycles this call, carried on `call:reconnecting`. */
    private var reconnectAttempt: Int = 0

    /** A call opens: forget everything of the previous one. */
    fun begin(
        callId: String,
        selfId: String,
        onMediaConnected: () -> Unit,
        onMediaStalled: () -> Unit,
    ) {
        this.callId = callId
        this.selfId = selfId
        this.connected = false
        this.stalled = false
        this.reconnectAttempt = 0
        this.onMediaConnected = onMediaConnected
        this.onMediaStalled = onMediaStalled
    }

    /** Suit l'état du pair dans [scope] ; [restartIce] est la relance (+ renégociation) d'un FAILED ou d'une échéance. */
    fun observe(scope: CoroutineScope, restartIce: () -> Unit) {
        this.restartIce = restartIce
        engine.peerConnectionState
            .onEach { onPeerState(scope, it) }
            .launchIn(scope)
    }

    /** The call is over: drop the callbacks and the stall bookkeeping. */
    fun end() {
        cancelPendingDisconnect()
        onMediaConnected = null
        onMediaStalled = null
        connected = false
        stalled = false
        reconnectAttempt = 0
    }

    /**
     * Un cycle de reconnexion démarré par un déclencheur extérieur à l'ICE (arête réseau, lien à moitié
     * ouvert) : le pair se dit encore connecté, mais le cycle est ouvert. Le retour `CONNECTED` qui suit le
     * referme comme un stall ICE ([onIceUp]). La FSM est déjà passée en reconnexion par le déclencheur.
     */
    fun beginExternalCycle() {
        if (!connected || stalled) return
        stalled = true
        reconnectAttempt = minOf(reconnectAttempt + 1, MAX_WIRE_ATTEMPT)
        signals.emitReconnecting(callId, selfId, attempt = reconnectAttempt)
    }

    /**
     * Rattrapage par niveau (#8270) : le pair est déjà `CONNECTED` alors que la FSM négocie encore. Même
     * issue que le front ICE manqué — `call:reconnected` si un cycle était ouvert, puis « connecté ».
     */
    fun catchUpConnected() {
        connected = true
        if (stalled) {
            stalled = false
            signals.emitReconnected(callId, selfId)
        }
        onMediaConnected?.invoke()
    }

    /** `true` quand le pair est connecté de bout en bout (ICE + DTLS) : l'ICE seul ne suffit pas. */
    val isPeerConnected: Boolean
        get() = engine.peerConnectionState.value == PeerConnectionState.CONNECTED

    private fun cancelPendingDisconnect() {
        pendingDisconnect?.cancel()
        pendingDisconnect = null
    }

    private fun onPeerState(scope: CoroutineScope, state: PeerConnectionState) {
        when (CallDisconnectDebounce.verdictOf(state)) {
            Verdict.Up -> {
                cancelPendingDisconnect()
                onIceUp()
            }
            Verdict.Pending -> armDisconnect(scope)
            Verdict.Failed -> {
                cancelPendingDisconnect()
                onIceStalled(restart = true)
            }
            Verdict.Quiet -> cancelPendingDisconnect()
        }
    }

    private fun armDisconnect(scope: CoroutineScope) {
        if (!connected || stalled || pendingDisconnect?.isActive == true) return
        pendingDisconnect = scope.launch {
            delay(debounceMs)
            pendingDisconnect = null
            if (!stalled && engine.peerConnectionState.value == PeerConnectionState.DISCONNECTED) {
                onIceStalled(restart = true)
            }
        }
    }

    private fun onIceUp() {
        if (!connected) {
            connected = true
            onMediaConnected?.invoke()
            return
        }
        if (!stalled) return
        stalled = false
        signals.emitReconnected(callId, selfId)
        onMediaConnected?.invoke()
    }

    private fun onIceStalled(restart: Boolean) {
        if (!connected) return
        if (!stalled) {
            stalled = true
            // Clampé à la borne du schéma gateway (attempt ≤ 10, Zod) : au-delà
            // la validation rejetterait le signal en silence (fire-and-forget)
            // et le serveur ne saurait plus que l'appel se reconnecte encore.
            reconnectAttempt = minOf(reconnectAttempt + 1, MAX_WIRE_ATTEMPT)
            signals.emitReconnecting(callId, selfId, attempt = reconnectAttempt)
            onMediaStalled?.invoke()
        }
        if (restart) restartIce()
    }

    private companion object {
        /** Borne du schéma gateway `socketReconnectingSchema` (`attempt ≤ 10`). */
        const val MAX_WIRE_ATTEMPT = 10
    }
}
