package me.meeshy.app.contacts.circles

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.relation.SharedLocationArrival
import me.meeshy.sdk.model.relation.SharedLocationCircle
import me.meeshy.sdk.model.relation.SharedLocationMotion
import me.meeshy.sdk.model.relation.SharedLocationPin
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import me.meeshy.sdk.model.relation.UnifiedMapCardVitals
import me.meeshy.sdk.model.UserPresence
import me.meeshy.sdk.model.dailyactivity.DailyActivityContract
import me.meeshy.sdk.model.dailyactivity.DailyActivityState
import me.meeshy.sdk.model.unwell.UnwellState
import java.time.Instant
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * La fiche d'une personne sur la carte, iso iOS (#22517, épurée #24046) : l'en-tête (avatar, nom, âge de la position, ⋯),
 * puis la distance nue qui lance l'itinéraire, puis les signaux, puis Appeler · Écrire · Talkie · Bring ; « Partager la
 * mienne » derrière ⋯. Le cercle et la précision ne s'écrivent plus : la voix les garde.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "fr-w411dp-h891dp")
class PersonLocationCardTest {
    @get:Rule
    val compose = createComposeRule()

    private val now = 1_800_000_000_000L
    private val minute = 60_000L

    private fun pin(circle: SharedLocationCircle? = SharedLocationCircle.CLOSE, arrival: SharedLocationArrival? = null) = SharedLocationPin(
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
        arrival = arrival,
        arrivalUpdatedAtMillis = now - 30_000L,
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
        onDirections: (PersonDirections) -> Unit = {},
        onAuthorize: (() -> Unit)? = {},
        circle: SharedLocationCircle? = SharedLocationCircle.CLOSE,
        updatedAtMillis: Long? = now - 30_000L,
        arrival: SharedLocationArrival? = null,
        nowMillis: Long = now,
        vitals: UnifiedMapCardVitals = UnifiedMapCardVitals(),
    ) {
        compose.setContent {
            Frame {
                PersonLocationCard(
                    pin = pin(circle, arrival),
                    updatedAtMillis = updatedAtMillis,
                    own = own,
                    actions = actions,
                    onDirections = onDirections,
                    onAuthorizeLocation = onAuthorize,
                    nowMillis = nowMillis,
                    vitals = vitals,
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
    fun `l en-tete porte le nom et le menu`() {
        show()

        compose.onNodeWithText("Léo Marchetti").assertIsDisplayed()
        compose.onNodeWithTag(PersonCardTags.MORE).assertExists()
    }

    private fun spoken(): String =
        compose.onNodeWithTag(PersonCardTags.SPOKEN).fetchSemanticsNode().config.getOrNull(SemanticsProperties.ContentDescription).orEmpty().joinToString()

    @Test
    fun `la fiche n ecrit plus le cercle - l avatar le porte, la voix le garde (#24046)`() {
        show()

        assertThat(compose.onAllNodesWithText("Proche", substring = true, useUnmergedTree = true).fetchSemanticsNodes()).isEmpty()
        assertThat(spoken()).contains("Léo Marchetti, Proche")
    }

    @Test
    fun `sous le nom, l age seul - a l instant (#24046)`() {
        show()

        compose.onNodeWithTag(PersonCardTags.AGE, useUnmergedTree = true).assertTextEquals("à l'instant")
    }

    @Test
    fun `sous le nom, l age seul - il y a 11 min, sans precision ni Position en direct (#24046)`() {
        show(updatedAtMillis = now - 11 * minute)

        compose.onNodeWithTag(PersonCardTags.AGE, useUnmergedTree = true).assertTextEquals("il y a 11 min")
        listOf("quartier", "Position en direct", "ise à jour").forEach { word ->
            assertThat(compose.onAllNodesWithText(word, substring = true, ignoreCase = true, useUnmergedTree = true).fetchSemanticsNodes()).isEmpty()
        }
    }

    @Test
    fun `la precision servie reste dite a la voix, avec l age (#24046)`() {
        show(updatedAtMillis = now - 11 * minute)

        assertThat(spoken()).contains("Au quartier près · il y a 11 min")
    }

    @Test
    fun `une position servie sans heure ne dit aucun age (#24046)`() {
        show(updatedAtMillis = null)

        compose.onNodeWithTag(PersonCardTags.AGE, useUnmergedTree = true).assertDoesNotExist()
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
    fun `Partager la mienne vit derriere le menu, et l itineraire n y est plus quand la distance le lance (#24046)`() {
        show()

        assertThat(compose.onAllNodesWithText("Itinéraire").fetchSemanticsNodes()).isEmpty()
        assertThat(compose.onAllNodesWithText("Partager la mienne").fetchSemanticsNodes()).isEmpty()

        compose.onNodeWithTag(PersonCardTags.MORE).performClick()
        compose.onNodeWithTag(PersonCardTags.more(PersonCardMore.SHARE_MINE)).assertExists()
        compose.onNodeWithTag(PersonCardTags.more(PersonCardMore.DIRECTIONS)).assertDoesNotExist()
    }

    @Test
    fun `la distance est nue - ni de moi, ni Environ - derriere son icone (#24046)`() {
        show()

        compose.onNodeWithTag(PersonCardTags.DISTANCE).assertTextEquals("1 km")
        listOf("de moi", "Environ").forEach { word ->
            assertThat(compose.onAllNodesWithText(word, substring = true, useUnmergedTree = true).fetchSemanticsNodes()).isEmpty()
        }
    }

    @Test
    fun `toucher la distance lance l itineraire vers la position servie (#24046)`() {
        var directions: PersonDirections? = null
        show(onDirections = { directions = it })

        compose.onNodeWithTag(PersonCardTags.DISTANCE).assertHasClickAction().performClick()

        assertThat(directions).isEqualTo(
            PersonDirections(
                geoUri = "geo:48.853,2.369?q=48.853,2.369",
                webUrl = "https://www.google.com/maps/dir/?api=1&destination=48.853,2.369",
            ),
        )
    }

    @Test
    fun `la ligne de distance est un bouton de 48 dp qui dit Itineraire et la distance a la voix (#24046)`() {
        show()

        val line = compose.onNodeWithTag(PersonCardTags.DISTANCE)
        line.assertHeightIsAtLeast(48.dp)
        val config = line.fetchSemanticsNode().config
        assertThat(config.getOrNull(SemanticsProperties.Role)).isEqualTo(androidx.compose.ui.semantics.Role.Button)
        val said = config.getOrNull(SemanticsProperties.ContentDescription).orEmpty().joinToString()
        assertThat(said).startsWith("Itinéraire, ")
        assertThat(said).contains("km de moi")
    }

    @Test
    fun `sans ma position, l itineraire reste derriere le menu (#24046)`() {
        var directions: PersonDirections? = null
        show(own = null, onDirections = { directions = it })

        compose.onNodeWithTag(PersonCardTags.MORE).performClick()
        compose.onNodeWithTag(PersonCardTags.more(PersonCardMore.DIRECTIONS)).performClick()

        assertThat(directions?.geoUri).isEqualTo("geo:48.853,2.369?q=48.853,2.369")
    }

    @Test
    fun `sans rien a ouvrir, le menu est absent (#24046)`() {
        show(actions = LocationMapActions(onWrite = {}))

        compose.onNodeWithTag(PersonCardTags.MORE).assertDoesNotExist()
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

    @Test
    fun `l heure d arrivee servie se lit en pastille et a la voix (#24710)`() {
        show(arrival = SharedLocationArrival(arrivesAtMillis = now + 12 * minute - 1L, remainingMeters = 850))

        compose.onNodeWithTag(PersonCardTags.ARRIVAL, useUnmergedTree = true).assertExists()
        compose.onNodeWithText("12 min", useUnmergedTree = true).assertExists()
        assertThat(spoken()).contains("Arrive dans 12 min · 850 m")
    }

    @Test
    fun `une heure d arrivee passee se dit Arrive, jamais un temps negatif (#24710)`() {
        show(arrival = SharedLocationArrival(arrivesAtMillis = now - minute, remainingMeters = 30))

        compose.onNodeWithText("Arrive", useUnmergedTree = true).assertExists()
        assertThat(spoken()).contains("Arrive · 30 m")
    }

    @Test
    fun `une position de cinq minutes ne dit plus son heure d arrivee (#24710)`() {
        show(arrival = SharedLocationArrival(arrivesAtMillis = now + 60 * minute, remainingMeters = 9_000), nowMillis = now + 5 * minute)

        assertThat(compose.onAllNodesWithTag(PersonCardTags.ARRIVAL, useUnmergedTree = true).fetchSemanticsNodes()).isEmpty()
        assertThat(spoken()).doesNotContain("Arrive")
    }

    private fun steps(count: Int) = DailyActivityState(
        userId = "u2",
        day = "2027-01-15",
        steps = count,
        distanceMeters = null,
        updatedAtMillis = now,
        expiresAtMillis = now + DailyActivityContract.GRACE_AFTER_MIDNIGHT_MS + 60 * minute,
    )

    private val lived = UnifiedMapCardVitals(
        unwell = UnwellState("u2", sinceMillis = now - 30 * minute, expiresAtMillis = now + 60 * minute),
        activity = steps(6_400),
        presence = UserPresence(isOnline = false, lastActiveAt = Instant.ofEpochMilli(now - 12 * minute).toString()),
    )

    @Test
    fun `un Sang servi dit son malaise, ses pas et sa derniere presence sous l age, la voix en phrases entieres (#25270)`() {
        show(circle = SharedLocationCircle.BLOOD, vitals = lived)

        compose.onNodeWithTag(PersonCardTags.VITALS, useUnmergedTree = true).assertExists()
        assertThat(top(PersonCardTags.VITALS)).isGreaterThan(top(PersonCardTags.AGE))
        assertThat(spoken()).contains("Ne se sent pas bien depuis")
        assertThat(spoken()).contains("pas aujourd'hui")
        assertThat(spoken()).contains("Vu il y a 12 min")
    }

    @Test
    fun `le malaise vient avant les pas dans la voix, comme sur la ligne (#25270)`() {
        show(circle = SharedLocationCircle.BLOOD, vitals = lived)

        val said = spoken()
        assertThat(said.indexOf("Ne se sent pas bien")).isLessThan(said.indexOf("pas aujourd'hui"))
    }

    @Test
    fun `un cercle qui ne l ouvre pas tait le malaise et les pas, meme servis (#25270)`() {
        show(circle = SharedLocationCircle.FRIEND, vitals = lived.copy(presence = null))

        compose.onNodeWithTag(PersonCardTags.VITALS, useUnmergedTree = true).assertDoesNotExist()
        assertThat(spoken()).doesNotContain("Ne se sent pas bien")
    }

    @Test
    fun `sans rien de servi, la ligne des signaux ne se monte pas (#25270)`() {
        show()

        compose.onNodeWithTag(PersonCardTags.VITALS, useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `Tu vas bien et Dispo pour un appel vivent derriere le menu et partent d un toucher (#25270)`() {
        var wellbeing = 0
        var call = 0
        show(actions = everything.copy(onAskWellbeing = { wellbeing++ }, onAskCall = { call++ }))

        compose.onNodeWithTag(PersonCardTags.MORE).performClick()
        compose.onNodeWithText("Tu vas bien ?", useUnmergedTree = true).assertExists()
        compose.onNodeWithTag(PersonCardTags.more(PersonCardMore.ASK_WELLBEING)).performClick()
        compose.onNodeWithTag(PersonCardTags.MORE).performClick()
        compose.onNodeWithTag(PersonCardTags.more(PersonCardMore.ASK_CALL)).performClick()

        assertThat(wellbeing).isEqualTo(1)
        assertThat(call).isEqualTo(1)
    }

    @Test
    fun `une demande que l application n offre pas est absente du menu (#25270)`() {
        show()

        compose.onNodeWithTag(PersonCardTags.MORE).performClick()

        compose.onNodeWithTag(PersonCardTags.more(PersonCardMore.ASK_WELLBEING)).assertDoesNotExist()
        compose.onNodeWithTag(PersonCardTags.more(PersonCardMore.ASK_CALL)).assertDoesNotExist()
    }
}

