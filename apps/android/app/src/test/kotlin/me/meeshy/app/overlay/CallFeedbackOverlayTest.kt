package me.meeshy.app.overlay

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.navigation.NavHostController
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.app.calls.ActiveCallSnapshotHolder
import me.meeshy.app.calls.CallClock
import me.meeshy.app.calls.CallConfig
import me.meeshy.app.calls.CallFeedbackController
import me.meeshy.app.calls.CallFeedbackLedger
import me.meeshy.app.calls.CallFeedbackPrompt
import me.meeshy.app.calls.CallSessionInfo
import me.meeshy.sdk.model.call.CallEndReason
import me.meeshy.sdk.model.call.CallQualityFeedback
import me.meeshy.sdk.model.call.CallState
import me.meeshy.sdk.model.ongoing.CallActivityPhase
import me.meeshy.sdk.model.ongoing.CallActivitySnapshot
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class CallFeedbackOverlayTest {
    @get:Rule val compose = createComposeRule()

    private class Clock(var elapsed: Long = 0L) : CallClock {
        override fun nowMs(): Long = 1_000_000_000L
        override fun elapsedMs(): Long = elapsed
    }

    private val sent = mutableListOf<CallQualityFeedback>()
    private val clock = Clock()
    private val controller = CallFeedbackController(
        ledger = object : CallFeedbackLedger {
            override fun lastPromptAtMs(): Long? = null
            override fun recordPrompt(atMs: Long) = Unit
        },
        emitter = { sent += it },
        dice = { 0.9 },
        clock = clock,
    )
    private val holder = ActiveCallSnapshotHolder()
    private val overlay = CallFeedbackOverlay(controller, holder)

    private fun endLostCall() {
        val session = CallSessionInfo("c1", CallConfig(peerId = "p", peerName = "Ana", isVideo = false, isOutgoing = true))
        controller.onTransition(CallState.Idle, CallState.Connecting, session)
        controller.onTransition(CallState.Connecting, CallState.Connected, session)
        clock.elapsed += 30_000
        controller.onTransition(CallState.Connected, CallState.Ended(CallEndReason.ConnectionLost), session)
    }

    private fun show() {
        compose.setContent {
            MeeshyTheme { overlay.Content(NavHostController(ApplicationProvider.getApplicationContext())) }
        }
        compose.waitForIdle()
    }

    @Test
    fun `the card shows only at rest`() {
        val prompt = CallFeedbackPrompt("c1", "Ana", false)
        assertThat(callFeedbackShown(prompt, callIsActive = false)).isTrue()
        assertThat(callFeedbackShown(prompt, callIsActive = true)).isFalse()
        assertThat(callFeedbackShown(null, callIsActive = false)).isFalse()
    }

    @Test
    fun `nothing is drawn before a call asks`() {
        show()
        compose.onNodeWithContentDescription("Not now").assertDoesNotExist()
    }

    @Test
    fun `a lost call shows the card and a good rating goes out and closes it`() {
        endLostCall()
        show()
        compose.onNodeWithText("How was your call with Ana?").assertIsDisplayed()
        compose.onNodeWithContentDescription("5 out of 5").performClick()
        compose.waitForIdle()
        assertThat(sent.single().rating).isEqualTo(5)
        compose.onNodeWithContentDescription("Not now").assertDoesNotExist()
    }

    @Test
    fun `Not now closes the card without sending anything`() {
        endLostCall()
        show()
        compose.onNodeWithContentDescription("Not now").performClick()
        compose.waitForIdle()
        assertThat(sent).isEmpty()
        assertThat(controller.prompt.value).isNull()
        compose.onNodeWithText("How was your call with Ana?").assertDoesNotExist()
    }

    @Test
    fun `a running call hides the card until it is over`() {
        endLostCall()
        holder.publish(
            CallActivitySnapshot(
                phase = CallActivityPhase.Connected, title = "Ana", statusLabel = "", initials = "A", isVideo = false,
                isMuted = false, connectedSinceEpochMs = null, showsDurationInCompact = false, caption = null,
            ),
        )
        show()
        compose.onNodeWithContentDescription("Not now").assertDoesNotExist()
        holder.publish(null)
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Not now").assertIsDisplayed()
    }
}
