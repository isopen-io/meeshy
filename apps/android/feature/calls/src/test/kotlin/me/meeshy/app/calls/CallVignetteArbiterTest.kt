package me.meeshy.app.calls

import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.hapticfeedback.HapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import me.meeshy.sdk.model.call.CallVignettePlacement
import me.meeshy.sdk.model.call.CallVignetteTier
import org.junit.Test

/** #26108 — l'arbitre mène chaque geste à son porteur (320 × 640, 1 px = 1 dp, vignette de 90 × 160 en (210, 56)). */
class CallVignetteArbiterTest {
    private val placed = mutableListOf<CallVignettePlacement>()
    private val tiers = mutableListOf<CallVignetteTier>()
    private val felt = mutableListOf<HapticFeedbackType>()
    private var docked = 0

    private val haptics = object : HapticFeedback {
        override fun performHapticFeedback(hapticFeedbackType: HapticFeedbackType) {
            felt += hapticFeedbackType
        }
    }

    private fun arbiter(placement: CallVignettePlacement = CallVignettePlacement()): CallVignetteArbiter {
        val scope = CoroutineScope(Dispatchers.Unconfined)
        val stage = mutableStateOf(
            callVignetteStage(onPlaced = { placed += it }, onSizeTierChange = { tiers += it }, onDock = { docked++ }),
        )
        return CallVignetteArbiter(
            place = CallVignettePlace(placement, scope, stage),
            pinch = CallVignettePinch(),
            band = CallVignetteBandPush(scope),
            edge = CallVignetteEdge(placement),
            scope = scope,
            haptics = haptics,
            stage = stage,
        )
    }

    private fun CallVignetteArbiter.gesture(amount: Offset, pinched: Boolean = false) {
        grab()
        drag(amount)
        release(Offset.Zero, pinchVelocity = 0f, pinched = pinched)
    }

    @Test
    fun `pushed past the top edge, it becomes the band`() {
        val arbiter = arbiter()

        arbiter.gesture(Offset(0f, -200f))

        assertThat(docked).isEqualTo(1)
        assertThat(placed).isEmpty()
        assertThat(felt).containsExactly(HapticFeedbackType.TextHandleMove)
    }

    @Test
    fun `forced past a side edge, it becomes the pill there`() {
        val arbiter = arbiter()

        arbiter.gesture(Offset(100f, 0f))

        assertThat(arbiter.edge.onEdge).isTrue()
        assertThat(arbiter.edge.progress).isEqualTo(1f)
        assertThat(placed.single().onEdge).isTrue()
        assertThat(felt).containsExactly(HapticFeedbackType.LongPress)
    }

    @Test
    fun `pinched, the release chooses a tier and never becomes a pill`() {
        val arbiter = arbiter()

        arbiter.grab()
        arbiter.pinched(1.25f)
        arbiter.drag(Offset(100f, 0f))
        arbiter.release(Offset.Zero, pinchVelocity = 0f, pinched = true)

        assertThat(tiers).containsExactly(CallVignetteTier.MEDIUM)
        assertThat(arbiter.pinch.progress).isNull()
        assertThat(arbiter.edge.onEdge).isFalse()
        assertThat(placed.single().onEdge).isFalse()
    }

    @Test
    fun `a pill pulled off its edge is the vignette again, and cannot be pinched`() {
        val arbiter = arbiter(CallVignettePlacement(onEdge = true))

        arbiter.pinched(2f)
        arbiter.gesture(Offset(-150f, 0f))

        assertThat(arbiter.pinch.progress).isNull()
        assertThat(arbiter.edge.onEdge).isFalse()
        assertThat(placed.single().onEdge).isFalse()
        assertThat(tiers).isEmpty()
    }

    @Test
    fun `its side at the end of the call is the half it stands in`() {
        assertThat(arbiter().isOnTrailingSide()).isTrue()
        assertThat(arbiter(CallVignettePlacement(trailing = false)).isOnTrailingSide()).isFalse()
        assertThat(arbiter(CallVignettePlacement(trailing = false, onEdge = true)).isOnTrailingSide()).isFalse()
    }
}
