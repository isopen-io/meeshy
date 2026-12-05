package me.meeshy.app.contacts

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performSemanticsAction
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.FriendRequest
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.friend.ConnectAction
import me.meeshy.sdk.net.api.UserSearchResult
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** La vue Amis (#21588, #21605) : les tuiles « Mon réseau » sous « Tout », le rail de sections et la recherche. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class FriendsTabTest {

    @get:Rule
    val compose = createComposeRule()

    // Une puce du kit se lit par son nom accessible (`MeeshyChip.name`) : son texte visible est retiré de
    // l'arbre sémantique (MeeshyChipCell), et une puce comptée dit « libellé, nombre ».
    private companion object {
        const val PENDING_CHIP = "Pending, 1"
        const val ALL_CHIP = "All"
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

    private fun requests(received: List<FriendRequest> = emptyList(), sent: List<FriendRequest> = emptyList()) =
        RequestsUiState(
            received = RequestsListState(rows = received, synced = true),
            sent = RequestsListState(rows = sent, synced = true),
        )

    private fun suggesting(vararg ids: String) = DiscoverUiState(
        rows = ids.map { DiscoverRow(user = UserSearchResult(id = it, username = it), connect = ConnectAction.Connect) },
        isShowingSuggestions = true,
    )

    private fun show(
        requests: RequestsUiState,
        discover: DiscoverUiState,
        onOpenNetwork: (MyNetworkTile) -> Unit = {},
    ) {
        compose.setContent {
            MeeshyTheme {
                FriendsContent(
                    requests = requests,
                    discover = discover,
                    inviteOpen = false,
                    actions = FriendsTabActions(onOpenNetwork = onOpenNetwork),
                )
            }
        }
    }

    private val threeSections
        get() = requests(received = listOf(received("r1", "alice")), sent = listOf(sent("r2", "bob")))

    @Test
    fun `the network tiles head the list and open friends, circles and the phonebook`() {
        val opened = mutableListOf<MyNetworkTile>()
        show(requests(), suggesting(), onOpenNetwork = { opened += it })

        MyNetworkTile.entries.forEach { tile ->
            compose.onNodeWithTag(MyNetworkTags.tile(tile)).performSemanticsAction(SemanticsActions.OnClick)
        }

        assertThat(opened).containsExactly(MyNetworkTile.Friends, MyNetworkTile.Circles, MyNetworkTile.Phonebook).inOrder()
    }

    @Test
    fun `three filled sections pose the rail, and a chip shows only its section without the tiles`() {
        show(threeSections, suggesting("zoe"))
        compose.onNodeWithTag(SectionRailTags.RAIL).assertExists()
        compose.onNodeWithText("To answer").assertExists()

        compose.onNodeWithContentDescription(PENDING_CHIP).performSemanticsAction(SemanticsActions.OnClick)

        compose.onNodeWithText("To answer").assertDoesNotExist()
        compose.onNodeWithTag(MyNetworkTags.GROUP).assertDoesNotExist()
    }

    @Test
    fun `All brings every section and the tiles back`() {
        show(threeSections, suggesting("zoe"))
        compose.onNodeWithContentDescription(PENDING_CHIP).performSemanticsAction(SemanticsActions.OnClick)

        compose.onNodeWithContentDescription(ALL_CHIP).performSemanticsAction(SemanticsActions.OnClick)

        compose.onNodeWithText("To answer").assertExists()
        compose.onNodeWithTag(MyNetworkTags.GROUP).assertExists()
    }

    @Test
    fun `fewer than three filled sections pose no rail and show everything`() {
        show(requests(received = listOf(received("r1", "alice"))), suggesting("zoe"))

        compose.onNodeWithTag(SectionRailTags.RAIL).assertDoesNotExist()
        compose.onNodeWithText("To answer").assertExists()
        compose.onNodeWithTag(MyNetworkTags.GROUP).assertExists()
    }

    @Test
    fun `a search replaces the sections, the rail and the tiles`() {
        show(threeSections, DiscoverUiState(query = "zo", rows = emptyList(), isShowingSuggestions = false))

        compose.onNodeWithTag(SectionRailTags.RAIL).assertDoesNotExist()
        compose.onNodeWithTag(MyNetworkTags.GROUP).assertDoesNotExist()
        compose.onNodeWithText("To answer").assertDoesNotExist()
    }
}
