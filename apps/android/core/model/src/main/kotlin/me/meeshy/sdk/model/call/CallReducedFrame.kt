package me.meeshy.sdk.model.call

/**
 * #24128 — ce que la vignette de l'appel réduit montre, et rien d'autre (miroir d'iOS `CallReducedFrame`) : l'image de
 * l'autre (sa vidéo tant que sa caméra tourne ou qu'il partage son écran, sinon son avatar), MA caméra en incrustation
 * quand elle tourne et seulement alors, l'icône du partage quand je partage mon écran (son toucher propose de l'arrêter),
 * et une seule icône d'état ANORMAL ([CallStateIcons.mostSerious]). Ni nom, ni durée.
 */
data class CallReducedFrame(
    val showsPeerVideo: Boolean,
    val showsSelfInset: Boolean,
    val showsShareBadge: Boolean,
    val abnormal: CallStateIcon?,
) {
    data class Input(
        val isVideoCall: Boolean,
        val isPeerCameraOff: Boolean,
        val isPeerScreenSharing: Boolean,
        /** Ma caméra est voulue allumée. */
        val isLocalVideoEnabled: Boolean,
        /** Sa piste existe : sans elle, l'incrustation serait un cadre noir. */
        val hasLocalVideoTrack: Boolean,
        /** L'appel retient ma vidéo (attente, image gelée pour sauver un lien faible) : rien à montrer. */
        val isLocalVideoSuspended: Boolean,
        val isSharingScreen: Boolean,
        val isReconnecting: Boolean,
        val isSignalingDegraded: Boolean,
        val isPeerMuted: Boolean,
        val isPeerReconnecting: Boolean = false,
        /** #25891 — le réseau de l'appareil est absent : la vignette le dit comme le plein écran. */
        val isNetworkLost: Boolean = false,
    )

    companion object {
        fun resolve(input: Input): CallReducedFrame = CallReducedFrame(
            showsPeerVideo = input.isVideoCall && (!input.isPeerCameraOff || input.isPeerScreenSharing),
            showsSelfInset = input.isVideoCall && input.isLocalVideoEnabled && input.hasLocalVideoTrack && !input.isLocalVideoSuspended,
            showsShareBadge = input.isSharingScreen,
            abnormal = CallStateIcons.mostSerious(input.isReconnecting, input.isSignalingDegraded, input.isPeerMuted, input.isPeerReconnecting, input.isNetworkLost),
        )
    }
}
