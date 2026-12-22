package me.meeshy.app.calls

import me.meeshy.sdk.model.call.CallCameraInterruptionLaw
import me.meeshy.sdk.model.call.CallCameraReaction
import me.meeshy.sdk.model.call.CallCameraSuspension
import me.meeshy.sdk.model.call.CallCameraSuspensionLaw

/**
 * La caméra d'un appel suit l'application (iOS `applyCameraSuspension`) : en arrière-plan la capture s'arrête et
 * le pair apprend `call:toggle-video(false)` ; au retour elle reprend et le pair en est averti. Dans la fenêtre
 * flottante l'appel reste visible, la caméra continue. La décision est [CallCameraSuspensionLaw] ; ce contrôleur
 * ne garde que le fait « c'est moi qui l'ai suspendue », pour ne rien rallumer que l'utilisateur ait éteint.
 */
internal class CallLifecycleController(
    private val inPictureInPicture: () -> Boolean,
    private val setCapture: (enabled: Boolean) -> Unit,
    private val announceVideo: (enabled: Boolean) -> Unit,
    private val fallBackToAudio: () -> Unit = {},
) {
    private var suspended = false
    private var interrupted = false
    private var foreground = true

    /** La capture est coupée par l'appel lui-même : l'application est en arrière-plan, ou le système a retiré la caméra. */
    val isSuspended: Boolean get() = suspended || interrupted

    /** Le système a retiré la caméra et la reprise n'a pas encore eu lieu. */
    val isInterrupted: Boolean get() = interrupted

    /** L'application n'est visible ni à l'écran ni en fenêtre flottante. */
    val isHidden: Boolean get() = !foreground && !inPictureInPicture()

    /**
     * La mise en attente reprend alors que l'application est cachée : la caméra est déjà coupée et le pair le sait,
     * le cycle de vie la rallumera au retour.
     */
    fun adoptSuspension() {
        suspended = true
    }

    /** L'attente vient de finir : rejoue le dernier état de l'application que la loi avait tu pendant l'attente. */
    fun reevaluate(isVideoCall: Boolean, userCameraOn: Boolean) = onAppState(foreground, isVideoCall, userCameraOn)

    fun onAppState(foreground: Boolean, isVideoCall: Boolean, userCameraOn: Boolean, onHold: Boolean = false) {
        this.foreground = foreground
        if (interrupted) return
        val decision = CallCameraSuspensionLaw.decide(
            foreground = foreground,
            inPictureInPicture = inPictureInPicture(),
            isVideoCall = isVideoCall,
            userCameraOn = userCameraOn,
            onHold = onHold,
            suspended = suspended,
        )
        when (decision) {
            CallCameraSuspension.None -> Unit
            CallCameraSuspension.Suspend -> change(suspend = true)
            CallCameraSuspension.Resume -> change(suspend = false)
        }
    }

    /** Un choix de l'utilisateur (couper, rallumer la caméra) reprend la main : plus rien n'est « suspendu par l'app ». */
    fun reset() {
        suspended = false
        interrupted = false
    }

    /**
     * Le système a retiré la caméra (déconnexion, erreur, gel) : la capture s'arrête et le pair apprend `call:toggle-video(false)`
     * (iOS `applyCameraSuspension`). Le choix de l'utilisateur n'est jamais touché ; [CallCameraInterruptionLaw] décide.
     * L'interruption devient seule maîtresse de la capture coupée : une suspension d'arrière-plan déjà posée lui cède,
     * et le pair, qui le sait déjà, n'entend rien de plus.
     */
    fun onCameraLost(isVideoCall: Boolean, userCameraOn: Boolean, onHold: Boolean): Boolean {
        val reaction = CallCameraInterruptionLaw.onLost(isVideoCall, userCameraOn, onHold, suspended, interrupted)
        if (reaction == CallCameraReaction.Ignore) return false
        interrupted = true
        suspended = false
        setCapture(false)
        if (reaction == CallCameraReaction.Suspend) announceVideo(false)
        return true
    }

    /**
     * Le résultat d'une reprise : l'image revient et le pair le sait, ou l'appel continue en audio. Rend `false` quand
     * l'appel est passé en attente ou s'est caché entre-temps : la capture se recoupe et la reprise attendra la fin de
     * l'attente ou le retour de l'appel.
     */
    fun onCameraRecovery(restarted: Boolean, onHold: Boolean): Boolean {
        val reaction = CallCameraInterruptionLaw.onRecovery(
            onHold = onHold,
            hidden = isHidden,
            interrupted = interrupted,
            restarted = restarted,
        )
        when (reaction) {
            CallCameraReaction.Defer -> {
                setCapture(false)
                return false
            }
            CallCameraReaction.FallBackToAudio -> {
                interrupted = false
                fallBackToAudio()
            }
            CallCameraReaction.Resume -> {
                interrupted = false
                announceVideo(true)
            }
            else -> Unit
        }
        return true
    }

    private fun change(suspend: Boolean) {
        suspended = suspend
        setCapture(!suspend)
        announceVideo(!suspend)
    }
}
