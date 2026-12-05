package me.meeshy.app.game.pages

import android.content.Context
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import java.io.File
import me.meeshy.feature.game.R
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * « Comment ça marche » d'une page dédiée (#22070, iOS #22056, web #22003) : chaque page du Jeu montre l'instant, puis,
 * après son contenu, la même porte que la fiche d'un concept, qui ouvre le carnet à l'entrée de son concept.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class GameRulesDoorTest {

    @get:Rule val compose = createComposeRule()

    private val context: Context get() = ApplicationProvider.getApplicationContext()

    private fun source(path: String): String = File("src/main/kotlin/me/meeshy/app/game/$path").readText()

    @Test
    fun `the door says how it works, is a 44 dp target and opens the rules`() {
        var opened = 0
        compose.setContent { MeeshyTheme { GameRulesDoor(onOpen = { opened++ }) } }

        compose.onNodeWithTag(GAME_RULES_DOOR_TAG).assertHasClickAction().assertHeightIsAtLeast(44.dp)
        compose.onNodeWithText(context.getString(R.string.game_door_rules)).performClick()

        compose.runOnIdle { assertThat(opened).isEqualTo(1) }
    }

    @Test
    fun `the first page, the concept sheet and every dedicated page use the same door`() {
        listOf(
            "progression/ProgressionScreen.kt",
            "progression/ProgressionConceptScreen.kt",
            "progression/ProgressionSectionScreen.kt",
            "pages/GamePageHost.kt",
            "pages/LeagueScreen.kt",
        ).forEach { path -> assertThat(source(path)).contains("GameRulesDoor(onOpen = ") }
        assertThat(source("progression/ProgressionScreen.kt")).doesNotContain("title = stringResource(R.string.game_door_rules)")
    }

    @Test
    fun `each dedicated page hands its door to its host`() {
        listOf("SeasonScreen", "ShowcaseScreen", "AtlasScreen", "PrestigeScreen", "GameSettingsScreen").forEach { screen ->
            val text = source("pages/$screen.kt")
            assertThat(text).contains("onOpenRules: (() -> Unit)? = null")
            assertThat(text).contains("onOpenRules = onOpenRules")
        }
    }

    @Test
    fun `the door follows the content, never a skeleton nor an unavailable page`() {
        val host = source("pages/GamePageHost.kt")
        val content = host.indexOf("content(game)")
        val door = host.indexOf("GameRulesDoor(onOpen = ")
        val unavailable = host.indexOf("R.string.game2_unavailable")
        assertThat(content).isAtLeast(0)
        assertThat(door).isGreaterThan(content)
        assertThat(unavailable).isGreaterThan(door)

        val section = source("progression/ProgressionSectionScreen.kt")
        assertThat(section.indexOf("GameRulesDoor(onOpen = ")).isGreaterThan(section.indexOf("if (snapshot != null)"))

        val league = source("pages/LeagueScreen.kt")
        assertThat(league.indexOf("rulesDoor(onOpenRules)")).isGreaterThan(league.indexOf("return@GameListPageScaffold"))
    }
}
