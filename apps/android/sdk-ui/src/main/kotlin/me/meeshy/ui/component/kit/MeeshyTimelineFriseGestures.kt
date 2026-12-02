package me.meeshy.ui.component.kit

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.changedToUpIgnoreConsumed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import kotlin.math.abs
import kotlin.math.hypot

/**
 * Ce que le doigt a visé sur une rangée : une partie de la barre (qui se glisse), ou le fond de la piste (qui défile quand
 * la frise est zoomée). Une piste qui ne se règle pas ne prend que le toucher.
 */
internal sealed interface FriseTouchTarget {
    data class Part(val part: MeeshyTimelineFrisePart, val isDraggable: Boolean, val tapTime: (Float) -> Double) : FriseTouchTarget

    data class Bed(val tapTime: (Float) -> Double) : FriseTouchTarget

    /** Le couloir d'icône hors de toute poignée : rien n'y est pris, comme sur iOS où l'icône ne se touche pas. */
    data object Outside : FriseTouchTarget
}

/** Les rappels d'un doigt sur une rangée, tenus par la frise : la rangée ne fait que lire le doigt. */
internal interface FriseRowTouch {
    val isPinching: Boolean

    /** Le fond ne défile que zoomé. */
    val canPan: Boolean

    fun tap(time: Double)

    fun dragChanged(part: MeeshyTimelineFrisePart, translationX: Float, translationY: Float): Boolean

    fun dragEnded()

    fun dragCancelled()

    fun pan(translationX: Float)

    fun panEnded()
}

/**
 * **Le doigt d'une rangée, en une seule boucle** : la cible est élue à la pose (poignée, barre ou fond), puis le geste décide.
 * Il est posé sur TOUTE la rangée, couloir d'icône compris, et [originPx] est le début du lit : la poignée de début d'une barre
 * posée au début de la scène se saisit hors de la barre, dans le couloir, comme sur iOS où sa cible déborde le lit.
 * Un glissé d'abord vertical est rendu à l'hôte (rien n'est pris, la plaque défile) ; un pincement l'emporte toujours, et le
 * doigt qui reste après lui n'est jamais un glissé ; la fin sans lâcher (annulation du système) n'écrit rien.
 */
internal fun Modifier.friseRowTouch(
    target: (Float) -> FriseTouchTarget,
    touch: FriseRowTouch,
    originPx: Float,
    dragThresholdPx: Float,
    panThresholdPx: Float,
): Modifier = pointerInput(originPx) {
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = true)
        val aimed = target(down.position.x - originPx)
        if (aimed == FriseTouchTarget.Outside) return@awaitEachGesture
        val draggable = aimed is FriseTouchTarget.Part && aimed.isDraggable
        val threshold = if (draggable) dragThresholdPx else panThresholdPx
        var total = Offset.Zero
        var mode = TouchMode.Undecided
        try {
            while (true) {
                val event = awaitPointerEvent()
                val change = event.changes.firstOrNull { it.id == down.id } ?: break
                if (touch.isPinching || event.changes.count { it.pressed } > 1 || change.isConsumed) break
                if (change.changedToUpIgnoreConsumed()) {
                    if (mode == TouchMode.Undecided) tapTime(aimed, change.position.x - originPx)?.let(touch::tap)
                    if (mode == TouchMode.Dragging) {
                        touch.dragEnded()
                        mode = TouchMode.Ignored
                    }
                    break
                }
                total += change.positionChange()
                if (mode == TouchMode.Undecided && (abs(total.x) >= threshold || abs(total.y) >= threshold)) {
                    mode = decide(aimed, draggable, total, touch.canPan)
                }
                when (mode) {
                    TouchMode.Dragging -> {
                        val part = (aimed as FriseTouchTarget.Part).part
                        if (touch.dragChanged(part, total.x, total.y)) change.consume()
                    }
                    TouchMode.Panning -> {
                        touch.pan(total.x)
                        change.consume()
                    }
                    else -> Unit
                }
            }
        } finally {
            if (mode == TouchMode.Dragging) touch.dragCancelled()
            if (mode == TouchMode.Panning) touch.panEnded()
        }
    }
}

private enum class TouchMode { Undecided, Dragging, Panning, Ignored }

private fun tapTime(aimed: FriseTouchTarget, x: Float): Double? = when (aimed) {
    is FriseTouchTarget.Part -> aimed.tapTime(x)
    is FriseTouchTarget.Bed -> aimed.tapTime(x)
    FriseTouchTarget.Outside -> null
}

private fun decide(aimed: FriseTouchTarget, draggable: Boolean, total: Offset, canPan: Boolean): TouchMode = when {
    draggable && abs(total.x) >= abs(total.y) -> TouchMode.Dragging
    draggable -> TouchMode.Ignored
    aimed is FriseTouchTarget.Bed && canPan && abs(total.x) >= abs(total.y) -> TouchMode.Panning
    else -> TouchMode.Ignored
}

/**
 * **Pincer zoome le temps** : deux doigts sont lus AVANT les rangées (passe `Initial`), si bien qu'un pincement ne devient
 * jamais un glissé de barre ; un seul doigt n'est jamais pris. [onBegin] arrive à la pose du second doigt, [onScale] rend
 * l'échelle depuis le début du geste et le déplacement du centre (deux doigts font aussi défiler), [onEnd] au lâcher du dernier.
 */
internal fun Modifier.friseZoomTouch(
    enabled: Boolean,
    onBegin: () -> Unit,
    onScale: (scale: Double, centreShift: Float) -> Unit,
    onEnd: () -> Unit,
): Modifier = if (!enabled) this else pointerInput(Unit) {
    awaitEachGesture {
        awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        var pinching = false
        var startDistance = 0f
        var startCentre = 0f
        do {
            val event = awaitPointerEvent(PointerEventPass.Initial)
            val pressed = event.changes.filter { it.pressed }
            if (pressed.size >= 2) {
                val first = pressed[0].position
                val second = pressed[1].position
                val distance = hypot(first.x - second.x, first.y - second.y)
                val centre = (first.x + second.x) / 2
                if (!pinching) {
                    pinching = true
                    startDistance = distance
                    startCentre = centre
                    onBegin()
                }
                if (startDistance > 0f) onScale((distance / startDistance).toDouble(), centre - startCentre)
                event.changes.forEach { it.consume() }
            } else if (pinching) {
                event.changes.forEach { it.consume() }
            }
        } while (event.changes.any { it.pressed })
        if (pinching) onEnd()
    }
}

/** Le clavier d'une partie de la frise : ← → (Maj : 0,1 s), Début et Fin, Entrée ou Espace, `+` `−` `0`. → va toujours plus tard. */
internal fun friseCommand(event: KeyEvent): MeeshyTimelineFriseCommand? {
    if (event.type != KeyEventType.KeyDown) return null
    return when (event.key) {
        Key.DirectionLeft -> if (event.isShiftPressed) MeeshyTimelineFriseCommand.FineLeft else MeeshyTimelineFriseCommand.ArrowLeft
        Key.DirectionRight -> if (event.isShiftPressed) MeeshyTimelineFriseCommand.FineRight else MeeshyTimelineFriseCommand.ArrowRight
        Key.MoveHome -> MeeshyTimelineFriseCommand.Home
        Key.MoveEnd -> MeeshyTimelineFriseCommand.End
        Key.Enter, Key.NumPadEnter, Key.Spacebar -> MeeshyTimelineFriseCommand.Choose
        Key.Plus, Key.Equals, Key.NumPadAdd -> MeeshyTimelineFriseCommand.ZoomIn
        Key.Minus, Key.NumPadSubtract -> MeeshyTimelineFriseCommand.ZoomOut
        Key.Zero, Key.NumPad0 -> MeeshyTimelineFriseCommand.ZoomReset
        else -> null
    }
}
