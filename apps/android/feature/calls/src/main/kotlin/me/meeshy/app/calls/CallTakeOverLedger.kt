package me.meeshy.app.calls

import javax.inject.Inject
import javax.inject.Singleton

/**
 * **Le geste « Rejoindre » sur un appel en cours** (#26715) : la liste et le fil le déclarent, l'écran d'appel le prend
 * une fois, et son `call:join` porte alors `takeOver` — la passerelle ne reprend l'appel à un autre appareil du compte
 * que sur cette preuve. Tenu par le processus et jamais dans la route : une pile restaurée, la sonnerie, le retour de
 * socket ou la reprise au lancement ne portent aucun geste.
 *
 * Le geste ne vaut que pendant [GESTURE_WINDOW_MS] : la sonde qui le précède est asynchrone, et un écran quitté entre-temps
 * ne navigue pas. Sans borne, la déclaration attendrait la prochaine sonnerie du même appel pour la marquer.
 */
@Singleton
class CallTakeOverLedger internal constructor(private val nowMs: () -> Long) {

    @Inject
    constructor() : this({ System.nanoTime() / NANOS_PER_MS })

    private class Gesture(val callId: String, val atMs: Long)

    @Volatile
    private var declared: Gesture? = null

    fun declare(callId: String) {
        declared = Gesture(callId, nowMs())
    }

    /** Vrai une seule fois, pour l'appel déclaré et à temps ; prendre un autre appel oublie le geste. */
    fun consume(callId: String): Boolean {
        val gesture = declared
        declared = null
        return gesture != null && callId.isNotEmpty() && callId == gesture.callId &&
            nowMs() - gesture.atMs <= GESTURE_WINDOW_MS
    }

    companion object {
        const val GESTURE_WINDOW_MS = 10_000L
        private const val NANOS_PER_MS = 1_000_000L
    }
}
