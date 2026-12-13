package me.meeshy.app.profile

import androidx.compose.runtime.Composable
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import me.meeshy.app.contacts.circles.PersonCardTile
import me.meeshy.sdk.model.relation.BringAvailability
import me.meeshy.sdk.model.relation.BringSent
import me.meeshy.sdk.model.relation.RelationPersonSettings
import me.meeshy.sdk.model.relation.RelationReceptionSetting
import me.meeshy.sdk.model.relation.RelationShareGrant
import me.meeshy.sdk.model.relation.RelationSubscription
import me.meeshy.sdk.relation.BringGateway
import me.meeshy.sdk.relation.BringSendOutcome
import me.meeshy.ui.component.kit.MeeshyLabeledActionSize
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** La tuile Bring de la fiche d'une personne (#22546, iso `ProfileBringAction`) : offerte par la passerelle, confirmée. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "fr")
class PersonCardBringTileTest {
    @get:Rule
    val compose = createComposeRule()

    private class Gateway(private val served: BringAvailability?) : BringGateway {
        var sends = 0
        override val outgoing: StateFlow<Map<String, BringSent>> = MutableStateFlow(emptyMap())
        override suspend fun availability(userId: String) = served
        override suspend fun send(userId: String): BringSendOutcome {
            sends++
            return BringSendOutcome.Failed
        }
        override fun cancel(toUserId: String) = Unit
        override suspend fun personSettings(userId: String): RelationPersonSettings? = null
        override suspend fun setReceptionBlocked(userId: String, setting: RelationReceptionSetting, blocked: Boolean): RelationPersonSettings? = null
        override suspend fun setShareGranted(userId: String, grant: RelationShareGrant, granted: Boolean): RelationPersonSettings? = null
        override suspend fun setSubscribed(
            userId: String,
            subscription: RelationSubscription,
            subscribed: Boolean,
        ): RelationPersonSettings? = null
    }

    private var tile: PersonCardTile? = null

    private fun show(gateway: Gateway) {
        val viewModel = ProfileBringViewModel(gateway)
        compose.setContent {
            MeeshyTheme {
                val provided = rememberBringTile("u2", "Léo", viewModel)
                tile = provided
                provided?.let { Shown(it) }
            }
        }
        compose.waitForIdle()
    }

    @Composable
    private fun Shown(tile: PersonCardTile) = tile(MeeshyLabeledActionSize.S60)

    @Test
    fun `un Bring que la passerelle n ouvre pas n a pas de tuile`() {
        show(Gateway(BringAvailability("u2", available = false)))

        assertThat(tile).isNull()
    }

    @Test
    fun `la tuile offerte dit ce qui reste aujourd hui`() {
        show(Gateway(BringAvailability("u2", available = true, perDay = 3, remainingToday = 2)))

        assertThat(tile).isNotNull()
        compose.onNodeWithText("Bring", useUnmergedTree = true).assertExists()
        compose.onNodeWithText("2 / 3", useUnmergedTree = true).assertExists()
    }

    @Test
    fun `sans quota servi, la tuile ne porte aucune pastille`() {
        assertThat(bringCounter(BringAvailability("u2", available = true))).isNull()
        assertThat(bringCounter(BringAvailability("u2", available = true, perDay = 3, remainingToday = 5))).isEqualTo("3 / 3")
    }

    @Test
    fun `le toucher demande confirmation avant de faire sonner`() {
        val gateway = Gateway(BringAvailability("u2", available = true, perDay = 3, remainingToday = 2))
        show(gateway)

        compose.onNodeWithText("Bring", useUnmergedTree = true).performClick()
        compose.waitForIdle()

        assertThat(gateway.sends).isEqualTo(0)
        assertThat(compose.onAllNodesWithText("Léo", substring = true).fetchSemanticsNodes()).isNotEmpty()
    }

    @Test
    fun `sur la fiche de la carte, un Bring epuise est absent, sans cadenas (#22681)`() {
        show(Gateway(BringAvailability("u2", available = true, perDay = 3, remainingToday = 0)))

        assertThat(tile).isNull()
        assertThat(compose.onAllNodesWithText("Bring", useUnmergedTree = true).fetchSemanticsNodes()).isEmpty()
    }
}
