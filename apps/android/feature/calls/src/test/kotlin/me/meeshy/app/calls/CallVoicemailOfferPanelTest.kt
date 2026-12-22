package me.meeshy.app.calls

import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.call.CallEndReason
import me.meeshy.sdk.model.call.CallState
import me.meeshy.sdk.model.call.CallVoicemailOffer
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** « Laisser un message » (#21180, planche origine et audios § 5) sur le panneau de fin d'un appel resté sans réponse. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CallVoicemailOfferPanelTest {
    @get:Rule val rule = createComposeRule()

    private val config = CallConfig(peerId = "u1", peerName = "Zoé", isVideo = false, isOutgoing = true, conversationId = "c1")
    private val offer = CallVoicemailOffer("c1", "507f1f77bcf86cd799439011")

    private fun missed() = CallPresenter.present(CallState.Ended(CallEndReason.Missed), config, CallMedia())

    @Test
    fun `l'offre se lit comme un bouton libelle et le toucher la laisse`() {
        var left = 0
        rule.setContent {
            MeeshyTheme {
                CallEndedPanel(missed(), CallPeerVisual.EMPTY, {}, {}, voicemailOffer = offer, onLeaveVoicemail = { left++ })
            }
        }
        rule.onNodeWithText("Leave a message")
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Button))
            .assertHasClickAction()
            .performClick()
        assertThat(left).isEqualTo(1)
        rule.onNodeWithText("Close").assertExists()
    }

    @Test
    fun `sans offre, un appel manque n'offre ni message ni bouton de fermeture`() {
        rule.setContent {
            MeeshyTheme {
                CallEndedPanel(missed(), CallPeerVisual.EMPTY, {}, {})
            }
        }
        rule.onNodeWithText("Leave a message").assertDoesNotExist()
        rule.onNodeWithText("Close").assertDoesNotExist()
    }

    @Test
    fun `un echec a reessayer avec l'offre ne montre que la messagerie, jamais trois actions`() {
        rule.setContent {
            MeeshyTheme {
                CallEndedPanel(
                    CallPresenter.present(CallState.Ended(CallEndReason.Failed("timeout")), config, CallMedia()),
                    CallPeerVisual.EMPTY, {}, {}, voicemailOffer = offer,
                )
            }
        }
        rule.onNodeWithText("Leave a message").assertExists()
        rule.onNodeWithText("Close").assertExists()
        rule.onNodeWithText("Retry").assertDoesNotExist()
    }
}
