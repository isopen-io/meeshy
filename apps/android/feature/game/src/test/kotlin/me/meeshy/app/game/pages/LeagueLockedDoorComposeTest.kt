package me.meeshy.app.game.pages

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

/** La porte fermée de la joute, à l'iso d'iOS `GameLeagueMineView` : ce qu'il y a derrière, puis la rangée du seuil (#22789). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class LeagueLockedDoorComposeTest {

    @get:Rule val compose = createComposeRule()

    private val context: Context = ApplicationProvider.getApplicationContext()

    private fun showDoor(record: Int) {
        compose.setContent { MeeshyTheme { Column { LeagueLockedDoor(record = record) } } }
    }

    @Test
    fun `la porte dit ce qu'il y a derriere la joute`() {
        showDoor(record = 4)

        compose.onNodeWithText(context.getString(R.string.game2_league_locked_what)).assertExists()
    }

    @Test
    fun `la rangee du seuil dit le plus haut niveau atteint, le requis et ce qui manque`() {
        showDoor(record = 4)

        compose.onNodeWithTag(LEAGUE_REQUIREMENT_TAG).assertExists()
        compose.onNodeWithText("${context.getString(R.string.game_concept_fact_record)} 4").assertExists()
        compose.onNodeWithText("${context.getString(R.string.game_concept_fact_required)} 10").assertExists()
        val missing = context.getString(R.string.game_spend_missing_unlock, context.getString(R.string.game_levels_other, "6"))
        compose.onNodeWithText(missing).assertExists()
    }

    @Test
    fun `le niveau du joueur ne se lit qu'une fois`() {
        showDoor(record = 3)

        assertThat(compose.onAllNodesWithText("3", substring = true).fetchSemanticsNodes()).hasSize(1)
    }
}
