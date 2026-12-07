package me.meeshy.app.contacts.circles

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.relation.SharedLocationCircle
import me.meeshy.sdk.model.relation.SharedLocationPin
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * La fiche de N'IMPORTE QUELLE personne touchée sur la carte unifiée porte les actions que l'application fournit
 * (#22546) — plus seulement celle du profil d'origine.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "fr-w411dp-h891dp")
class PersonCardActionsTest {
    @get:Rule
    val compose = createComposeRule()

    private val now = 1_800_000_000_000L

    private fun pin(userId: String) = SharedLocationPin(
        userId = userId,
        point = GeoPoint(48.8530, 2.3690),
        radiusMeters = 300.0,
        precision = SharedLocationPrecision.NEIGHBORHOOD,
        circle = SharedLocationCircle.CLOSE,
        name = "Léo Marchetti",
        initials = "LM",
        deadlineMillis = now + 3_600_000L,
    )

    private fun show(pin: SharedLocationPin, host: LocationMapActions?, written: MutableList<String>, closed: MutableList<Unit>) {
        val provider: LocationMapPersonActions = { touched, close ->
            LocationMapActions(
                onWrite = { close(); written += touched.userId },
                onCall = {},
                talkie = { _ -> Text("Talkie") },
            )
        }
        compose.setContent {
            MeeshyTheme(darkTheme = true) {
                CompositionLocalProvider(LocalLocationMapPersonActions provides provider) {
                    Box(Modifier.width(411.dp)) {
                        PersonLocationCard(
                            pin = pin,
                            updatedAtMillis = now,
                            own = null,
                            actions = personCardActions(pin, host) { closed += Unit },
                            onDirections = {},
                            onAuthorizeLocation = null,
                            nowMillis = now,
                        )
                    }
                }
            }
        }
    }

    @Test
    fun `une personne touchee qui n est pas celle du profil a Appeler, Ecrire et Talkie`() {
        val written = mutableListOf<String>()
        val closed = mutableListOf<Unit>()
        show(pin("u9"), host = null, written, closed)

        compose.onNodeWithText("Appeler", useUnmergedTree = true).assertExists()
        compose.onNodeWithText("Talkie", useUnmergedTree = true).assertExists()
        compose.onNodeWithText("Écrire", useUnmergedTree = true).performClick()

        assertThat(written).containsExactly("u9")
        assertThat(closed).hasSize(1)
    }

    @Test
    fun `la regle du profil d origine retire Ecrire et Appeler mais garde la tuile Talkie`() {
        show(pin("u2"), host = LocationMapActions(onShareMine = {}), mutableListOf(), mutableListOf())

        assertThat(compose.onAllNodesWithText("Écrire", useUnmergedTree = true).fetchSemanticsNodes()).isEmpty()
        assertThat(compose.onAllNodesWithText("Appeler", useUnmergedTree = true).fetchSemanticsNodes()).isEmpty()
        compose.onNodeWithText("Talkie", useUnmergedTree = true).assertExists()
    }

    @Test
    fun `sans application qui fournit, la fiche n offre aucune action`() {
        compose.setContent {
            MeeshyTheme(darkTheme = true) {
                PersonLocationCard(
                    pin = pin("u9"),
                    updatedAtMillis = now,
                    own = null,
                    actions = personCardActions(pin("u9"), host = null) {},
                    onDirections = {},
                    onAuthorizeLocation = null,
                    nowMillis = now,
                )
            }
        }

        assertThat(compose.onAllNodesWithText("Écrire", useUnmergedTree = true).fetchSemanticsNodes()).isEmpty()
    }
}
