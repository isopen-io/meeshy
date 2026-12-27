package me.meeshy.sdk.model.call

/**
 * La ligne d'état d'une sonnerie sortante. Miroir de iOS `CallOutgoingStatus` : « Appel… », « En attente du
 * correspondant… » passé 6 s, et « Sonnerie… » dès que l'appareil de l'appelé sonne (il a rejoint la salle, #24241).
 */
enum class OutgoingRingingLabel { Placing, WaitingForPeer, PeerRinging }

/** La ligne d'état de l'appelé qui a décroché : « Connexion… », puis l'attente d'une offre qui tarde (iOS : 6 s). */
enum class ConnectingLabel { Connecting, WaitingForPeer }

/** Les sept motifs de fin que le panneau de fin sait dire (iOS `CallView+Copy.endReasonText`). */
enum class CallEndMotive { Local, Remote, Rejected, Missed, ConnectionLost, ContinuedElsewhere, Failed }

/**
 * Les lois de texte de l'écran d'appel, pures : « Appel en cours… » puis, passé
 * [SLOW_THRESHOLD_SECONDS], « En attente du correspondant… » avec son sous-texte ;
 * le motif de fin ; la fermeture automatique du panneau de fin.
 */
object CallStatusLabelLaw {
    const val SLOW_THRESHOLD_SECONDS: Long = 6
    const val ENDED_AUTO_DISMISS_MILLIS: Long = 1_500

    /** Un échec passager garde le panneau le temps d'un « Réessayer » : iOS `callEndRetryableSettleSeconds`, web `ENDED_RETRY_SCREEN_MS`. */
    const val ENDED_RETRYABLE_DISMISS_MILLIS: Long = 12_000

    /** L'appareil de l'appelé qui sonne l'emporte sur l'horloge : iOS `CallOutgoingStatus.of` (`.offering` ⇒ `.ringing`). */
    fun outgoing(secondsRinging: Long, peerRinging: Boolean = false): OutgoingRingingLabel = when {
        peerRinging -> OutgoingRingingLabel.PeerRinging
        secondsRinging >= SLOW_THRESHOLD_SECONDS -> OutgoingRingingLabel.WaitingForPeer
        else -> OutgoingRingingLabel.Placing
    }

    /** Un appelé qui a décroché sans avoir l'offre dit l'attente passé le seuil des 6 s ; l'offre appliquée l'efface. */
    fun connecting(awaitingOffer: Boolean, secondsWaiting: Long): ConnectingLabel =
        if (awaitingOffer && secondsWaiting >= SLOW_THRESHOLD_SECONDS) ConnectingLabel.WaitingForPeer else ConnectingLabel.Connecting

    fun showsHint(label: OutgoingRingingLabel): Boolean = label == OutgoingRingingLabel.WaitingForPeer

    fun motive(reason: CallEndReason?): CallEndMotive = when (reason) {
        null, CallEndReason.Local -> CallEndMotive.Local
        CallEndReason.Remote -> CallEndMotive.Remote
        CallEndReason.Rejected -> CallEndMotive.Rejected
        CallEndReason.Missed -> CallEndMotive.Missed
        CallEndReason.ConnectionLost -> CallEndMotive.ConnectionLost
        CallEndReason.ContinuedElsewhere -> CallEndMotive.ContinuedElsewhere
        is CallEndReason.Failed -> CallEndMotive.Failed
    }

    /**
     * Le panneau de fin se ferme seul après cette durée : 12 s quand l'écran OFFRE « Réessayer », 1,5 s sinon (iOS
     * `scheduleEndedSettle`, `canRetryCall ? callEndRetryableSettleSeconds : callEndSettleSeconds`). Le prédicat est
     * celui qui montre le bouton, jamais une seconde lecture du motif : la tenue suit ce que l'écran propose.
     */
    fun autoDismissMillis(retryOffered: Boolean): Long =
        if (retryOffered) ENDED_RETRYABLE_DISMISS_MILLIS else ENDED_AUTO_DISMISS_MILLIS
}
