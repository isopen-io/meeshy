package me.meeshy.app.game.gestures

import android.content.Context
import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.game.R
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** La porte fermée du Rêve, à l'iso d'iOS `GameMissionsView` : le niveau se lit une fois, dans la rangée du seuil (#18179). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MissionsDoorComposeTest {

    @get:Rule val compose = createComposeRule()

    private val context: Context = ApplicationProvider.getApplicationContext()

    private fun showDoor(level: Int) {
        compose.setContent { MeeshyTheme { Column { MissionsDoor(level = level) } } }
    }

    @Test
    fun `la porte dit ce qu'il y a derriere, puis son seul seuil`() {
        showDoor(level = 2)

        compose.onNodeWithText(context.getString(R.string.game_missions_locked_what)).assertExists()
        compose.onNodeWithText(context.getString(R.string.game_missions_locked)).assertExists()
        assertThat(context.getString(R.string.game_missions_locked)).doesNotContain("2")
    }

    @Test
    fun `la rangee du seuil dit le niveau, le requis et ce qui manque`() {
        showDoor(level = 2)

        compose.onNodeWithTag(MISSIONS_REQUIREMENT_TAG).assertExists()
        compose.onNodeWithText("${context.getString(R.string.game_concept_level_name)} 2").assertExists()
        compose.onNodeWithText("${context.getString(R.string.game_concept_fact_required)} 5").assertExists()
        val missing = context.getString(R.string.game_spend_missing_unlock, context.getString(R.string.game_levels_other, "3"))
        compose.onNodeWithText(missing).assertExists()
    }

    @Test
    fun `le niveau du joueur ne se lit qu'une fois`() {
        showDoor(level = 3)

        compose.onAllNodesWithText("3", substring = true).fetchSemanticsNodes().let { nodes ->
            assertThat(nodes).hasSize(1)
        }
    }
}
