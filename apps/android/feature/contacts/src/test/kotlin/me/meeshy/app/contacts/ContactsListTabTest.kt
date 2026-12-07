package me.meeshy.app.contacts

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ContactsListTabTest {

    @get:Rule
    val compose = createComposeRule()

    private fun friend(id: String, online: Boolean) =
        FriendRequestUser(id = id, username = id, isOnline = online)

    private fun show(
        state: ContactsListUiState,
        onOpenProfile: (String) -> Unit = {},
    ) {
        compose.setContent {
            MeeshyTheme {
                ContactsListContent(
                    state = state,
                    onSearch = {},
                    onRefresh = {},
                    onRetry = {},
                    onOpenProfile = onOpenProfile,
                    onOpenStatus = {},
                )
            }
        }
    }

    @Test
    fun `tapping a row opens the profile`() {
        var opened: String? = null
        show(ContactsListUiState(friends = listOf(friend("alice", true))), onOpenProfile = { opened = it })

        compose.onNodeWithText("alice").performClick()

        assertThat(opened).isEqualTo("alice")
    }

    @Test
    fun `my friends filters by presence in one kit row, the old counted pills stay gone (v3 M1)`() {
        show(ContactsListUiState(friends = listOf(friend("a", true), friend("b", false))))

        compose.onNodeWithTag(FriendsOrderTags.FILTERS).assertExists()
        compose.onNodeWithContentDescription("Online, 1").assertExists()
        compose.onNodeWithText("Online (1)").assertDoesNotExist()
        compose.onNodeWithText("Offline (1)").assertDoesNotExist()
        compose.onNodeWithText("All (2)").assertDoesNotExist()
        compose.onNodeWithText("a").assertExists()
        compose.onNodeWithText("b").assertExists()
    }

    @Test
    fun `my friends opens on Classer, which reads its current sort (v3 L1, L5)`() {
        show(ContactsListUiState(friends = listOf(friend("a", false), friend("b", false))))

        compose.onNodeWithTag(FriendsOrderTags.ROW).assertExists()
        compose.onNodeWithContentDescription("Sort: Alphabet").assertExists()
        compose.onNodeWithTag(FriendsOrderTags.FILTERS).assertDoesNotExist()
    }

    @Test
    fun `the online filter keeps only the friends who are online (v3 M1)`() {
        show(ContactsListUiState(friends = listOf(friend("a", true), friend("b", false))))

        compose.onNodeWithContentDescription("Online, 1").performSemanticsAction(SemanticsActions.OnClick)
        compose.waitForIdle()

        compose.onNodeWithText("a").assertExists()
        compose.onNodeWithText("b").assertDoesNotExist()
    }

    @Test
    fun `a search keeps the served order, without Classer nor filters (v3 L4)`() {
        show(ContactsListUiState(friends = listOf(friend("alice", true), friend("bob", false)), query = "ali"))

        compose.onNodeWithTag(FriendsOrderTags.ROW).assertDoesNotExist()
        compose.onNodeWithTag(FriendsOrderTags.FILTERS).assertDoesNotExist()
        compose.onNodeWithText("alice").assertExists()
    }

    @Test
    fun `an empty settled roster says no contacts and hides the search field`() {
        show(ContactsListUiState())

        compose.onNodeWithText("No contacts").assertExists()
        compose.onNodeWithText("Search for a contact").assertDoesNotExist()
    }

    @Test
    fun `a search that matches nothing says no results`() {
        show(ContactsListUiState(friends = listOf(friend("alice", true)), query = "zzz"))

        compose.onNodeWithText("No results").assertExists()
    }
}
