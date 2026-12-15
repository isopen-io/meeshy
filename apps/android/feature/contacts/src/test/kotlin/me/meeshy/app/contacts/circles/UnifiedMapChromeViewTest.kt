package me.meeshy.app.contacts.circles

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.click
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.relation.UnifiedMapChromePart
import me.meeshy.sdk.model.relation.UnifiedMapPlaceLevel
import me.meeshy.sdk.model.relation.UnifiedMapPlaceTitle
import me.meeshy.sdk.model.relation.UnifiedMapSituation
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Le titre imprimé et les pièces du chrome (#24074) : ce qui se lit, ce qui prend le doigt, ce qui garde sa place. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "fr-w411dp-h891dp")
class UnifiedMapChromeViewTest {
    @get:Rule
    val compose = createComposeRule()

    private val piece = "piece"
    private val slot = "slot"

    private fun showPiece(part: UnifiedMapChromePart, situation: UnifiedMapSituation, isMoving: Boolean, onTap: () -> Unit = {}) {
        compose.setContent {
            MeeshyTheme {
                MapChromePiece(part, UnifiedMapChromeScene(situation) { isMoving }, Modifier.testTag(slot)) {
                    Box(Modifier.size(80.dp).clickable(onClick = onTap).testTag(piece))
                }
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `le titre de lieu se lit comme l'en-tete de la carte`() {
        compose.setContent {
            MeeshyTheme { UnifiedMapPlaceTitleView(UnifiedMapPlaceTitle(UnifiedMapPlaceLevel.CITY, "Paris"), isOverImagery = false) }
        }

        val title = compose.onNodeWithTag(MAP_PLACE_TITLE_TAG)
        title.assertTextEquals("Paris")
        assertThat(title.fetchSemanticsNode().config.getOrNull(SemanticsProperties.Heading)).isNotNull()
    }

    @Test
    fun `le titre ne prend aucun toucher - la carte dessous le recoit`() {
        var taps = 0
        compose.setContent {
            MeeshyTheme {
                Box(Modifier.size(300.dp, 60.dp).clickable { taps++ }.testTag(slot)) {
                    UnifiedMapPlaceTitleView(UnifiedMapPlaceTitle(UnifiedMapPlaceLevel.CITY, "Paris"), isOverImagery = true)
                }
            }
        }

        compose.onNodeWithTag(slot).performTouchInput { click(center) }
        compose.waitForIdle()

        assertThat(taps).isEqualTo(1)
    }

    @Test
    fun `sans nom connu, aucun titre ne se pose`() {
        compose.setContent { MeeshyTheme { UnifiedMapPlaceTitleView(null, isOverImagery = false) } }

        assertThat(compose.onAllNodesWithTag(MAP_PLACE_TITLE_TAG).fetchSemanticsNodes()).isEmpty()
    }

    @Test
    fun `au repos, la piece se montre et repond au doigt`() {
        var taps = 0
        showPiece(UnifiedMapChromePart.RAIL, UnifiedMapSituation.REST, isMoving = false) { taps++ }

        compose.onNodeWithTag(slot).performTouchInput { click(center) }
        compose.waitForIdle()

        assertThat(taps).isEqualTo(1)
        compose.onNodeWithTag(piece).assertExists()
    }

    @Test
    fun `pendant le geste, la piece garde sa place, ne prend plus le doigt et se tait`() {
        var taps = 0
        showPiece(UnifiedMapChromePart.RAIL, UnifiedMapSituation.REST, isMoving = true) { taps++ }

        compose.onNodeWithTag(slot, useUnmergedTree = true).assertHeightIsEqualTo(80.dp)
        compose.onNodeWithTag(slot, useUnmergedTree = true).performTouchInput { click(center) }
        compose.waitForIdle()

        assertThat(taps).isEqualTo(0)
        assertThat(compose.onAllNodesWithTag(piece, useUnmergedTree = true).fetchSemanticsNodes()).isEmpty()
    }

    @Test
    fun `une piece que la situation rend inutile ne se monte pas`() {
        showPiece(UnifiedMapChromePart.RAIL, UnifiedMapSituation.PERSON_CARD, isMoving = false)

        assertThat(compose.onAllNodesWithTag(slot, useUnmergedTree = true).fetchSemanticsNodes()).isEmpty()
    }

    @Test
    fun `la fin du geste rend la piece au doigt`() {
        val moving = mutableStateOf(true)
        var taps = 0
        compose.setContent {
            MeeshyTheme {
                MapChromePiece(UnifiedMapChromePart.MODE_BUTTON, UnifiedMapChromeScene(UnifiedMapSituation.REST) { moving.value }, Modifier.testTag(slot)) {
                    Box(Modifier.size(80.dp).clickable { taps++ })
                }
            }
        }
        compose.onNodeWithTag(slot, useUnmergedTree = true).performTouchInput { click(center) }
        compose.waitForIdle()
        assertThat(taps).isEqualTo(0)

        moving.value = false
        compose.waitForIdle()
        compose.onNodeWithTag(slot, useUnmergedTree = true).performTouchInput { click(center) }
        compose.waitForIdle()

        assertThat(taps).isEqualTo(1)
    }
}
