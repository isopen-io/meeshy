package me.meeshy.app.calls

import android.content.Context
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.TouchInjectionScope
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.calls.R
import me.meeshy.sdk.model.call.CallState
import me.meeshy.sdk.model.call.CallVignettePlacement
import me.meeshy.sdk.model.call.CallVignetteTier
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #24349 — le geste entier : la vignette poussée contre un bord devient la pilule, qui glisse et revient. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w320dp-h640dp")
class CallEdgePillGestureTest {
    @get:Rule val rule = createComposeRule()

    private val config = CallConfig(peerId = "u1", peerName = "Alice", isVideo = false, isOutgoing = true)
    private val state = CallPresenter.present(CallState.Connected, config, CallMedia())

    private val placed = mutableListOf<CallVignettePlacement>()
    private var reopened = 0

    private fun string(id: Int, vararg args: Any): String =
        ApplicationProvider.getApplicationContext<Context>().getString(id, *args)

    private fun show(placement: CallVignettePlacement = CallVignettePlacement()) {
        rule.setContent {
            MeeshyTheme {
                CallVignetteLayer(
                    state = state,
                    onClick = { reopened++ },
                    sizeTier = CallVignetteTier.SMALL,
                    onSizeTierChange = {},
                    reduceMotion = true,
                    placement = placement,
                    onPlaced = { placed += it },
                )
            }
        }
    }

    private fun vignette() = rule.onNodeWithContentDescription(string(R.string.call_pill_ongoing, "Alice"))

    private fun pill() =
        rule.onNodeWithContentDescription(string(R.string.call_pill_ongoing, "Alice") + ", ", substring = true)

    /** Un geste lent : la longue pause avant le dernier pas rend la vitesse du lâcher nulle. */
    private fun TouchInjectionScope.slowDrag(dx: Float, dy: Float) {
        down(center)
        repeat(STEPS) {
            advanceEventTime(16)
            moveBy(Offset(dx / STEPS, dy / STEPS))
        }
        advanceEventTime(500)
        moveBy(Offset(0f, 1f))
        up()
    }

    /** Un jet : des pas de 5 ms (`moveBy` en compte 16 par défaut) et le lâcher sans pause, à la vitesse des pas. */
    private fun TouchInjectionScope.quickFlick(dx: Float) {
        down(center)
        repeat(FLICK_STEPS) {
            moveBy(Offset(dx / FLICK_STEPS, 0f), delayMillis = FLICK_STEP_MILLIS)
        }
        up()
    }

    private fun flick(node: androidx.compose.ui.test.SemanticsNodeInteraction, dxDp: Float) {
        val dx = with(rule.density) { dxDp.dp.toPx() }
        node.performTouchInput { quickFlick(dx) }
        rule.waitForIdle()
    }

    private fun drag(node: androidx.compose.ui.test.SemanticsNodeInteraction, dxDp: Float, dyDp: Float) {
        val (dx, dy) = with(rule.density) { dxDp.dp.toPx() to dyDp.dp.toPx() }
        node.performTouchInput { slowDrag(dx, dy) }
        rule.waitForIdle()
    }

    @Test
    fun `forced past a side edge, the vignette becomes the pill stuck to that edge`() {
        show()

        drag(vignette(), 100f, 0f)

        pill().assertExists()
        vignette().assertDoesNotExist()
        assertThat(placed.last().onEdge).isTrue()
        assertThat(placed.last().trailing).isTrue()
    }

    @Test
    fun `pushed across to the other side, the pill sticks to the leading edge`() {
        show()

        drag(vignette(), -250f, 0f)

        pill().assertExists()
        assertThat(placed.last().trailing).isFalse()
    }

    @Test
    fun `carried at a steady pace, the vignette stays under the finger`() {
        show()
        val before = vignette().getUnclippedBoundsInRoot()
        val step = with(rule.density) { 10.dp.toPx() }

        vignette().performTouchInput {
            down(center)
            repeat(STEPS) { moveBy(Offset(-step, 0f)) }
        }
        rule.waitForIdle()

        val carried = before.left - vignette().getUnclippedBoundsInRoot().left
        vignette().performTouchInput { up() }
        assertThat(carried.value).isWithin(12f).of(100f)
    }

    @Test
    fun `merely grazing the edge leaves the vignette`() {
        show()

        drag(vignette(), 30f, 0f)

        vignette().assertExists()
        pill().assertDoesNotExist()
        assertThat(placed.last().onEdge).isFalse()
    }

    @Test
    fun `flicked at a side edge, the vignette becomes the pill without being forced past it`() {
        show()

        flick(vignette(), 40f)

        pill().assertExists()
        assertThat(placed.last().onEdge).isTrue()
        assertThat(placed.last().trailing).isTrue()
    }

    @Test
    fun `slid along its edge as far as the finger goes, the pill stays inside the safe zone`() {
        show(CallVignettePlacement(onEdge = true))
        val root = rule.onRoot().getUnclippedBoundsInRoot()

        drag(pill(), 0f, -900f)
        assertThat(pill().getUnclippedBoundsInRoot().top.value).isAtLeast(root.top.value)

        drag(pill(), 0f, 1_800f)
        assertThat(pill().getUnclippedBoundsInRoot().bottom.value).isAtMost(root.bottom.value)
        pill().assertExists()
    }

    @Test
    fun `the pill slides along its edge and stays a pill`() {
        show(CallVignettePlacement(onEdge = true))

        drag(pill(), 0f, 120f)

        pill().assertExists()
        assertThat(placed.last().onEdge).isTrue()
        assertThat(placed.last().verticalFraction).isGreaterThan(0f)
    }

    @Test
    fun `pulled off its edge, the pill is the vignette again`() {
        show(CallVignettePlacement(onEdge = true))

        drag(pill(), -150f, 0f)

        vignette().assertExists()
        pill().assertDoesNotExist()
        assertThat(placed.last().onEdge).isFalse()
    }

    @Test
    fun `flicked inward, the pill is the vignette again without being pulled 72 off its edge`() {
        show(CallVignettePlacement(onEdge = true))

        flick(pill(), -30f)

        vignette().assertExists()
        assertThat(placed.last().onEdge).isFalse()
    }

    @Test
    fun `a short pull settles back into the pill`() {
        show(CallVignettePlacement(onEdge = true))

        drag(pill(), -40f, 0f)

        pill().assertExists()
        assertThat(placed.last().onEdge).isTrue()
    }

    @Test
    fun `a tap on the pill reopens the call`() {
        show(CallVignettePlacement(onEdge = true))

        pill().performClick()

        assertThat(reopened).isEqualTo(1)
    }

    private companion object {
        const val STEPS = 10
        const val FLICK_STEPS = 6
        const val FLICK_STEP_MILLIS = 5L
    }
}
