package me.meeshy.sdk.model.call

/**
 * #24129 — un état de l'appel qui se dit par une ICÔNE seule (miroir d'iOS `CallStateIcon`) : la reconnexion, le serveur
 * perdu, mon micro ou celui de l'autre coupé, le haut-parleur. La phrase n'est plus écrite à l'écran ; elle reste ce que
 * TalkBack lit.
 */
enum class CallStateIcon {
    /** Le réseau de l'appareil est ABSENT (iOS `networkLost`) : distinct de la reprise du lien, qui a un réseau. */
    NETWORK_LOST,
    RECONNECTING,
    SIGNALING_DEGRADED,
    MUTED,
    PEER_MUTED,
    SPEAKER,

    /** #25359 — l'AUTRE a perdu son réseau et revient (`call:peer-reconnecting`) : distinct de MA reconnexion. */
    PEER_RECONNECTING,
}

object CallStateIcons {

    /**
     * La rangée de la scène audio, dans l'ordre où elle se lit (iOS `CallStateIcon.statusRow`, qui déclare `networkLost`
     * sans encore le produire) : le réseau perdu, la reconnexion, celle du pair, mon micro coupé, le contact en sourdine,
     * le haut-parleur, le serveur. Chaque état y a sa place, qu'il soit montré ou non : la scène y fait entrer et sortir
     * les icônes sans que leur ordre bouge.
     */
    val ROW: List<CallStateIcon> = listOf(
        CallStateIcon.NETWORK_LOST,
        CallStateIcon.RECONNECTING,
        CallStateIcon.PEER_RECONNECTING,
        CallStateIcon.MUTED,
        CallStateIcon.PEER_MUTED,
        CallStateIcon.SPEAKER,
        CallStateIcon.SIGNALING_DEGRADED,
    )

    /**
     * Les états montrés, dans l'ordre de [ROW]. Sans réseau la reprise n'a rien à dire de plus : l'icône du réseau perdu
     * la remplace.
     */
    fun stage(
        isReconnecting: Boolean,
        isPeerMuted: Boolean,
        isSignalingDegraded: Boolean,
        isNetworkLost: Boolean = false,
        isPeerReconnecting: Boolean = false,
        isMuted: Boolean = false,
        isSpeaker: Boolean = false,
    ): List<CallStateIcon> = ROW.filter { icon ->
        when (icon) {
            CallStateIcon.NETWORK_LOST -> isNetworkLost
            CallStateIcon.RECONNECTING -> isReconnecting && !isNetworkLost
            CallStateIcon.PEER_RECONNECTING -> isPeerReconnecting
            CallStateIcon.MUTED -> isMuted
            CallStateIcon.PEER_MUTED -> isPeerMuted
            CallStateIcon.SPEAKER -> isSpeaker
            CallStateIcon.SIGNALING_DEGRADED -> isSignalingDegraded
        }
    }
}
