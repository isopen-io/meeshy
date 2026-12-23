package me.meeshy.sdk.model.call

/**
 * #24128 — ce que la vignette de l'appel réduit montre, et rien d'autre (miroir d'iOS `CallReducedFrame`) : l'image de
 * l'autre (sa vidéo tant que sa caméra tourne ou qu'il partage son écran, sinon son avatar), MA caméra en incrustation
 * quand elle tourne et seulement alors, l'icône du partage quand je partage mon écran (son toucher propose de l'arrêter),
 * et le micro coupé de l'autre. Ni nom, ni durée, ni état du lien : #24308 (iOS), #24335, #25891 — la reprise, le réseau
 * perdu et le serveur perdu se lisent en plein écran et sur la bannière du haut, donc l'appel réduit ne les contredit jamais.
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
        val isPeerMuted: Boolean,
    )

    companion object {
        /** L'image de l'autre est sa vidéo tant que sa caméra tourne ou qu'il partage son écran : vignette, bandeau, PiP. */
        fun showsPeerVideo(isVideoCall: Boolean, isPeerCameraOff: Boolean, isPeerScreenSharing: Boolean): Boolean =
            isVideoCall && (!isPeerCameraOff || isPeerScreenSharing)

        fun resolve(input: Input): CallReducedFrame = CallReducedFrame(
            showsPeerVideo = showsPeerVideo(input.isVideoCall, input.isPeerCameraOff, input.isPeerScreenSharing),
            showsSelfInset = input.isVideoCall && input.isLocalVideoEnabled && input.hasLocalVideoTrack && !input.isLocalVideoSuspended,
            showsShareBadge = input.isSharingScreen,
            abnormal = CallStateIcon.PEER_MUTED.takeIf { input.isPeerMuted },
        )
    }
}
