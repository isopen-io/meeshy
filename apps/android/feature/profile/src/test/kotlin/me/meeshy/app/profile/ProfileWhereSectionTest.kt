package me.meeshy.app.profile

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import me.meeshy.sdk.model.relation.LocationAskOutcome
import me.meeshy.sdk.model.relation.SharedLocationPointReplacement
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import me.meeshy.sdk.model.relation.SharedLocationRoster
import me.meeshy.sdk.model.relation.SharedLocationShareDuration
import me.meeshy.sdk.relation.LocationAskGateway
import me.meeshy.sdk.relation.SharedLocationKnownPeople
import me.meeshy.sdk.relation.SharedLocationShareProblem
import me.meeshy.sdk.relation.SharedLocationSharing
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * « Où il est » sur la face Actions (#18888) : PROPOSER un partage exige le cercle (dès Ami), ARRÊTER un partage en cours ne
 * l'exige jamais. Une personne passée sous Ami pendant que je lui montre ma position doit pouvoir être arrêtée depuis sa
 * fiche : sans cela, ma position continue de partir sans geste pour la retenir.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en-w360dp-h740dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ProfileWhereSectionTest {

    @get:Rule
    val compose = createComposeRule()

    private val person = "aaaaaaaaaaaaaaaaaaaaaaaa"
    private val heading = "Where they are"

    private class FakeSharing(roster: SharedLocationRoster) : SharedLocationSharing {
        override val roster: StateFlow<SharedLocationRoster> = MutableStateFlow(roster)
        override val isBusy: StateFlow<Boolean> = MutableStateFlow(false)
        override fun restore() = Unit
        override suspend fun share(
            userId: String,
            precision: SharedLocationPrecision,
            duration: SharedLocationShareDuration,
            replacing: SharedLocationPointReplacement?,
        ): SharedLocationShareProblem? = null
        override suspend fun stopSharing(userId: String): SharedLocationShareProblem? = null
    }

    private fun viewModel(sharing: Boolean, asking: LocationAskGateway = LocationAskGateway.NONE): ProfileShareLocationViewModel {
        val roster = if (sharing) {
            SharedLocationRoster.EMPTY.adding(person, SharedLocationPrecision.CITY, SharedLocationShareDuration.ONE_HOUR, System.currentTimeMillis())
        } else {
            SharedLocationRoster.EMPTY
        }
        return ProfileShareLocationViewModel(FakeSharing(roster), SharedLocationKnownPeople.NONE, asking)
    }

    @Test
    fun `a share in progress stays stoppable when the circle no longer opens sharing`() {
        val vm = viewModel(sharing = true)
        compose.setContent { MeeshyTheme { ProfileWhereSection(userId = person, displayName = "Léo", offered = false, viewModel = vm) } }
        compose.onNodeWithText(heading).assertIsDisplayed()
        compose.onNodeWithTag(PROFILE_SHARE_LOCATION_STOP_TAG).assertIsDisplayed()
        compose.onNodeWithTag(PROFILE_SHARE_LOCATION_TAG).assertDoesNotExist()
    }

    @Test
    fun `below Ami with nothing shared the section says nothing, not even its heading`() {
        val vm = viewModel(sharing = false)
        compose.setContent { MeeshyTheme { ProfileWhereSection(userId = person, displayName = "Léo", offered = false, viewModel = vm) } }
        compose.onNodeWithText(heading).assertDoesNotExist()
        compose.onNodeWithTag(PROFILE_SHARE_LOCATION_TAG).assertDoesNotExist()
    }

    @Test
    fun `from Ami the section offers to share`() {
        val vm = viewModel(sharing = false)
        compose.setContent { MeeshyTheme { ProfileWhereSection(userId = person, displayName = "Léo", offered = true, viewModel = vm) } }
        compose.onNodeWithText(heading).assertIsDisplayed()
        compose.onNodeWithTag(PROFILE_SHARE_LOCATION_TAG).assertIsDisplayed()
    }

    @Test
    fun `below Ami Where are you is absent, even while a share stays stoppable (#23317)`() {
        val vm = viewModel(sharing = true)
        compose.setContent { MeeshyTheme { ProfileWhereSection(userId = person, displayName = "Léo", offered = false, viewModel = vm) } }
        compose.onNodeWithTag(PROFILE_SHARE_LOCATION_STOP_TAG).assertIsDisplayed()
        compose.onNodeWithTag(PROFILE_LOCATION_ASK_TAG).assertDoesNotExist()
        compose.onNodeWithText("Where are you?").assertDoesNotExist()
    }

    @Test
    fun `from Ami Where are you sits beside Share my location, and stays during a share (#23317)`() {
        val idle = viewModel(sharing = false)
        compose.setContent { MeeshyTheme { ProfileWhereSection(userId = person, displayName = "Léo", offered = true, viewModel = idle) } }
        compose.onNodeWithTag(PROFILE_SHARE_LOCATION_TAG).assertIsDisplayed()
        compose.onNodeWithTag(PROFILE_LOCATION_ASK_TAG).assertIsDisplayed()
        compose.onNodeWithContentDescription("Ask Léo where they are").assertIsDisplayed()
    }

    @Test
    fun `during a share from Ami, Stop and Where are you are both there (#23317)`() {
        val sharing = viewModel(sharing = true)
        compose.setContent { MeeshyTheme { ProfileWhereSection(userId = person, displayName = "Léo", offered = true, viewModel = sharing) } }
        compose.onNodeWithTag(PROFILE_SHARE_LOCATION_STOP_TAG).assertIsDisplayed()
        compose.onNodeWithTag(PROFILE_LOCATION_ASK_TAG).assertIsDisplayed()
    }

    @Test
    fun `asking says Request sent at once, then the 30-minute refusal beside the button (#23317)`() {
        val answer = CompletableDeferred<LocationAskOutcome>()
        val vm = viewModel(sharing = false, asking = LocationAskGateway { answer.await() })
        compose.setContent { MeeshyTheme { ProfileWhereSection(userId = person, displayName = "Léo", offered = true, viewModel = vm) } }

        compose.onNodeWithTag(PROFILE_LOCATION_ASK_TAG).performClick()
        compose.onNodeWithText("Request sent").assertIsDisplayed()

        compose.mainClock.autoAdvance = false
        answer.complete(LocationAskOutcome.TOO_SOON)
        compose.waitForIdle()
        compose.mainClock.advanceTimeByFrame()
        compose.onNodeWithText("Already asked less than 30 minutes ago").assertIsDisplayed()
        compose.onNodeWithText("Request sent").assertDoesNotExist()
    }

    @Test
    fun `the question names at most three people, then counts the others`() {
        val audience = SharedLocationPointReplacement.Audience(listOf("Ada", "Bob", "Cyd"), 2)
        compose.setContent { MeeshyTheme { androidx.compose.material3.Text(replacePointMessage(audience)) } }
        compose.onNodeWithText("Your real location will replace your chosen point for Ada, Bob, Cyd", substring = true).assertIsDisplayed()
        compose.onNodeWithText("2 other people.", substring = true).assertIsDisplayed()
    }

    @Test
    fun `nobody named nor counted keeps the general sentence`() {
        val audience = SharedLocationPointReplacement.Audience(emptyList(), 0)
        compose.setContent { MeeshyTheme { androidx.compose.material3.Text(replacePointMessage(audience)) } }
        compose.onNodeWithText("Everyone who sees your chosen point will see your real location instead.").assertIsDisplayed()
    }
}
