package me.meeshy.app.calls

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #17795 — le mot du bouton blanc change en fondu croisé, jamais d'un coup (R3.3). Que la question nomme celui qui demande
 * (R2.2) se prouve sur la plaque ([CallRecordingPlaqueBridgeTest]).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CallRecordingBannerBehaviorTest {
    @get:Rule val rule = createComposeRule()

    @Test
    fun `Annuler devient Arreter en fondu croise, les deux mots se croisent un instant (R3_3)`() {
        var word by mutableStateOf("Cancel")
        rule.setContent { MeeshyTheme { CallShareStopButton(onStop = {}, label = "Stop recording", word = word) } }
        rule.waitForIdle()

        rule.mainClock.autoAdvance = false
        word = "Stop"
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(100)

        rule.onAllNodesWithText("Cancel", useUnmergedTree = true).assertCountEquals(1)
        rule.onAllNodesWithText("Stop", useUnmergedTree = true).assertCountEquals(1)

        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        rule.onAllNodesWithText("Cancel", useUnmergedTree = true).assertCountEquals(0)
        rule.onAllNodesWithText("Stop", useUnmergedTree = true).assertCountEquals(1)
    }
}
