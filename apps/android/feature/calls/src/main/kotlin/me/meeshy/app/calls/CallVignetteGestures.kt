package me.meeshy.app.calls

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.PointerEvent
import androidx.compose.ui.input.pointer.PointerId
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.input.pointer.util.VelocityTracker
import me.meeshy.sdk.model.call.CallVignetteSize

/**
 * #24472 — le geste de la vignette : un doigt la porte, deux doigts la pincent (iOS `DragGesture` + `MagnificationGesture`).
 * Rien n'est consommé avant la tolérance de toucher, si bien qu'un simple toucher rouvre encore l'appel.
 * [onPinch] reçoit l'échelle CUMULÉE depuis le début du geste ; [onEnd] la vitesse du doigt (px/s) et celle du pincement
 * en tailles par seconde, et dit si le geste a pincé.
 *
 * Les pas se comptent à l'ÉCRAN ([onScreen]), pas dans la vignette : elle suit le doigt, et Compose ne livre pas un
 * mouvement qui n'a pas bougé par rapport à elle. À vitesse constante, un pas sur deux se perdait et elle restait en arrière.
 */
internal suspend fun PointerInputScope.detectVignetteGestures(
    onScreen: (Offset) -> Offset,
    onStart: () -> Unit,
    onPan: (Offset) -> Unit,
    onPinch: (cumulativeScale: Float) -> Unit,
    onEnd: (panVelocity: Offset, pinchVelocity: Float, pinched: Boolean) -> Unit,
) {
    val slop = viewConfiguration.touchSlop
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false)
        val fingers = ScreenFingers(onScreen).apply { hold(down.id, down.position) }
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
            val pan = fingers.pan(event)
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

/** Où chaque doigt était à l'écran au dernier évènement reçu : un évènement manqué se rattrape au suivant. */
private class ScreenFingers(private val onScreen: (Offset) -> Offset) {
    private var last: Map<PointerId, Offset> = emptyMap()

    fun hold(id: PointerId, position: Offset) {
        last = last + (id to onScreen(position))
    }

    fun pan(event: PointerEvent): Offset {
        val now = event.changes.associate { it.id to onScreen(it.position) }
        val steps = now.mapNotNull { (id, position) -> last[id]?.let { position - it } }
        last = now.filterKeys { id -> event.changes.any { it.id == id && it.pressed } }
        return if (steps.isEmpty()) Offset.Zero else steps.reduce(Offset::plus) / steps.size.toFloat()
    }
}

private const val MILLIS_PER_SECOND = 1000f
