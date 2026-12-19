package me.meeshy.app.contacts

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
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
    fun `my friends no longer carries the online and offline filters, presence stays on the rows`() {
        show(ContactsListUiState(friends = listOf(friend("a", true), friend("b", false))))

        compose.onNodeWithText("Online (1)").assertDoesNotExist()
        compose.onNodeWithText("Offline (1)").assertDoesNotExist()
        compose.onNodeWithText("All (2)").assertDoesNotExist()
        compose.onNodeWithText("a").assertExists()
        compose.onNodeWithText("b").assertExists()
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
