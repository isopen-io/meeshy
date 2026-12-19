package me.meeshy.app.chat

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.createComposeRule
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.component.kit.MeeshyStatusCapsuleKind
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #18975, audit de #19077 P10 — l'avis d'un envoi chiffré qui n'a pas pu partir se dit UNE fois, dans la capsule posée
 * au-dessus du composeur : ni une recomposition, ni l'écran recréé (rotation, retour au fil) ne le rejouent, et un
 * nouveau refus se redit.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class EndToEndSendRefusalEffectTest {

    @get:Rule
    val compose = createComposeRule()

    private fun announced(chrome: ChatChromeState): Int = chrome.composerNotice?.occurrence ?: 0

    @Test
    fun `a refused encrypted send is announced once near the composer, and never again when the screen comes back`() {
        val chrome = ChatChromeState()
        val restoration = StateRestorationTester(compose)
        var refusals by mutableIntStateOf(0)
        restoration.setContent {
            EndToEndSendRefusalEffect(refusals) {
                chrome.announceNearComposer(id = "e2ee-send-refused", message = "Not sent", kind = MeeshyStatusCapsuleKind.Failure)
            }
        }
        compose.waitForIdle()
        assertThat(chrome.composerNotice).isNull()

        compose.runOnIdle { refusals = 1 }
        compose.waitForIdle()
        assertThat(announced(chrome)).isEqualTo(1)
        assertThat(chrome.composerNotice?.message).isEqualTo("Not sent")

        restoration.emulateSavedInstanceStateRestore()
        compose.waitForIdle()
        assertThat(announced(chrome)).isEqualTo(1)

        compose.runOnIdle { refusals = 2 }
        compose.waitForIdle()
        assertThat(announced(chrome)).isEqualTo(2)
    }
}
