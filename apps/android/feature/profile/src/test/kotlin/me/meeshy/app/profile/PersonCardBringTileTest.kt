package me.meeshy.app.profile

import androidx.compose.runtime.Composable
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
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
import me.meeshy.ui.component.kit.MEESHY_LABELED_ACTION_BADGE_TAG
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

    private fun badges() = compose.onAllNodesWithTag(MEESHY_LABELED_ACTION_BADGE_TAG, useUnmergedTree = true).fetchSemanticsNodes()

    @Test
    fun `la tuile offerte n ecrit plus le compte, la voix le garde (#24076)`() {
        show(Gateway(BringAvailability("u2", available = true, perDay = 3, remainingToday = 2)))

        assertThat(tile).isNotNull()
        compose.onNodeWithText("Bring", useUnmergedTree = true).assertExists()
        assertThat(compose.onAllNodesWithText("2 / 3", useUnmergedTree = true).fetchSemanticsNodes()).isEmpty()
        assertThat(badges()).isEmpty()
        val state = compose.onNodeWithTag(PROFILE_BRING_SEND_TAG).fetchSemanticsNode().config[SemanticsProperties.StateDescription]
        assertThat(state).contains("2")
    }

    @Test
    fun `il n en reste qu un, une pastille sur la cloche`() {
        show(Gateway(BringAvailability("u2", available = true, perDay = 3, remainingToday = 1)))

        assertThat(badges()).hasSize(1)
    }

    @Test
    fun `la pastille du dernier Bring se dit par le compte, une seule fois (#26590)`() {
        show(Gateway(BringAvailability("u2", available = true, perDay = 3, remainingToday = 1)))

        val state = compose.onNodeWithTag(PROFILE_BRING_SEND_TAG).fetchSemanticsNode().config[SemanticsProperties.StateDescription]
        assertThat(state).contains("1")
        assertThat(state).doesNotContain(", ")
    }

    @Test
    fun `sans limite, aucune pastille`() {
        show(Gateway(BringAvailability("u2", available = true)))

        assertThat(tile).isNotNull()
        assertThat(badges()).isEmpty()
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
