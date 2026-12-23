package me.meeshy.app.calls

import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import com.google.common.truth.Truth.assertThat
import java.io.File
import me.meeshy.sdk.model.call.CallEndReason
import me.meeshy.sdk.model.call.CallEndedChoice
import me.meeshy.sdk.model.call.CallState
import me.meeshy.sdk.model.call.CallVoicemailOffer
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #22292, #24222 — la fin d'un appel, comme iOS `CallEndedActions` / `CallVoicemailPanel.offerRow` : UNE rangée de deux
 * capsules de verre, « Laisser un message » ou « Réessayer » (teinte succès) puis « Fermer » (teinte erreur), côte à côte.
 * « Fermer » est un bouton, pas un lien de texte posé dessous, et la rangée change d'état en fondu, jamais d'un coup.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w360dp-h740dp-xxhdpi")
class CallEndedPillsIsoIosTest {
    @get:Rule val rule = createComposeRule()

    private val config = CallConfig(peerId = "u1", peerName = "Zoé", isVideo = false, isOutgoing = true, conversationId = "c1")
    private val offer = CallVoicemailOffer("c1", "507f1f77bcf86cd799439011")

    private fun ended(reason: CallEndReason) = CallPresenter.present(CallState.Ended(reason), config, CallMedia())

    @Test
    fun `Laisser un message et Fermer sont deux capsules cote a cote, Fermer a droite`() {
        var closed = 0
        rule.setContent {
            MeeshyTheme {
                CallEndedPanel(ended(CallEndReason.Missed), CallPeerVisual.EMPTY, {}, { closed++ }, voicemailOffer = offer)
            }
        }

        val leave = rule.onNodeWithText("Leave a message").getBoundsInRoot()
        val close = rule.onNodeWithText("Close")
        close.assert(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Button))
        val closeBounds = close.getBoundsInRoot()

        assertThat(closeBounds.left.value).isGreaterThan(leave.right.value)
        assertThat(closeBounds.top.value).isLessThan(leave.bottom.value)
        assertThat(closeBounds.bottom.value).isGreaterThan(leave.top.value)

        close.performClick()
        assertThat(closed).isEqualTo(1)
    }

    @Test
    fun `un echec d'appel jamais decroche offre la messagerie SANS Reessayer, jamais trois actions`() {
        rule.setContent {
            MeeshyTheme {
                CallEndedPanel(ended(CallEndReason.Failed("timeout")), CallPeerVisual.EMPTY, {}, {}, voicemailOffer = offer)
            }
        }

        rule.onNodeWithText("Leave a message").assertExists()
        rule.onNodeWithText("Close").assertExists()
        rule.onNodeWithText("Retry").assertDoesNotExist()
    }

    @Test
    fun `Reessayer et Fermer sont deux capsules du meme gabarit, Reessayer a gauche, cibles de 48 dp`() {
        var retried = 0
        var closed = 0
        rule.setContent {
            MeeshyTheme {
                CallEndedPanel(ended(CallEndReason.Failed("timeout")), CallPeerVisual.EMPTY, { retried++ }, { closed++ })
            }
        }

        val retry = rule.onNodeWithText("Retry")
        val close = rule.onNodeWithText("Close")
        listOf(retry, close).forEach { it.assert(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Button)) }
        val retryBounds = retry.getBoundsInRoot()
        val closeBounds = close.getBoundsInRoot()
        assertThat(closeBounds.left.value).isGreaterThan(retryBounds.right.value)
        assertThat(closeBounds.top.value).isLessThan(retryBounds.bottom.value)
        assertThat(closeBounds.bottom.value).isGreaterThan(retryBounds.top.value)
        assertThat(closeBounds.height).isEqualTo(retryBounds.height)
        listOf(retry, close).forEach { it.assertHeightIsAtLeast(48.dp) }

        retry.performClick()
        close.performClick()
        assertThat(retried).isEqualTo(1)
        assertThat(closed).isEqualTo(1)
    }

    @Test
    fun `l'offre retiree laisse place a Reessayer par un fondu enchaine, jamais d'un coup`() {
        var choices by mutableStateOf(listOf(CallEndedChoice.LeaveMessage, CallEndedChoice.Close))
        rule.setContent {
            MeeshyTheme { CallEndedChoicesRow(choices, onRetry = {}, onLeave = {}, onClose = {}) }
        }

        rule.mainClock.autoAdvance = false
        choices = listOf(CallEndedChoice.Retry, CallEndedChoice.Close)
        rule.waitForIdle()
        repeat(3) { rule.mainClock.advanceTimeByFrame() }
        rule.onNodeWithText("Leave a message").assertExists()
        rule.onNodeWithText("Retry").assertExists()

        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        rule.onNodeWithText("Leave a message").assertDoesNotExist()
        rule.onNodeWithText("Retry").assertExists()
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
