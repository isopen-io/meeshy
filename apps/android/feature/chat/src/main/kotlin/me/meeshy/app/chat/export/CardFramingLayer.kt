package me.meeshy.app.chat.export

import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerInputChange
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlin.math.roundToInt
import me.meeshy.sdk.model.imagine.CardFraming

/** Ce que l'aperçu fait d'un geste en mode cadrage. Les déplacements sont en pixels de la carte, le long du visuel. */
@Stable
internal class StageFraming(
    val frames: List<CardPictureFrame>,
    val framable: List<String>,
    val selected: String?,
    val framingOf: (String) -> CardFraming,
    val onSelect: (String) -> Unit,
    /** Vrai quand le visuel touche son bord. */
    val onMove: (id: String, dx: Double, dy: Double, factor: Double) -> Boolean,
    val onAction: (String, CardFramingAction) -> Unit,
    val onEdge: () -> Unit,
) {
    val shown: List<CardPictureFrame> get() = frames.filter { it.mediaId in framable }
}

/**
 * Glisser, pincer, double toucher — sur la carte ENTIÈRE, pas sur chaque visuel : les autres parties gardent leur toucher.
 * Le geste n'est pris qu'au-delà du seuil de déplacement, et la feuille ne le reçoit plus ensuite. [scale] : pixels d'écran
 * par pixel de carte.
 */
@Composable
internal fun Modifier.framingGestures(framing: StageFraming?, scale: Float): Modifier {
    val latest = rememberUpdatedState(framing)
    if (framing == null) return this
    return pointerInput(scale) {
        var lastTapAt = Long.MIN_VALUE
        var lastTapOn: String? = null
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false)
            val desk = latest.value ?: return@awaitEachGesture
            val frame = desk.shown.under(down.position.x / scale.toDouble(), down.position.y / scale.toDouble(), desk.framable) ?: return@awaitEachGesture
            var travelled = Offset.Zero
            var pinched = 1f
            var taken = false
            var atEdge = false
            var last: PointerInputChange = down
            do {
                val event = awaitPointerEvent()
                last = event.changes.first()
                val pan = event.calculatePan()
                val zoom = event.calculateZoom()
                travelled += pan
                pinched *= zoom
                if (!taken && (travelled.getDistance() > viewConfiguration.touchSlop || abs(pinched - 1f) > PINCH_SLOP)) {
                    taken = true
                    desk.onSelect(frame.mediaId)
                }
                if (taken) {
                    val (dx, dy) = frame.unrotated(pan.x / scale.toDouble(), pan.y / scale.toDouble())
                    val hit = desk.onMove(frame.mediaId, dx, dy, zoom.toDouble())
                    if (hit && !atEdge) desk.onEdge()
                    atEdge = hit
                    event.changes.forEach { if (it.positionChanged()) it.consume() }
                }
            } while (event.changes.any { it.pressed })
            if (taken || last.uptimeMillis - down.uptimeMillis > viewConfiguration.longPressTimeoutMillis) {
                lastTapOn = null
            } else if (lastTapOn == frame.mediaId && down.uptimeMillis - lastTapAt <= viewConfiguration.doubleTapTimeoutMillis) {
                lastTapOn = null
                desk.onAction(frame.mediaId, CardFramingAction.RECENTER)
            } else {
                lastTapOn = frame.mediaId
                lastTapAt = last.uptimeMillis
            }
        }
    }
}

/** Le cadre pointillé d'un visuel cadrable : un seul élément pour TalkBack, son zoom pour état, ses gestes en actions nommées. */
@Composable
internal fun FramedZone(frame: CardPictureFrame, index: Int, scale: Float, framing: StageFraming) {
    val density = LocalDensity.current
    val name = framedName(frame.mediaId, index, framing.framable.size)
    val zoom = zoomText(framing.framingOf(frame.mediaId))
    val aimed = frame.mediaId == framing.selected
    val actions = CardFramingAction.entries.map { action ->
        CustomAccessibilityAction(CardLabels.framingAction(action)) { framing.onAction(frame.mediaId, action); true }
    }
    Box(
        Modifier
            .offset { IntOffset((frame.box.x * scale).roundToInt(), (frame.box.y * scale).roundToInt()) }
            .size(
                with(density) { (frame.box.width * scale).toFloat().toDp() },
                with(density) { (frame.box.height * scale).toFloat().toDp() },
            )
            .graphicsLayer {
                rotationZ = Math.toDegrees(frame.rotation).toFloat()
                transformOrigin = TransformOrigin(
                    ((frame.pivotX - frame.box.x) / frame.box.width).toFloat(), ((frame.pivotY - frame.box.y) / frame.box.height).toFloat(),
                )
            }
            .drawBehind {
                drawRoundRect(
                    Color.White.copy(alpha = if (aimed) 0.95f else 0.5f), cornerRadius = CornerRadius((frame.radius * scale).toFloat()),
                    style = Stroke((if (aimed) 2.dp else 1.dp).toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(18f, 12f))),
                )
            }
            .semantics {
                contentDescription = name
                stateDescription = zoom
                selected = aimed
                customActions = actions
            }
            .clickable(interactionSource = null, indication = null) { framing.onSelect(frame.mediaId) },
    )
}

private const val PINCH_SLOP = 0.04f
