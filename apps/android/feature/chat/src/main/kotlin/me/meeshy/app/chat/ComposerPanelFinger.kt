package me.meeshy.app.chat

import androidx.compose.animation.core.AnimationSpec
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitVerticalTouchSlopOrCancellation
import androidx.compose.foundation.layout.offset
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerInputChange
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.IntOffset
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.composer.ComposerPanelMorph
import me.meeshy.ui.haptics.rememberMeeshyHaptics

/** Ce que le doigt fait au panneau, par la poignée comme par une liste tirée tout en haut. */
internal class ComposerPanelGrip(
    val travelPx: () -> Int,
    val onGrab: () -> Unit,
    val onDrag: (deltaPx: Float) -> Unit,
    val onRelease: () -> Unit,
)

internal fun composerPanelGrip(
    size: ComposerPanelSizeState,
    onClose: () -> Unit,
    onOpenLibrary: () -> (() -> Unit)?,
    spring: AnimationSpec<Float>?,
    scope: CoroutineScope,
    onClosing: () -> Unit,
    density: Float,
): ComposerPanelGrip {
    val morph: (ComposerPanelMorph) -> Unit = { scope.launch { size.play(it, spring, onOpenLibrary()) } }
    return ComposerPanelGrip(
        travelPx = { size.travelPx(density) },
        onGrab = size::grab,
        onDrag = { delta -> size.drag(delta / density, morph) },
        onRelease = {
            if (size.release(onOpenLibrary(), morph)) {
                onClosing()
                onClose()
            }
        },
    )
}

/** Une liste du panneau défilée tout en haut et tirée encore vers le bas fait descendre le panneau (#26178). */
@Composable
internal fun Modifier.pullsComposerPanel(size: ComposerPanelSizeState, onClose: () -> Unit): Modifier {
    val haptics = rememberMeeshyHaptics()
    val close by rememberUpdatedState(onClose)
    val spring = composerPanelSpring()
    val scope = rememberCoroutineScope()
    return followsListPull(composerPanelGrip(size, { close() }, { size.library }, spring, scope, haptics::light, LocalDensity.current.density))
}

/** La poignée et ce qu'elle porte : le premier pas vertical prend le panneau, un toucher reste un toucher. */
internal fun Modifier.followsFinger(grip: ComposerPanelGrip): Modifier = heldUnderFinger(grip) { served, rootY ->
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false)
        val start = awaitVerticalTouchSlopOrCancellation(down.id) { change, _ -> change.consume() } ?: return@awaitEachGesture
        var last = rootY(start) ?: return@awaitEachGesture
        served().onGrab()
        try {
            while (true) {
                val change = awaitPointerEvent().changes.firstOrNull { it.id == start.id } ?: break
                if (change.isConsumed) break
                val now = rootY(change) ?: break
                if (now != last) served().onDrag(now - last)
                last = now
                change.consume()
                if (!change.pressed) break
            }
        } finally {
            served().onRelease()
        }
    }
}

/**
 * La liste défile d'abord ; quand elle n'a plus rien à rendre vers le haut, le doigt passe au panneau pour le reste du geste.
 * Il est lu AVANT la liste (passe initiale), qui ne défile donc plus.
 */
private fun Modifier.followsListPull(grip: ComposerPanelGrip): Modifier = composed {
    val pull = remember { ListPull() }
    nestedScroll(pull).heldUnderFinger(grip) { served, rootY ->
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            pull.exhausted = false
            var grabbed = false
            var last = rootY(down) ?: return@awaitEachGesture
            try {
                while (true) {
                    val change = awaitPointerEvent(PointerEventPass.Initial).changes.firstOrNull { it.id == down.id } ?: break
                    val now = rootY(change) ?: break
                    if (!grabbed && pull.exhausted && change.pressed) {
                        grabbed = true
                        served().onGrab()
                    }
                    if (grabbed) {
                        if (now != last) served().onDrag(now - last)
                        change.consume()
                    }
                    last = now
                    if (!change.pressed) break
                }
            } finally {
                if (grabbed) served().onRelease()
            }
        }
    }
}

/** Dit que la liste sous le doigt est tout en haut et qu'on la tire encore vers le bas. */
private class ListPull : NestedScrollConnection {
    var exhausted = false

    override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
        if (source == NestedScrollSource.UserInput && consumed.y == 0f && available.y > 0f) exhausted = true
        return Offset.Zero
    }
}

/**
 * Le doigt lu dans le repère de la RACINE : le panneau monte avec lui, un déplacement lu dans son propre repère en perdrait
 * la moitié et tremblerait. Et la zone qui écoute le doigt reste où il l'a prise ([ComposerPanelGrip.travelPx] la retient) :
 * si elle montait avec lui, le doigt n'y bougerait plus, Compose tairait l'évènement, et le panneau avancerait par à-coups.
 * Un doigt immobile n'écrit rien ; un geste repris par le système se relâche où il en est.
 */
private fun Modifier.heldUnderFinger(
    grip: ComposerPanelGrip,
    listen: suspend PointerInputScope.(served: () -> ComposerPanelGrip, rootY: (PointerInputChange) -> Float?) -> Unit,
): Modifier = composed {
    val anchor = remember { arrayOfNulls<LayoutCoordinates>(1) }
    val latest by rememberUpdatedState(grip)
    offset { IntOffset(0, -latest.travelPx()) }.onPlaced { anchor[0] = it }.pointerInput(Unit) {
        listen({ latest }) { change -> anchor[0]?.takeIf { it.isAttached }?.localToRoot(change.position)?.y }
    }.offset { IntOffset(0, latest.travelPx()) }
}
