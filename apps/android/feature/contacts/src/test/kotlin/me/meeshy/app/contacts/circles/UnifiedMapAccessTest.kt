package me.meeshy.app.contacts.circles

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.relation.SharedLocationCircle
import me.meeshy.sdk.model.relation.SharedLocationPin
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import me.meeshy.sdk.model.relation.UnifiedMapFocus
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * LA CARTE UNIFIÉE À TALKBACK ET SOUS LE DOIGT (#22683), iso #22642 (iOS) : le rail dit la phrase complète de chaque
 * personne, la fiche offre ses actions en actions d'accessibilité, et tirer la rangée suit le doigt puis revient avant les
 * trois quarts de sa course.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "fr-w411dp-h891dp")
class UnifiedMapAccessTest {
    @get:Rule
    val compose = createComposeRule()

    private val now = 1_800_000_000_000L
    private val minute = 60_000L
    private val me = GeoPoint(48.8566, 2.3522)

    private fun pin(id: String = "u2", name: String = "Léo Marchetti") = SharedLocationPin(
        userId = id,
        point = GeoPoint(48.8530, 2.3690),
        radiusMeters = 300.0,
        precision = SharedLocationPrecision.NEIGHBORHOOD,
        circle = SharedLocationCircle.CLOSE,
        name = name,
        initials = "LM",
        deadlineMillis = now + 42 * minute,
    )

    @Test
    fun `le rail dit la phrase complete de chaque personne - nom, cercle, distance`() {
        val pins = listOf(pin())
        compose.setContent {
            MeeshyTheme {
                UnifiedMapChrome(
                    publications = MapPublicationsState(),
                    plan = LocationMapStagePlan.of(pins, focusUserId = null, selectedId = null, focus = UnifiedMapFocus.FRIENDS, own = me),
                    endInset = 0.dp,
                    pins = pins,
                    ended = emptyList(),
                    asked = emptySet(),
                    isLayered = false,
                    isLocationRefused = false,
                    banners = emptyList(),
                    viewers = null,
                    onClose = {},
                    onToggleKind = {},
                    onCycleMode = {},
                    onLayers = {},
                    onLocate = {},
                    onExpandRail = {},
                    onMe = {},
                    onPerson = {},
                    onReask = {},
                    onRetry = {},
                    onViewers = {},
                    spoken = PeopleSpokenInputs(updatedAt = mapOf("u2" to now - 2 * minute), own = me, nowMillis = now),
                )
            }
        }

        compose.onNodeWithContentDescription("Léo Marchetti, Proche", substring = true, useUnmergedTree = true).assertExists()
        compose.onNodeWithContentDescription("de moi", substring = true, useUnmergedTree = true).assertExists()
    }

    @Test
    fun `la fiche offre Appeler, Ecrire, Itineraire et Partager la mienne en actions de TalkBack`() {
        compose.setContent {
            MeeshyTheme {
                PersonLocationCard(
                    pin = pin(),
                    updatedAtMillis = now - 30_000L,
                    own = me,
                    actions = LocationMapActions(onShareMine = {}, onWrite = {}, onCall = {}),
                    onDirections = {},
                    onAuthorizeLocation = {},
                    nowMillis = now,
                )
            }
        }

        val actions = compose.onNodeWithTag(PersonCardTags.SPOKEN).fetchSemanticsNode().config[SemanticsActions.CustomActions]
        assertThat(actions.map { it.label }).containsExactly("Appeler", "Écrire", "Itinéraire", "Partager la mienne").inOrder()
    }

    private fun showRow(onDismiss: () -> Unit) {
        compose.setContent {
            MeeshyTheme {
                PersonCardRow(people = listOf(pin()), selectedId = "u2", onSettle = {}, onDismiss = onDismiss) {
                    Box(Modifier.size(300.dp, 160.dp)) { Text(it.name.orEmpty()) }
                }
            }
        }
    }

    @Test
    fun `tirer la rangee moins des trois quarts de sa course la ramene, sans desélectionner`() {
        var dismissed = 0
        showRow { dismissed++ }

        compose.onNodeWithTag(PersonCardTags.ROW).performTouchInput { swipeDown(startY = centerY, endY = centerY + 40.dp.toPx()) }
        compose.waitForIdle()

        assertThat(dismissed).isEqualTo(0)
    }

    @Test
    fun `tirer la rangee au-dela des trois quarts desélectionne la personne`() {
        var dismissed = 0
        showRow { dismissed++ }

        compose.onNodeWithTag(PersonCardTags.ROW).performTouchInput { swipeDown(startY = centerY, endY = centerY + 120.dp.toPx()) }
        compose.waitForIdle()

        assertThat(dismissed).isEqualTo(1)
    }
}
