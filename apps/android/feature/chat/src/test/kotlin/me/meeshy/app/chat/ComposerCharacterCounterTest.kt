package me.meeshy.app.chat

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import me.meeshy.sdk.model.composer.ComposerCounterState
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Le compteur de la loi 13 (#24432) : il paraît et s'en va en fondu, sans jamais disparaître d'un coup. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ComposerCharacterCounterTest {

    @get:Rule
    val compose = createComposeRule()

    @Test
    fun `#24432 the counter fades out showing its last count instead of vanishing at once`() {
        var state by mutableStateOf<ComposerCounterState>(ComposerCounterState.Visible(remaining = 3))
        compose.setContent { MeeshyTheme(darkTheme = false) { ComposerCharacterCounter(state) } }
        compose.onNodeWithText("3").assertExists()
        compose.mainClock.autoAdvance = false
        state = ComposerCounterState.Hidden
        compose.mainClock.advanceTimeByFrame()
        compose.mainClock.advanceTimeByFrame()
        compose.onNodeWithText("3").assertExists()
        compose.mainClock.autoAdvance = true
        compose.waitForIdle()
        compose.onNodeWithText("3").assertDoesNotExist()
    }
}
