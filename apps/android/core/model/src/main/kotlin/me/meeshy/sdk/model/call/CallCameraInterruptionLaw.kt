package me.meeshy.sdk.model.call

/** Ce que l'appel fait quand le système retire, rend ou ne rend pas la caméra (miroir de iOS `applyCameraSuspension`). */
enum class CallCameraReaction {
    /** Rien : la caméra n'était pas mon fait, ou l'état est déjà celui-là. */
    Ignore,

    /** La capture s'arrête et le pair apprend `call:toggle-video(false)`. */
    Suspend,

    /** La capture est déjà coupée (attente, arrière-plan) et le pair le sait : on retient seulement l'interruption. */
    SuspendSilently,

    /** La capture a repris : le pair apprend `call:toggle-video(true)`. */
    Resume,

    /**
     * L'appel est passé en attente, ou s'est caché, pendant la reprise : la capture se recoupe, rien n'est dit, on reprendra
     * après l'attente ou au retour de l'appel.
     */
    Defer,

    /** La reprise a échoué : l'appel continue en audio et le dit. */
    FallBackToAudio,
}

/**
 * La caméra d'un appel peut être retirée par le système (autre application, erreur du capteur, gel) sans que
 * l'utilisateur ait rien fait. Sans cette loi, le pair garde une image figée. Comme [CallCameraSuspensionLaw], elle ne
 * touche jamais au CHOIX de l'utilisateur : une caméra qu'il a coupée, ou un appel sans vidéo, ne disent rien.
 */
object CallCameraInterruptionLaw {
    fun onLost(
        isVideoCall: Boolean,
        userCameraOn: Boolean,
        onHold: Boolean,
        suspended: Boolean,
        interrupted: Boolean,
    ): CallCameraReaction = when {
        !isVideoCall || !userCameraOn || interrupted -> CallCameraReaction.Ignore
        onHold || suspended -> CallCameraReaction.SuspendSilently
        else -> CallCameraReaction.Suspend
    }

    /**
     * La caméra se rouvre quand le système l'a rendue (aucune autre application ne la tient), que l'appel se voit (écran
     * ou fenêtre flottante : une application cachée n'a pas le droit de l'ouvrir) et qu'il n'est pas en attente.
     */
    fun mayRetry(cameraAvailable: Boolean, visible: Boolean, onHold: Boolean): Boolean = cameraAvailable && visible && !onHold

    /**
     * Le verdict d'une reprise. Un appel en attente ou caché ([hidden] : ni à l'écran ni en fenêtre flottante) ne rallume
     * jamais la caméra : une capture rouverte juste avant ne filme pas l'utilisateur à son insu, et un échec n'y vaut pas
     * repli en audio (une application cachée n'a pas le droit d'ouvrir la caméra).
     */
    fun onRecovery(onHold: Boolean, hidden: Boolean, interrupted: Boolean, restarted: Boolean): CallCameraReaction = when {
        !interrupted -> CallCameraReaction.Ignore
        onHold || hidden -> CallCameraReaction.Defer
        !restarted -> CallCameraReaction.FallBackToAudio
        else -> CallCameraReaction.Resume
    }
}
