package me.meeshy.app.calls

import android.content.Context
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.test.core.app.ApplicationProvider
import me.meeshy.feature.calls.R
import me.meeshy.sdk.model.call.CallState
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #25891, #24335 (jumelle de l'iOS #24308) — la vignette de l'appel réduit ne dit AUCUN état du lien : ni ma reconnexion,
 * ni celle de l'autre, ni le réseau perdu, ni le serveur perdu. Elle ne garde que le micro coupé de l'autre ; le lien se lit
 * en plein écran et sur la bannière du haut. Un appel réduit ne contredit donc plus jamais le plein écran.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CallVignetteLinkStateTest {
    @get:Rule val rule = createComposeRule()

    private val config = CallConfig(peerId = "u1", peerName = "Alice", isVideo = false, isOutgoing = true)

    private val context: Context get() = ApplicationProvider.getApplicationContext()

    private fun show(state: CallUiState) {
        rule.setContent { MeeshyTheme { CallVignette(state = state, onClick = {}) } }
    }

    private fun assertSaysNothingOf(vararg phrases: String) = phrases.forEach {
        rule.onAllNodesWithContentDescription(it, substring = true).assertCountEquals(0)
    }

    @Test
    fun `pendant une coupure, la vignette ne dit ni la reconnexion ni le reseau perdu`() {
        show(
            CallPresenter.present(CallState.Reconnecting(attempt = 2), config, CallMedia(), elapsedSeconds = 30, peerReconnecting = true)
                .copy(peerReconnectingName = "Alice"),
        )
        assertSaysNothingOf(
            context.getString(R.string.call_status_reconnecting, 2),
            context.getString(R.string.call_stage_network_lost),
            context.getString(R.string.call_stage_signaling),
            context.getString(R.string.call_stage_peer_reconnecting, "Alice"),
        )
    }

    @Test
    fun `le micro coupe de l'autre reste la seule icone d'etat, meme pendant une coupure`() {
        show(CallPresenter.present(CallState.Reconnecting(attempt = 2), config, CallMedia(), elapsedSeconds = 30, peerAudioEnabled = false))
        rule.onNodeWithContentDescription(context.getString(R.string.call_stage_peer_muted)).assertExists()
        assertSaysNothingOf(context.getString(R.string.call_status_reconnecting, 2))
    }
}
