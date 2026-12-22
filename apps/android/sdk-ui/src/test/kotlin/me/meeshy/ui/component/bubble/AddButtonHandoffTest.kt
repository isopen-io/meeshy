package me.meeshy.ui.component.bubble

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.test.core.app.ApplicationProvider
import android.content.Context
import me.meeshy.sdk.model.chat.ThreadSettleCurve
import me.meeshy.ui.R
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Le (+) quitte l'ancien dernier message reçu en fondu, sans être coupé net (#25181, iOS #25457). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AddButtonHandoffTest {

    @get:Rule
    val compose = createComposeRule()

    private val label get() = ApplicationProvider.getApplicationContext<Context>().getString(R.string.bubble_add_reaction)

    @Test
    fun `le bouton reste peint pendant son fondu, puis quitte la rangee`() {
        var showsAdd by mutableStateOf(true)
        compose.mainClock.autoAdvance = false
        compose.setContent {
            MeeshyTheme {
                ReactionStrip(
                    reactions = emptyList(),
                    accent = Color.Blue,
                    showsAddButton = showsAdd,
                    onReactionClick = {},
                    onReactionLongPress = {},
                    onAddReaction = {},
                )
            }
        }
        compose.mainClock.advanceTimeBy(ThreadSettleCurve.DURATION_MILLIS.toLong())
        compose.onAllNodesWithContentDescription(label).assertCountEquals(1)

        compose.runOnUiThread {
            showsAdd = false
            Snapshot.sendApplyNotifications()
        }
        compose.mainClock.advanceTimeBy(ThreadSettleCurve.LEAVE_MILLIS / 2L)
        compose.onAllNodesWithContentDescription(label).assertCountEquals(1)

        compose.mainClock.advanceTimeBy(2L * ThreadSettleCurve.DURATION_MILLIS)
        compose.onAllNodesWithContentDescription(label).assertCountEquals(0)
    }
}
