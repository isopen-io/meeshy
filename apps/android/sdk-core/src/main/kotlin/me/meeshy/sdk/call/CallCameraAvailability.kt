package me.meeshy.sdk.call

import android.content.Context
import android.hardware.camera2.CameraManager
import android.os.Handler
import android.os.Looper
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flowOf

/**
 * La caméra [cameraId] est-elle libre (aucune application ne la tient) ? C'est le « fin d'interruption » d'Android
 * (iOS `AVCaptureSession.interruptionEndedNotification`) : le système publie l'état courant dès l'inscription, puis
 * chaque changement. Sans caméra connue, ou sans service caméra, la réponse est « libre » : la reprise tentera et la
 * première image tranchera.
 */
internal fun callCameraAvailability(context: Context, cameraId: String?): Flow<Boolean> {
    val manager = context.getSystemService(CameraManager::class.java)
    if (cameraId == null || manager == null) return flowOf(true)
    return callbackFlow {
        val callback = object : CameraManager.AvailabilityCallback() {
            override fun onCameraAvailable(id: String) {
                if (id == cameraId) trySend(true)
            }

            override fun onCameraUnavailable(id: String) {
                if (id == cameraId) trySend(false)
            }
        }
        manager.registerAvailabilityCallback(callback, Handler(Looper.getMainLooper()))
        awaitClose { manager.unregisterAvailabilityCallback(callback) }
    }.distinctUntilChanged()
}
