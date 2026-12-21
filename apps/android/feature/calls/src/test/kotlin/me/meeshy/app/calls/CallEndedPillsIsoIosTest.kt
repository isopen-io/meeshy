package me.meeshy.app.calls

import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import java.io.File
import me.meeshy.sdk.model.call.CallEndReason
import me.meeshy.sdk.model.call.CallState
import me.meeshy.sdk.model.call.CallVoicemailOffer
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #22292 — la fin d'un appel resté sans réponse, comme iOS `CallEndedActions` / `CallVoicemailPanel.offerRow` : « Réessayer »
 * d'abord, puis UNE rangée de deux capsules de verre, « Laisser un message » (teinte succès) et « Raccrocher » (teinte
 * erreur), côte à côte. « Raccrocher » est un bouton, pas un lien de texte posé dessous.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w360dp-h740dp-xxhdpi")
class CallEndedPillsIsoIosTest {
    @get:Rule val rule = createComposeRule()

    private val config = CallConfig(peerId = "u1", peerName = "Zoé", isVideo = false, isOutgoing = true, conversationId = "c1")
    private val offer = CallVoicemailOffer("c1", "507f1f77bcf86cd799439011")

    private fun ended(reason: CallEndReason) = CallPresenter.present(CallState.Ended(reason), config, CallMedia())

    @Test
    fun `Laisser un message et Raccrocher sont deux capsules cote a cote, Raccrocher a droite`() {
        var closed = 0
        rule.setContent {
            MeeshyTheme {
                CallEndedPanel(ended(CallEndReason.Missed), CallPeerVisual.EMPTY, {}, { closed++ }, voicemailOffer = offer)
            }
        }

        val leave = rule.onNodeWithText("Leave a message").getBoundsInRoot()
        val hangUp = rule.onNodeWithText("Hang up")
        hangUp.assert(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Button))
        val hangUpBounds = hangUp.getBoundsInRoot()

        assertThat(hangUpBounds.left.value).isGreaterThan(leave.right.value)
        assertThat(hangUpBounds.top.value).isLessThan(leave.bottom.value)
        assertThat(hangUpBounds.bottom.value).isGreaterThan(leave.top.value)

        hangUp.performClick()
        assertThat(closed).isEqualTo(1)
    }

    @Test
    fun `Reessayer vient avant l'offre de message, comme iOS`() {
        rule.setContent {
            MeeshyTheme {
                CallEndedPanel(ended(CallEndReason.Failed("timeout")), CallPeerVisual.EMPTY, {}, {}, voicemailOffer = offer)
            }
        }

        val retry = rule.onNodeWithText("Retry").getBoundsInRoot()
        val leave = rule.onNodeWithText("Leave a message").getBoundsInRoot()

        assertThat(retry.bottom.value).isAtMost(leave.top.value)
    }

    @Test
    fun `les capsules de fin sont du verre teinte, jamais une capsule pleine`() {
        val source = generateSequence(File("").absoluteFile) { it.parentFile }
            .map { File(it, "src/main/kotlin/me/meeshy/app/calls") }
            .first { File(it, "CallPhaseScreens.kt").isFile }
        val phases = File(source, "CallPhaseScreens.kt").readText()
        val voicemail = File(source, "CallVoicemailOfferUi.kt").readText()

        assertThat(phases).doesNotContain(".background(CallPalette.Accept)")
        assertThat(voicemail).doesNotContain(".background(CallPalette.BrandDeep)")
        assertThat(phases + voicemail).contains("CallEndedGlassCapsule(")
    }
}
