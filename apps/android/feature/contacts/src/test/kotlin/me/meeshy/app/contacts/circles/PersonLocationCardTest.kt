package me.meeshy.app.contacts.circles

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.relation.SharedLocationCircle
import me.meeshy.sdk.model.relation.SharedLocationMotion
import me.meeshy.sdk.model.relation.SharedLocationPin
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * La fiche d'une personne sur la carte, iso iOS (#22517) : l'en-tête (avatar, nom, cercle, ⋯), puis la distance, puis les
 * signaux, puis Appeler · Écrire · Talkie · Bring ; Itinéraire et « Partager la mienne » derrière ⋯.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "fr-w411dp-h891dp")
class PersonLocationCardTest {
    @get:Rule
    val compose = createComposeRule()

    private val now = 1_800_000_000_000L
    private val minute = 60_000L

    private fun pin(circle: SharedLocationCircle? = SharedLocationCircle.CLOSE) = SharedLocationPin(
        userId = "u2",
        point = GeoPoint(48.8530, 2.3690),
        radiusMeters = 300.0,
        precision = SharedLocationPrecision.NEIGHBORHOOD,
        circle = circle,
        name = "Léo Marchetti",
        initials = "LM",
        deadlineMillis = now + 42 * minute,
        motion = SharedLocationMotion.WALKING,
        motionUntilMillis = now + 5 * minute,
    )

    private val talkieTitle = "Talkie"
    private val bringTitle = "Bring"
    private val everything = LocationMapActions(
        onShareMine = {},
        onWrite = {},
        onCall = {},
        talkie = { _ -> androidx.compose.material3.Text(talkieTitle) },
        bring = { _ -> androidx.compose.material3.Text(bringTitle) },
    )

    private fun show(
        actions: LocationMapActions = everything,
        own: GeoPoint? = GeoPoint(48.8566, 2.3522),
        onDirections: (String) -> Unit = {},
        onAuthorize: (() -> Unit)? = {},
        circle: SharedLocationCircle? = SharedLocationCircle.CLOSE,
    ) {
        compose.setContent {
            Frame {
                PersonLocationCard(
                    pin = pin(circle),
                    updatedAtMillis = now - 30_000L,
                    own = own,
                    actions = actions,
                    onDirections = onDirections,
                    onAuthorizeLocation = onAuthorize,
                    nowMillis = now,
                )
            }
        }
    }

    @Composable
    private fun Frame(content: @Composable () -> Unit) {
        MeeshyTheme(darkTheme = true) {
            Box(Modifier.width(411.dp).background(MeeshyTheme.tokens.backgroundPrimary).padding(16.dp)) { content() }
        }
    }

    private fun top(tag: String) = compose.onNodeWithTag(tag, useUnmergedTree = true).getUnclippedBoundsInRoot().top

    @Test
    fun `les sections suivent l ordre d iOS - en-tete, distance, signaux, actions`() {
        show()

        val order = listOf(PersonCardTags.HEADER, PersonCardTags.DISTANCE, PersonCardTags.SIGNALS, PersonCardTags.ACTIONS).map(::top)
        assertThat(order).isInOrder()
    }

    @Test
    fun `l en-tete porte le nom, le cercle et le menu`() {
        show()

        compose.onNodeWithText("Léo Marchetti").assertIsDisplayed()
        compose.onNodeWithTag(PersonCardTags.CIRCLE, useUnmergedTree = true).assertExists()
        compose.onNodeWithTag(PersonCardTags.MORE).assertExists()
    }

    @Test
    fun `sans cercle servi, aucune pastille de cercle`() {
        show(circle = null)

        compose.onNodeWithTag(PersonCardTags.CIRCLE, useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `sous le pouce, Appeler vient avant Ecrire, puis Talkie et Bring`() {
        show()

        val lefts = listOf("Appeler", "Écrire", talkieTitle, bringTitle).map {
            compose.onNodeWithText(it, useUnmergedTree = true).getUnclippedBoundsInRoot().left
        }
        assertThat(lefts).isInStrictOrder()
    }

    @Test
    fun `Itineraire et Partager la mienne vivent derriere le menu, jamais sous le pouce`() {
        var directions: String? = null
        show(onDirections = { directions = it })

        assertThat(compose.onAllNodesWithText("Itinéraire").fetchSemanticsNodes()).isEmpty()
        assertThat(compose.onAllNodesWithText("Partager la mienne").fetchSemanticsNodes()).isEmpty()

        compose.onNodeWithTag(PersonCardTags.MORE).performClick()
        compose.onNodeWithTag(PersonCardTags.more(PersonCardMore.SHARE_MINE)).assertExists()
        compose.onNodeWithTag(PersonCardTags.more(PersonCardMore.DIRECTIONS)).performClick()

        assertThat(directions).isEqualTo("geo:48.853,2.369?q=48.853,2.369")
    }

    @Test
    fun `la distance a moi se dit, approximative pour une position floue`() {
        show()

        compose.onNodeWithText("Environ", substring = true).assertExists()
        compose.onNodeWithText("km de moi", substring = true).assertExists()
    }

    @Test
    fun `sans ma position, la distance invite a l autoriser`() {
        var asked = 0
        show(own = null, onAuthorize = { asked++ })

        compose.onNodeWithTag(PersonCardTags.AUTHORIZE).performClick()

        assertThat(asked).isEqualTo(1)
        compose.onNodeWithTag(PersonCardTags.DISTANCE).assertDoesNotExist()
    }

    @Test
    fun `les signaux disent le deplacement et le temps de partage restant`() {
        show()

        compose.onNodeWithText("encore 42 min", useUnmergedTree = true).assertExists()
    }

    @Test
    fun `Demander a prolonger vit derriere le menu (#22569)`() {
        var extended = 0
        show(actions = everything.copy(onAskExtend = { extended++ }))

        compose.onNodeWithTag(PersonCardTags.MORE).performClick()
        compose.onNodeWithTag(PersonCardTags.more(PersonCardMore.ASK_EXTEND)).performClick()

        assertThat(extended).isEqualTo(1)
    }

    @Test
    fun `une fois partie, la demande dit Demande et ne repart pas (#22569)`() {
        show(actions = everything.copy(onAskExtend = {}, hasAskedExtend = true))

        compose.onNodeWithTag(PersonCardTags.MORE).performClick()

        compose.onNodeWithTag(PersonCardTags.more(PersonCardMore.ASK_EXTEND)).assertIsNotEnabled()
        compose.onNodeWithText("Demandé", useUnmergedTree = true).assertExists()
    }
}
