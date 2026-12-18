package me.meeshy.app.calls

import org.webrtc.PeerConnection.PeerConnectionState

/**
 * La loi du débounce de coupure (iOS `QualityThresholds.disconnectDebounceSeconds`, 3,5 s) : un `DISCONNECTED`
 * est un souffle ICE qui guérit seul (migration de chemin, perte brève) ; réagir aussitôt provoque du ballet de
 * reconnexion et un libellé « Reconnexion… » pour rien. Seul l'état de connexion COMPLET du pair (ICE + DTLS)
 * fait autorité : un ICE connecté dont DTLS tourne encore n'est pas « connecté ».
 *
 * Pure : aucune horloge ici, le moniteur arme l'échéance [DISCONNECT_DEBOUNCE_MS] et rejoue [verdictOf].
 */
internal object CallDisconnectDebounce {
    /** iOS `QualityThresholds.disconnectDebounceSeconds` = 3,5 s. */
    const val DISCONNECT_DEBOUNCE_MS: Long = 3_500L

    enum class Verdict {
        /** Pair connecté de bout en bout : annule toute échéance, ferme un cycle ouvert. */
        Up,

        /** Coupure à débouncer : armer l'échéance, ne rien signaler. */
        Pending,

        /** Échec décisif : cycle + relance immédiats. */
        Failed,

        /**
         * Pré-connexion, fermeture : aucune échéance ne survit, rien à signaler. iOS escalade `.closed` ; Android
         * ne voit `CLOSED` que de sa propre fermeture (`WebRtcEngine.close`, avant `CallIceStateMonitor.end`), où
         * une relance viserait un pair détruit et un `call:reconnecting` partirait au raccroché.
         */
        Quiet,
    }

    fun verdictOf(state: PeerConnectionState): Verdict = when (state) {
        PeerConnectionState.CONNECTED -> Verdict.Up
        PeerConnectionState.DISCONNECTED -> Verdict.Pending
        PeerConnectionState.FAILED -> Verdict.Failed
        PeerConnectionState.NEW, PeerConnectionState.CONNECTING, PeerConnectionState.CLOSED -> Verdict.Quiet
    }
}
