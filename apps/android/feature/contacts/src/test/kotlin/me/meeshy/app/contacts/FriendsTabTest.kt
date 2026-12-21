package me.meeshy.app.contacts

import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.isHeading
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performSemanticsAction
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.FriendRequest
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.composer.ComposerLaunch
import me.meeshy.sdk.model.friend.ConnectAction
import me.meeshy.sdk.net.api.UserSearchResult
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * La vue Amis (#21605, #22022) : le rail de sections, la section « Amis » active à l'ouverture, « En attente » dans
 * « Amis », les boutons « écrire » et « caméra » de chaque ami, les boutons Cercles et Carnet de l'en-tête, la recherche.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class FriendsTabTest {

    @get:Rule
    val compose = createComposeRule()

    // Une puce du kit se lit par son nom accessible (`MeeshyChip.name`) : son texte visible est retiré de
    // l'arbre sémantique (MeeshyChipCell), et une puce comptée dit « libellé, nombre ».
    private companion object {
        const val TO_ANSWER_CHIP = "To answer, 1"
        const val ALL_CHIP = "All"
        const val TO_ANSWER = "To answer"
        const val PENDING_SUBTITLE = "Pending"
    }

    private fun received(id: String, from: String) = FriendRequest(
        id = id,
        senderId = from,
        receiverId = "me",
        status = "pending",
        sender = FriendRequestUser(id = from, username = from),
    )

    private fun sent(id: String, to: String) = FriendRequest(
        id = id,
        senderId = "me",
        receiverId = to,
        status = "pending",
        receiver = FriendRequestUser(id = to, username = to),
    )

    private fun friend(id: String) = FriendRequestUser(id = id, username = id)

    private fun requests(received: List<FriendRequest> = emptyList(), sent: List<FriendRequest> = emptyList()) =
        RequestsUiState(
            received = RequestsListState(rows = received, synced = true),
            sent = RequestsListState(rows = sent, synced = true),
        )

    private fun suggesting(vararg ids: String) = DiscoverUiState(
        rows = ids.map { DiscoverRow(user = UserSearchResult(id = it, username = it), connect = ConnectAction.Connect) },
        isShowingSuggestions = true,
    )

    private var friends by mutableStateOf(emptyList<FriendRequestUser>())

    private fun show(
        requests: RequestsUiState,
        discover: DiscoverUiState,
        friends: List<FriendRequestUser> = emptyList(),
        actions: FriendsTabActions = FriendsTabActions(),
    ) {
        this.friends = friends
        compose.setContent {
            MeeshyTheme {
                FriendsContent(
                    requests = requests,
                    discover = discover,
                    inviteOpen = false,
                    actions = actions,
                    friends = this.friends,
                )
            }
        }
    }

    private val withPending get() = requests(received = listOf(received("r1", "alice")), sent = listOf(sent("r2", "bob")))

    @Test
    fun `a suggestion holds on one line like iOS - write, add and dismiss beside the name (#21930)`() {
        show(requests(), suggesting("zoe"))

        val name = compose.onNodeWithText("zoe", useUnmergedTree = true).getBoundsInRoot()
        val write = compose.onNodeWithContentDescription("Message zoe").getBoundsInRoot()
        val dismiss = compose.onNodeWithContentDescription("Dismiss zoe").getBoundsInRoot()

        assertThat(write.top).isLessThan(name.bottom)
        assertThat(write.bottom).isGreaterThan(name.top)
        assertThat(dismiss.top).isLessThan(name.bottom)
        assertThat(write.left).isGreaterThan(name.right)
    }

    @Test
    fun `the view opens on the friends chip, its sent requests under Pending`() {
        show(withPending, suggesting("zoe"), friends = listOf(friend("carl")))

        compose.onNodeWithTag(SectionRailTags.RAIL).assertExists()
        compose.onNodeWithText("Friends").assertExists()
        compose.onNodeWithText(PENDING_SUBTITLE).assertExists()
        compose.onNodeWithText(TO_ANSWER).assertDoesNotExist()
        compose.onNodeWithText("Suggestions").assertDoesNotExist()
    }

    @Test
    fun `each section title carries its count, like the kit header of iOS (#22117)`() {
        show(withPending, suggesting("zoe"), friends = listOf(friend("carl"), friend("dina")))

        val friendsTitle = hasContentDescription("Friends, 2") and isHeading()
        val pendingTitle = hasContentDescription("$PENDING_SUBTITLE, 1") and isHeading()
        compose.onNode(friendsTitle).assertExists()
        // Deux amis posent deux lettres de l'index (C1) : « En attente » passe sous le pli de l'écran Robolectric
        // (320 × 470 dp), et une LazyColumn ne compose pas ce qui est hors de l'écran. La liste (la seule à défiler
        // verticalement, le rail défile en largeur) y descend d'abord.
        val list = hasScrollToIndexAction() and SemanticsMatcher.keyIsDefined(SemanticsProperties.VerticalScrollAxisRange)
        compose.onNode(list).performScrollToNode(pendingTitle)
        compose.onNode(pendingTitle).assertExists()
    }

    @Test
    fun `the friends chip is posed once the friends have loaded, not hidden by the loading`() {
        show(requests(received = listOf(received("r1", "alice"))), suggesting("zoe"))
        compose.onNodeWithTag(SectionRailTags.RAIL).assertDoesNotExist()
        compose.onNodeWithText(TO_ANSWER).assertExists()

        friends = listOf(friend("carl"))
        compose.waitForIdle()

        compose.onNodeWithTag(SectionRailTags.RAIL).assertExists()
        compose.onNodeWithText("Friends").assertExists()
        compose.onNodeWithText(TO_ANSWER).assertDoesNotExist()
    }

    @Test
    fun `a chip the user chose is kept when the friends change again`() {
        show(withPending, suggesting("zoe"), friends = listOf(friend("carl")))

        compose.onNodeWithContentDescription(TO_ANSWER_CHIP).performSemanticsAction(SemanticsActions.OnClick)
        friends = listOf(friend("carl"), friend("dina"))
        compose.waitForIdle()

        compose.onNodeWithText(TO_ANSWER).assertExists()
        compose.onNodeWithText(PENDING_SUBTITLE).assertDoesNotExist()
    }

    @Test
    fun `All brings every section back`() {
        show(withPending, suggesting("zoe"), friends = listOf(friend("carl")))

        compose.onNodeWithContentDescription(ALL_CHIP).performSemanticsAction(SemanticsActions.OnClick)

        compose.onNodeWithText(TO_ANSWER).assertExists()
        compose.onNodeWithText("Friends").assertExists()
        // Le titre se fond dans l'arbre fusionné (#22094) : useUnmergedTree, comme ailleurs dans le module.
        compose.onNodeWithText("Suggestions", useUnmergedTree = true).assertExists()
    }

    @Test
    fun `fewer than three filled sections pose no rail and show everything`() {
        show(requests(received = listOf(received("r1", "alice"))), suggesting("zoe"))

        compose.onNodeWithTag(SectionRailTags.RAIL).assertDoesNotExist()
        compose.onNodeWithText(TO_ANSWER).assertExists()
        compose.onNodeWithText("Suggestions").assertExists()
    }

    @Test
    fun `a search replaces the sections and the rail`() {
        show(withPending, DiscoverUiState(query = "zo", rows = emptyList(), isShowingSuggestions = false), friends = listOf(friend("carl")))

        compose.onNodeWithTag(SectionRailTags.RAIL).assertDoesNotExist()
        compose.onNodeWithText(TO_ANSWER).assertDoesNotExist()
        compose.onNodeWithText("Friends").assertDoesNotExist()
    }

    @Test
    fun `a friend row writes, takes a photo on a tap, and opens the attachments on a long press`() {
        val written = mutableListOf<Pair<String, ComposerLaunch?>>()
        show(
            requests(),
            suggesting(),
            friends = listOf(friend("carl")),
            actions = FriendsTabActions(onWriteFriend = { id, launch -> written += id to launch }),
        )

        compose.onNodeWithContentDescription("Message carl").performSemanticsAction(SemanticsActions.OnClick)
        compose.onNodeWithContentDescription("Send a photo to carl").performSemanticsAction(SemanticsActions.OnClick)
        compose.onNodeWithContentDescription("Send a photo to carl").performSemanticsAction(SemanticsActions.OnLongClick)

        assertThat(written).containsExactly(
            "carl" to null,
            "carl" to ComposerLaunch.Camera,
            "carl" to ComposerLaunch.Attachments,
        ).inOrder()
    }

    @Test
    fun `the long press is also an accessibility action`() {
        val written = mutableListOf<Pair<String, ComposerLaunch?>>()
        show(
            requests(),
            suggesting(),
            friends = listOf(friend("carl")),
            actions = FriendsTabActions(onWriteFriend = { id, launch -> written += id to launch }),
        )

        val node = compose.onNodeWithContentDescription("Send a photo to carl").fetchSemanticsNode()
        val attach = node.config[SemanticsActions.CustomActions].single { it.label == "Attach a file" }
        compose.runOnIdle { attach.action() }

        assertThat(written).containsExactly("carl" to ComposerLaunch.Attachments)
    }

    @Test
    fun `the header opens the circles and the phonebook`() {
        val opened = mutableListOf<String>()
        compose.setContent {
            MeeshyTheme {
                Row { FriendsHeaderButtons(onOpenCircles = { opened += "circles" }, onOpenPhonebook = { opened += "phonebook" }) }
            }
        }

        compose.onNodeWithContentDescription("Circles").assertExists()
        compose.onNodeWithContentDescription("Address book").assertExists()
        compose.onNodeWithTag(PeopleScreenTags.CIRCLES).performSemanticsAction(SemanticsActions.OnClick)
        compose.onNodeWithTag(PeopleScreenTags.PHONEBOOK).performSemanticsAction(SemanticsActions.OnClick)

        assertThat(opened).containsExactly("circles", "phonebook").inOrder()
    }
}
