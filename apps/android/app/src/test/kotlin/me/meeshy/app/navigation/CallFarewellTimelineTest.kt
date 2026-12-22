package me.meeshy.app.navigation

import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.test.junit4.createComposeRule
import com.google.common.truth.Truth.assertThat
import me.meeshy.app.calls.CallStatus
import me.meeshy.sdk.model.call.CallReducedEnding
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #24395 — la vignette qu'on voyait quand l'appel s'est terminé dit la fin, puis se résorbe, puis part (iOS
 * `CallBubbleView.playFarewell`, #24389) ; un appel terminé ailleurs ne laisse aucun adieu.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class CallFarewellTimelineTest {

    @get:Rule val compose = createComposeRule()

    private var status by mutableStateOf(CallStatus.CONNECTED)
    private var vignetteShown by mutableStateOf(true)
    private var endProposes by mutableStateOf(false)
    private var farewell: CallFarewell? = null

    private fun mount(reduceMotion: Boolean) {
        compose.mainClock.autoAdvance = false
        compose.setContent {
            val current = rememberCallFarewell(status, vignetteShown, reduceMotion, endProposes)
            SideEffect { farewell = current }
        }
        compose.mainClock.advanceTimeByFrame()
    }

    private fun end(vignetteStillShown: Boolean = false) {
        status = CallStatus.ENDED
        vignetteShown = vignetteStillShown
        Snapshot.sendApplyNotifications()
        compose.mainClock.advanceTimeByFrame()
    }

    private fun plays(reduceMotion: Boolean) {
        mount(reduceMotion)
        assertThat(farewell).isEqualTo(CallFarewell(shown = false, leaving = false))

        end()
        assertThat(farewell).isEqualTo(CallFarewell(shown = true, leaving = false))

        compose.mainClock.advanceTimeBy(CallReducedEnding.HOLD_MILLIS - 100)
        assertThat(farewell).isEqualTo(CallFarewell(shown = true, leaving = false))

        compose.mainClock.advanceTimeBy(200)
        assertThat(farewell).isEqualTo(CallFarewell(shown = true, leaving = true))

        compose.mainClock.advanceTimeBy(CallReducedEnding.exitMillis(reduceMotion).toLong() + 100)
        assertThat(farewell).isEqualTo(CallFarewell(shown = false, leaving = false))
    }

    @Test
    fun `la vignette qu'on voyait dit la fin, se resorbe, puis part`() = plays(reduceMotion = false)

    @Test
    fun `avec les animations reduites, le meme adieu sur un fondu court`() = plays(reduceMotion = true)

    @Test
    fun `un appel termine sur le plein ecran ne laisse aucun adieu`() {
        vignetteShown = false
        mount(reduceMotion = false)

        end()
        compose.mainClock.advanceTimeBy(CallReducedEnding.HOLD_MILLIS + 100)

        assertThat(farewell).isEqualTo(CallFarewell(shown = false, leaving = false))
    }

    @Test
    fun `l'appel suivant repart d'une vignette vivante, sans adieu fantome`() {
        mount(reduceMotion = false)
        end()
        compose.mainClock.advanceTimeBy(CallReducedEnding.HOLD_MILLIS + CallReducedEnding.EXIT_MILLIS + 200)

        status = CallStatus.CONNECTED
        vignetteShown = true
        Snapshot.sendApplyNotifications()
        compose.mainClock.advanceTimeByFrame()

        assertThat(farewell).isEqualTo(CallFarewell(shown = false, leaving = false))
    }

    @Test
    fun `une fin qui propose Reessayer ou un message ne se dit pas dans la vignette, l'ecran de fin se reprend (25692)`() {
        mount(reduceMotion = false)
        endProposes = true

        end()
        compose.mainClock.advanceTimeBy(CallReducedEnding.HOLD_MILLIS / 2)

        assertThat(farewell).isEqualTo(CallFarewell(shown = false, leaving = false))
    }
}
