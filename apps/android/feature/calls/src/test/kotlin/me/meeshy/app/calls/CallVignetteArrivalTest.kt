package me.meeshy.app.calls

import androidx.compose.foundation.layout.Box
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertWidthIsEqualTo
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.call.CallBannerAnswerMorph
import me.meeshy.sdk.model.call.CallBannerArrival
import me.meeshy.sdk.model.call.CallState
import me.meeshy.sdk.model.call.CallVignetteTier
import me.meeshy.sdk.model.call.DockRect
import me.meeshy.ui.theme.MeeshyMotionRecipe
import me.meeshy.ui.theme.MeeshyMotionToken
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #24402 — décroché en vidéo, la vignette part du cadre de la bannière, avatar dessous, puis se pose à sa taille. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CallVignetteArrivalTest {
    @get:Rule val rule = createComposeRule()

    private val config = CallConfig(peerId = "u1", peerName = "Alice", isVideo = true, isOutgoing = false)
    private val connected = CallPresenter.present(CallState.Connected, config, CallMedia(), elapsedSeconds = 1)

    private fun vignette() = rule.onNode(hasContentDescription("Alice", substring = true))

    private fun show(arrival: CallBannerArrival?) {
        rule.setContent {
            MeeshyTheme {
                CallVignetteLayer(
                    state = connected,
                    onClick = {},
                    sizeTier = CallVignetteTier.SMALL,
                    onSizeTierChange = {},
                    reduceMotion = false,
                    video = { modifier -> Box(modifier.testTag("peer-video")) },
                    arrival = arrival,
                )
            }
        }
    }

    private fun bannerArrival(): CallBannerArrival {
        val density = rule.density.density
        return CallBannerArrival("c1", DockRect(8f * density, 24f * density, 300f * density, 150f * density), 28f * density)
    }

    @Test
    fun `the vignette leaves from the banner card, then settles at its own size`() {
        rule.mainClock.autoAdvance = false
        show(bannerArrival())

        vignette().assertWidthIsEqualTo(300.dp).assertHeightIsEqualTo(150.dp)

        rule.mainClock.advanceTimeBy(3_000)
        vignette().assertWidthIsEqualTo(90.dp).assertHeightIsEqualTo(160.dp)
    }

    @Test
    fun `the vignette appears on the banner card itself, in the window, in the same frame`() {
        rule.mainClock.autoAdvance = false
        val arrival = bannerArrival()
        show(arrival)

        val at = vignette().fetchSemanticsNode().positionInWindow
        assertThat(at.x).isWithin(1f).of(arrival.frame.x)
        assertThat(at.y).isWithin(1f).of(arrival.frame.y)
    }

    @Test
    fun `without a relay the vignette is at its size at once`() {
        rule.mainClock.autoAdvance = false
        show(arrival = null)

        vignette().assertWidthIsEqualTo(90.dp).assertHeightIsEqualTo(160.dp)
    }

    @Test
    fun `the avatar stays under the peer video, never an empty vignette before its first image`() {
        show(arrival = null)

        rule.onNodeWithTag(CALL_VIGNETTE_AVATAR_TAG, useUnmergedTree = true).assertExists()
        rule.onNodeWithTag("peer-video", useUnmergedTree = true).assertExists()
    }

    @Test
    fun `an unclaimed relay lives as long as the kit morph token`() {
        val morph = MeeshyMotionRecipe.resolve(MeeshyMotionToken.Morph, reduce = false)

        assertThat(CallBannerAnswerMorph.DURATION_MILLIS).isEqualTo(morph.durationMillis.toLong())
    }

    @Test
    fun `the relay posted at pickup is read once and cleared`() {
        val arrival = CallBannerArrival("c1", DockRect(0f, 0f, 10f, 10f), 4f)

        CallBannerAnswerHandoff.post(arrival)
        assertThat(CallBannerAnswerHandoff.arrival).isEqualTo(arrival)

        CallBannerAnswerHandoff.clear()
        assertThat(CallBannerAnswerHandoff.arrival).isNull()
    }
}
