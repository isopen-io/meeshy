package me.meeshy.sdk.model.call

/** Ce que montre la fenêtre flottante système : le flux de l'autre, sinon la carte de la personne. */
enum class CallPictureInPictureContent { RemoteVideo, Card }

/**
 * Quand l'appel peut se réduire en Picture-in-Picture (miroir de `CallPiPPolicy`, iOS, #24156) : tout appel
 * établi, en AUDIO comme en vidéo, quel que soit l'écran qu'on quitte, sur un appareil qui sait faire du PiP.
 * Un appel audio y montre la carte de la personne (avatar, nom, durée).
 */
object CallPictureInPicturePolicy {
    /** Rapport de la fenêtre flottante : portrait (9:16). */
    const val ASPECT_WIDTH: Int = 9
    const val ASPECT_HEIGHT: Int = 16

    fun mayEnter(isEstablished: Boolean, deviceSupportsPip: Boolean): Boolean =
        deviceSupportsPip && isEstablished

    fun content(hasRemoteVideoTrack: Boolean, isRemoteVideoEnabled: Boolean): CallPictureInPictureContent =
        if (hasRemoteVideoTrack && isRemoteVideoEnabled) {
            CallPictureInPictureContent.RemoteVideo
        } else {
            CallPictureInPictureContent.Card
        }

    /** Le bouton PiP de l'en-tête d'appel reste celui d'un appel vidéo. */
    fun offersAction(isVideoCall: Boolean, isEstablished: Boolean, deviceSupportsPip: Boolean): Boolean =
        isVideoCall && mayEnter(isEstablished, deviceSupportsPip)
}
