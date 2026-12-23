package me.meeshy.sdk.model.call

/**
 * #24129 — un état de l'appel qui se dit par une ICÔNE seule (miroir d'iOS `CallStateIcon`) : la reconnexion, le serveur
 * perdu, le micro de l'autre coupé. La phrase n'est plus écrite à l'écran ; elle reste ce que TalkBack lit.
 */
enum class CallStateIcon {
    /** Le réseau de l'appareil est ABSENT (iOS `networkLost`) : distinct de la reprise du lien, qui a un réseau. */
    NETWORK_LOST,
    RECONNECTING,
    SIGNALING_DEGRADED,
    PEER_MUTED,

    /** #25359 — l'AUTRE a perdu son réseau et revient (`call:peer-reconnecting`) : distinct de MA reconnexion. */
    PEER_RECONNECTING,
}

object CallStateIcons {

    /**
     * La rangée de la scène audio, dans l'ordre où elle se lit (iOS `CallStateIcon.statusRow`, qui déclare `networkLost`
     * sans encore le produire) : le réseau perdu, puis la reconnexion, puis celle du pair. Sans réseau la reprise n'a
     * rien à dire de plus : l'icône du réseau perdu la remplace.
     */
    fun stage(
        isReconnecting: Boolean,
        isPeerMuted: Boolean,
        isSignalingDegraded: Boolean,
        isNetworkLost: Boolean = false,
        isPeerReconnecting: Boolean = false,
    ): List<CallStateIcon> = listOfNotNull(
        CallStateIcon.NETWORK_LOST.takeIf { isNetworkLost },
        CallStateIcon.RECONNECTING.takeIf { isReconnecting && !isNetworkLost },
        CallStateIcon.PEER_RECONNECTING.takeIf { isPeerReconnecting },
        CallStateIcon.PEER_MUTED.takeIf { isPeerMuted },
        CallStateIcon.SIGNALING_DEGRADED.takeIf { isSignalingDegraded },
    )

    /**
     * Un seul état à la fois, le plus grave d'abord : le réseau perdu prime sur la reprise (même priorité que [stage], #25891),
     * une coupure du lien sur le micro de l'autre.
     */
    fun mostSerious(
        isReconnecting: Boolean,
        isSignalingDegraded: Boolean,
        isPeerMuted: Boolean,
        isPeerReconnecting: Boolean = false,
        isNetworkLost: Boolean = false,
    ): CallStateIcon? = when {
        isNetworkLost -> CallStateIcon.NETWORK_LOST
        isReconnecting -> CallStateIcon.RECONNECTING
        isSignalingDegraded -> CallStateIcon.SIGNALING_DEGRADED
        isPeerReconnecting -> CallStateIcon.PEER_RECONNECTING
        isPeerMuted -> CallStateIcon.PEER_MUTED
        else -> null
    }
}
