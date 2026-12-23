package me.meeshy.app.chat

import androidx.compose.animation.core.FloatExponentialDecaySpec
import androidx.compose.foundation.interaction.DragInteraction
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.unit.Velocity
import kotlin.math.abs
import me.meeshy.sdk.model.reading.focal.FocalChromeReturn
import me.meeshy.sdk.model.reading.focal.KeyboardFirstScroll

/**
 * Le chrome du fil (en-tête, barre de saisie) se replie pendant le geste et revient doigt levé quand la décélération
 * restante est <= [FocalChromeReturn.RETURN_DISTANCE]. Un geste COMMENCÉ clavier ouvert ne replie rien. Le clavier, lui,
 * ne se juge qu'une fois, au lâcher : seul un lancé fort vers les anciens le ferme (iOS `KeyboardFirstScrollGate`).
 * Le panneau d'ajout occupe la place du clavier : il suit la même règle.
 */
@Stable
internal class ThreadChromeScroll(private val panelOpen: () -> Boolean = { false }, private val closePanel: () -> Unit = {}) {
    /** Posé par l'hôte : ferme le clavier sur l'animation système. */
    var dismissKeyboard: () -> Unit = {}
    var keyboardOpen: Boolean by mutableStateOf(false)
    var isTracking: Boolean by mutableStateOf(false)
        private set
    var isDecelerating: Boolean by mutableStateOf(false)
        private set
    private var flingRemaining: Float? by mutableStateOf(null)
    private var openAtGestureStart: Boolean by mutableStateOf(false)
    private var flingTarget: Float = 0f
    private var flingTravelled: Float = 0f

    private val bottomOpen: Boolean get() = keyboardOpen || panelOpen()

    val chromeMayCollapse: Boolean
        get() = KeyboardFirstScroll.chromeMayCollapse(openAtGestureStart, bottomOpen)

    val chromeHidden: Boolean by derivedStateOf {
        FocalChromeReturn.isHidden(isTracking, isDecelerating, flingRemaining) && chromeMayCollapse
    }

    fun gestureBegan() {
        openAtGestureStart = bottomOpen
        isTracking = true
        isDecelerating = false
        flingRemaining = null
    }

    fun gestureEnded() {
        isTracking = false
    }

    /** Le doigt se lève : [velocityTowardOlder] en dp par seconde, positive vers les messages anciens. */
    fun released(velocityTowardOlder: Float) {
        gestureEnded()
        if (!KeyboardFirstScroll.dismissesKeyboard(bottomOpen, velocityTowardOlder)) return
        if (panelOpen()) closePanel()
        if (!keyboardOpen) return
        keyboardOpen = false
        dismissKeyboard()
    }

    fun flingStarted(velocityY: Float) {
        flingTarget = abs(FloatExponentialDecaySpec().getTargetValue(0f, velocityY))
        flingTravelled = 0f
        isDecelerating = abs(velocityY) > 0f
        flingRemaining = flingTarget.takeIf { isDecelerating }
    }

    fun flingConsumed(deltaY: Float) {
        if (!isDecelerating) return
        flingTravelled += abs(deltaY)
        flingRemaining = (flingTarget - flingTravelled).coerceAtLeast(0f)
    }

    fun flingEnded() {
        isDecelerating = false
        flingRemaining = null
    }
}

/**
 * Branche [scroll] sur la liste : doigt posé/levé (interactions de glissé), clavier levé (insets IME). Rend le
 * connecteur qui lit la vitesse du lâcher et l'élan. Doigt vers le bas = vitesse positive = vers les anciens.
 */
@Composable
internal fun rememberKeyboardFirstScrollConnection(listState: LazyListState, scroll: ThreadChromeScroll): NestedScrollConnection {
    val focusManager = LocalFocusManager.current
    val keyboardController = LocalSoftwareKeyboardController.current
    scroll.dismissKeyboard = { focusManager.clearFocus(force = true); keyboardController?.hide() }
    val density = LocalDensity.current
    val imeOpen = WindowInsets.ime.getBottom(density) > 0
    LaunchedEffect(imeOpen) { scroll.keyboardOpen = imeOpen }
    LaunchedEffect(listState, scroll) {
        listState.interactionSource.interactions.collect { interaction ->
            when (interaction) {
                is DragInteraction.Start -> scroll.gestureBegan()
                is DragInteraction.Stop, is DragInteraction.Cancel -> scroll.gestureEnded()
            }
        }
    }
    val current by rememberUpdatedState(scroll)
    return remember(listState, density) {
        object : NestedScrollConnection {
            override suspend fun onPreFling(available: Velocity): Velocity {
                current.released(available.y / density.density)
                current.flingStarted(available.y)
                return Velocity.Zero
            }

            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
                if (source == NestedScrollSource.SideEffect) current.flingConsumed(consumed.y)
                return Offset.Zero
            }

            override suspend fun onPostFling(consumed: Velocity, available: Velocity): Velocity {
                current.flingEnded()
                return Velocity.Zero
            }
        }
    }
}
