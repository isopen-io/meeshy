package me.meeshy.app.contacts.circles

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.relation.SharedLocationCircle
import me.meeshy.sdk.model.relation.UnifiedMapDistance
import me.meeshy.sdk.model.relation.UnifiedMapZonePersonRow
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Les rangées de personnes d'une zone (#24046, iso `UnifiedMapPublicationCopy.distances`) : sous le nom, la distance à
 * moi, nue ; sans ma position, celle à la zone. Ni « de moi » écrit, ni niveau de cercle ; la voix garde la phrase.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "fr-w411dp-h891dp")
class ZonePeopleTest {
    @get:Rule
    val compose = createComposeRule()

    private fun row(fromMe: UnifiedMapDistance, fromZone: UnifiedMapDistance = UnifiedMapDistance.Exact(400.0, walkingMinutes = 5)) =
        UnifiedMapZonePersonRow(
            userId = "u2",
            name = "Awa Diallo",
            initials = "AD",
            avatarUrl = null,
            ring = null,
            circle = SharedLocationCircle.CLOSE,
            fromZone = fromZone,
            fromMe = fromMe,
        )

    private fun show(row: UnifiedMapZonePersonRow, onPick: (String) -> Unit = {}) {
        compose.setContent { MeeshyTheme { ZonePeople(rows = listOf(row), onPickPerson = onPick) } }
    }

    private fun written(word: String) = compose.onAllNodesWithText(word, substring = true, useUnmergedTree = true).fetchSemanticsNodes()

    @Test
    fun `sous le nom, la distance a moi est nue - ni de moi, ni la zone, ni le cercle`() {
        show(row(fromMe = UnifiedMapDistance.Exact(850.0, walkingMinutes = 11)))

        compose.onNodeWithText("850 m", useUnmergedTree = true).assertExists()
        listOf("de moi", "de la zone", "Proche").forEach { assertThat(written(it)).isEmpty() }
    }

    @Test
    fun `une distance arrondie a sa maille se montre sans Environ`() {
        show(row(fromMe = UnifiedMapDistance.Approximate(10_000.0)))

        compose.onNodeWithText("10 km", useUnmergedTree = true).assertExists()
        assertThat(written("nviron")).isEmpty()
    }

    @Test
    fun `la voix garde la phrase - le nom, puis la distance de moi`() {
        show(row(fromMe = UnifiedMapDistance.Approximate(10_000.0)))

        compose.onNodeWithContentDescription("Awa Diallo, Environ 10 km de moi").assertExists()
    }

    @Test
    fun `sans ma position, la rangee dit la distance a la zone`() {
        show(row(fromMe = UnifiedMapDistance.Unknown))

        compose.onNodeWithText("à 400 m de la zone", useUnmergedTree = true).assertExists()
        compose.onNodeWithContentDescription("Awa Diallo, à 400 m de la zone").assertExists()
    }

    @Test
    fun `toucher la rangee choisit la personne`() {
        var picked: String? = null
        show(row(fromMe = UnifiedMapDistance.Exact(850.0, walkingMinutes = 11))) { picked = it }

        compose.onNodeWithContentDescription("Awa Diallo, 850 m de moi").performClick()

        assertThat(picked).isEqualTo("u2")
    }
}
