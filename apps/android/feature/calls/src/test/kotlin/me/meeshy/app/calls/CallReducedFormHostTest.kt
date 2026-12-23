package me.meeshy.app.calls

import android.content.Context
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.TouchInjectionScope
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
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

/** #24160 — les hôtes de l'appel réduit : la vignette poussée devient le bandeau, le bandeau tiré la vignette. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CallReducedFormHostTest {
    @get:Rule val rule = createComposeRule()

    private val config = CallConfig(peerId = "u1", peerName = "Alice", isVideo = false, isOutgoing = true)
    private val state = CallPresenter.present(CallState.Connected, config, CallMedia())

    private fun string(id: Int, vararg args: Any): String =
        ApplicationProvider.getApplicationContext<Context>().getString(id, *args)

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

    private var folded = 0
    private var undocked = 0

    private fun showPill(enabled: Boolean = true) {
        rule.setContent {
            MeeshyTheme {
                CallPillPull(
                    enabled = enabled,
                    reduceMotion = true,
                    onFold = { folded++ },
                    onUndock = { undocked++ },
                    placement = CallVignettePlacement(),
                    sizeTier = CallVignetteTier.SMALL,
                ) { Box(Modifier.size(300.dp, 56.dp).testTag(PILL)) }
            }
        }
    }

    private fun dragPill(dxDp: Float, dyDp: Float) {
        val (dx, dy) = with(rule.density) { dxDp.dp.toPx() to dyDp.dp.toPx() }
        rule.onNodeWithTag(PILL).performTouchInput { slowDrag(dx, dy) }
        rule.waitForIdle()
    }

    @Test
    fun `a long pull detaches the pill into the vignette`() {
        showPill()
        dragPill(0f, 220f)
        assertThat(undocked).isEqualTo(1)
        assertThat(folded).isEqualTo(0)
    }

    @Test
    fun `a light pull settles back and leaves the pill`() {
        showPill()
        dragPill(0f, 80f)
        assertThat(undocked).isEqualTo(0)
        assertThat(folded).isEqualTo(0)
    }

    @Test
    fun `a sideways swipe folds it, as before`() {
        showPill()
        dragPill(150f, 0f)
        assertThat(folded).isEqualTo(1)
        assertThat(undocked).isEqualTo(0)
    }

    @Test
    fun `while I share my screen the pill neither folds nor detaches`() {
        showPill(enabled = false)
        dragPill(0f, 220f)
        dragPill(150f, 0f)
        assertThat(undocked + folded).isEqualTo(0)
    }

    private var docked = 0

    private fun showVignette(
        sizeTier: CallVignetteTier = CallVignetteTier.SMALL,
        placement: CallVignettePlacement = CallVignettePlacement(),
    ) {
        rule.setContent {
            MeeshyTheme {
                CallVignetteLayer(
                    state = state,
                    onClick = {},
                    sizeTier = sizeTier,
                    onSizeTierChange = {},
                    reduceMotion = true,
                    placement = placement,
                    onDock = { docked++ },
                )
            }
        }
    }

    private fun vignette() = rule.onNodeWithContentDescription(string(R.string.call_pill_ongoing, "Alice"))

    private fun pushVignetteUp(dp: Float) {
        val dy = with(rule.density) { dp.dp.toPx() }
        vignette().performTouchInput { slowDrag(0f, -dy) }
        rule.waitForIdle()
    }

    private fun vignetteTop(): Float =
        (vignette().getUnclippedBoundsInRoot().top - rule.onRoot().getUnclippedBoundsInRoot().top).value

    @Test
    fun `at rest, the vignette sits under the header band`() {
        showVignette()
        rule.waitForIdle()
        assertThat(vignetteTop()).isWithin(1f).of(56f)
    }

    @Test
    fun `the large vignette remembered above the header band is brought back under it`() {
        showVignette(CallVignetteTier.LARGE, CallVignettePlacement(verticalFraction = 0.01f))
        rule.waitForIdle()
        assertThat(vignetteTop()).isWithin(1f).of(56f)
    }

    @Test
    fun `merely touching the top edge leaves the vignette, which settles back under the header`() {
        showVignette()
        pushVignetteUp(70f)
        assertThat(docked).isEqualTo(0)
        assertThat(vignetteTop()).isWithin(1f).of(56f)
    }

    @Test
    fun `forced past the top edge, the vignette becomes the pill`() {
        showVignette()
        pushVignetteUp(150f)
        assertThat(docked).isEqualTo(1)
    }

    @Test
    fun `TalkBack has the same as the gesture`() {
        showVignette()
        val label = string(R.string.call_vignette_dock)
        val action = vignette().fetchSemanticsNode().config.getOrNull(SemanticsActions.CustomActions)
            .orEmpty().single { it.label == label }

        rule.runOnUiThread { action.action() }

        assertThat(docked).isEqualTo(1)
    }

    private companion object {
        const val PILL = "pill"
        const val STEPS = 10
    }
}
