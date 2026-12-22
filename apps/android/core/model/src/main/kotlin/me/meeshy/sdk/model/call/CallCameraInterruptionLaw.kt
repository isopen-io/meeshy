package me.meeshy.sdk.model.call

/** Ce que l'appel fait quand le système retire, rend ou ne rend pas la caméra (miroir de iOS `applyCameraSuspension`). */
enum class CallCameraReaction {
    /** Rien : la caméra n'était pas mon fait, ou l'état est déjà celui-là. */
    Ignore,

    /** La capture s'arrête et le pair apprend `call:toggle-video(false)`. */
    Suspend,

    /** L'appel est tenu : le pair sait déjà qu'il n'y a pas d'image, on retient seulement l'interruption. */
    SuspendSilently,

    /** La capture a repris : le pair apprend `call:toggle-video(true)`. */
    Resume,

    /** La capture a repris pendant l'attente : aucune annonce « caméra active » ne part. */
    ResumeSilently,

    /** La reprise a échoué : l'appel continue en audio et le dit. */
    FallBackToAudio,
}

/**
 * La caméra d'un appel peut être retirée par le système (autre application, erreur du capteur, gel) sans que
 * l'utilisateur ait rien fait. Sans cette loi, le pair garde une image figée. Comme [CallCameraSuspensionLaw], elle ne
 * touche jamais au CHOIX de l'utilisateur : une caméra qu'il a coupée, ou un appel sans vidéo, ne disent rien.
 */
object CallCameraInterruptionLaw {
    fun onLost(isVideoCall: Boolean, userCameraOn: Boolean, onHold: Boolean, interrupted: Boolean): CallCameraReaction = when {
        !isVideoCall || !userCameraOn || interrupted -> CallCameraReaction.Ignore
        onHold -> CallCameraReaction.SuspendSilently
        else -> CallCameraReaction.Suspend
    }

    fun onRecovery(onHold: Boolean, interrupted: Boolean, restarted: Boolean): CallCameraReaction = when {
        !interrupted -> CallCameraReaction.Ignore
        !restarted -> CallCameraReaction.FallBackToAudio
        onHold -> CallCameraReaction.ResumeSilently
        else -> CallCameraReaction.Resume
    }
}
