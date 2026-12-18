package me.meeshy.app.calls

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.input.pointer.util.VelocityTracker
import me.meeshy.sdk.model.call.CallVignetteSize

/**
 * #24472 — le geste de la vignette : un doigt la porte, deux doigts la pincent (iOS `DragGesture` + `MagnificationGesture`).
 * Rien n'est consommé avant la tolérance de toucher, si bien qu'un simple toucher rouvre encore l'appel.
 * [onPinch] reçoit l'échelle CUMULÉE depuis le début du geste ; [onEnd] la vitesse du doigt (px/s) et celle du pincement
 * en tailles par seconde, et dit si le geste a pincé.
 */
internal suspend fun PointerInputScope.detectVignetteGestures(
    onStart: () -> Unit,
    onPan: (Offset) -> Unit,
    onPinch: (cumulativeScale: Float) -> Unit,
    onEnd: (panVelocity: Offset, pinchVelocity: Float, pinched: Boolean) -> Unit,
) {
    val slop = viewConfiguration.touchSlop
    awaitEachGesture {
        awaitFirstDown(requireUnconsumed = false)
        val tracker = VelocityTracker()
        var raw = Offset.Zero
        var travelled = Offset.Zero
        var scale = 1f
        var engaged = false
        var pinched = false
        var pinchVelocity = 0f
        var lastTime = 0L
        while (true) {
            val event = awaitPointerEvent()
            val pressed = event.changes.count { it.pressed }
            val pan = event.calculatePan()
            val zoom = event.calculateZoom()
            val now = event.changes.first().uptimeMillis
            if (!engaged) {
                raw += pan
                if (pressed >= 2 || raw.getDistance() > slop) {
                    engaged = true
                    onStart()
                    onPan(raw)
                    travelled = raw
                    lastTime = now
                }
            } else {
                travelled += pan
                onPan(pan)
            }
            if (engaged) {
                tracker.addPosition(now, travelled)
                if (pressed >= 2) pinched = true
                if (zoom != 1f) {
                    val before = scale
                    scale *= zoom
                    val seconds = (now - lastTime) / MILLIS_PER_SECOND
                    if (seconds > 0f) pinchVelocity = (scale - before) * CallVignetteSize.MAGNIFICATION_SENSITIVITY / seconds
                    onPinch(scale)
                }
                lastTime = now
                event.changes.forEach { if (it.positionChanged()) it.consume() }
            }
            if (event.changes.none { it.pressed }) break
        }
        if (engaged) {
            val velocity = tracker.calculateVelocity()
            onEnd(Offset(velocity.x, velocity.y), pinchVelocity, pinched)
        }
    }
}

private const val MILLIS_PER_SECOND = 1000f
