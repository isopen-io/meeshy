package me.meeshy.sdk.call

import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import org.webrtc.CameraVideoCapturer

/** Ce que le capteur d'appel dit de sa vie : une perte (système, erreur, gel) ou la première image après une (re)prise. */
enum class CallCameraEvent {
    Disconnected,
    Error,
    Freezed,
    FirstFrame,
    ;

    /** Une image figée ou un capteur retiré : le pair ne reçoit plus rien de neuf. */
    val isLoss: Boolean get() = this != FirstFrame
}

/**
 * L'écouteur du capteur d'un appel (iOS `CaptureInterruptionObserver`) : il republie les événements de
 * [CameraVideoCapturer.CameraEventsHandler], appelés sur un fil de WebRTC, sous forme d'un flux typé. Il ne décide rien :
 * la loi est [me.meeshy.sdk.model.call.CallCameraInterruptionLaw], le moment est celui de l'appel.
 */
internal class CallCameraEvents(
    private val faults: CallMediaFaultReporting = CallMediaFaultReporting.None,
) : CameraVideoCapturer.CameraEventsHandler {
    private val mutableEvents = MutableSharedFlow<CallCameraEvent>(extraBufferCapacity = 16)
    val events: SharedFlow<CallCameraEvent> = mutableEvents.asSharedFlow()

    override fun onCameraError(errorDescription: String?) {
        faults.report(CAMERA_STAGE, errorDescription ?: "error")
        mutableEvents.tryEmit(CallCameraEvent.Error)
    }

    override fun onCameraDisconnected() {
        faults.report(CAMERA_STAGE, "disconnected")
        mutableEvents.tryEmit(CallCameraEvent.Disconnected)
    }

    override fun onCameraFreezed(errorDescription: String?) {
        faults.report(CAMERA_STAGE, errorDescription ?: "freezed")
        mutableEvents.tryEmit(CallCameraEvent.Freezed)
    }

    override fun onCameraOpening(cameraName: String?) = Unit

    override fun onFirstFrameAvailable() {
        mutableEvents.tryEmit(CallCameraEvent.FirstFrame)
    }

    override fun onCameraClosed() = Unit

    private companion object {
        const val CAMERA_STAGE = "camera"
    }
}
