package me.meeshy.app.contacts

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.assertWidthIsEqualTo
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import java.io.File
import me.meeshy.sdk.model.FriendRequest
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class RequestRowsTest {

    @get:Rule
    val compose = createComposeRule()

    private fun received(message: String? = null) = FriendRequest(
        id = "r1",
        senderId = "alice",
        status = "pending",
        message = message,
        sender = FriendRequestUser(id = "alice", username = "alice", displayName = "Alice"),
    )

    private fun sent() = FriendRequest(
        id = "s1",
        receiverId = "bob",
        status = "pending",
        receiver = FriendRequestUser(id = "bob", username = "bob", displayName = "Bob"),
    )

    private fun state(direction: RequestsDirection, vararg rows: FriendRequest) = RequestsUiState(
        direction = direction,
        received = RequestsListState(rows = rows.filter { it.senderId.isNotBlank() }, synced = true),
        sent = RequestsListState(rows = rows.filter { it.receiverId.isNotBlank() }, synced = true),
    )

    private fun show(
        state: RequestsUiState,
        onAccept: (String) -> Unit = {},
        onDecline: (String) -> Unit = {},
        onCancel: (String) -> Unit = {},
        onSelect: (RequestsDirection) -> Unit = {},
    ) {
        compose.setContent {
            MeeshyTheme {
                RequestsContent(
                    state = state,
                    onSelect = onSelect,
                    onAccept = onAccept,
                    onDecline = onDecline,
                    onCancel = onCancel,
                    onRefresh = {},
                    onLoadMore = {},
                    onOpenProfile = {},
                )
            }
        }
    }

    @Test
    fun `the received row speaks its two actions to TalkBack and reports them`() {
        var accepted: String? = null
        var declined: String? = null
        show(state(RequestsDirection.Received, received()), onAccept = { accepted = it }, onDecline = { declined = it })

        compose.onNodeWithContentDescription("Accept request from Alice").performClick()
        compose.onNodeWithContentDescription("Decline request from Alice").performClick()

        assertThat(accepted).isEqualTo("r1")
        assertThat(declined).isEqualTo("r1")
    }

    @Test
    fun `the two round buttons are at least 44 dp`() {
        show(state(RequestsDirection.Received, received()))

        compose.onNodeWithContentDescription("Accept request from Alice").assertWidthIsAtLeast(44.dp).assertHeightIsAtLeast(44.dp)
        compose.onNodeWithContentDescription("Decline request from Alice").assertWidthIsAtLeast(44.dp).assertHeightIsAtLeast(44.dp)
    }

    @Test
    fun `a request without a note adds no default intent under the name`() {
        show(state(RequestsDirection.Received, received()))

        compose.onNodeWithText("Wants to connect with you").assertDoesNotExist()
    }

    @Test
    fun `a personal note replaces the default intent`() {
        show(state(RequestsDirection.Received, received(message = "On s'est vus hier")))

        compose.onNodeWithText("On s'est vus hier").assertExists()
        compose.onNodeWithText("Wants to connect with you").assertDoesNotExist()
    }

    @Test
    fun `the sent row says no Pending, and cancels by one round button of 48 dp (#22117)`() {
        var cancelled: String? = null
        show(state(RequestsDirection.Sent, sent()), onCancel = { cancelled = it })

        compose.onNodeWithText("Pending", useUnmergedTree = true).assertDoesNotExist()
        compose.onNodeWithText("Cancel", useUnmergedTree = true).assertDoesNotExist()
        compose.onAllNodesWithContentDescription("Cancel request sent to Bob").assertCountEquals(1)
        compose.onNodeWithContentDescription("Cancel request sent to Bob")
            .assertWidthIsEqualTo(RequestActionSize)
            .assertHeightIsEqualTo(RequestActionSize)
            .performClick()

        assertThat(cancelled).isEqualTo("s1")
    }

    @Test
    fun `a request row is the flat shell of a friend row, never a glass card (#22117)`() {
        val rows = generateSequence(File("").absoluteFile) { it.parentFile }
            .map { File(it, "src/main/kotlin/me/meeshy/app/contacts/RequestRows.kt") }
            .first { it.isFile }
            .readText()

        assertThat(rows).doesNotContain("MeeshyGlass")
    }

    @Test
    fun `the pills carry the counts and each direction has its own empty state`() {
        var chosen: RequestsDirection? = null
        show(state(RequestsDirection.Received, received()), onSelect = { chosen = it })

        compose.onNodeWithText("Received (1)").assertExists()
        compose.onNodeWithText("Sent (0)").performClick()

        assertThat(chosen).isEqualTo(RequestsDirection.Sent)
    }

    @Test
    fun `an empty received direction holds in one line`() {
        show(state(RequestsDirection.Received))

        compose.onNodeWithText("No requests received").assertExists()
        compose.onNodeWithText("Contact requests you receive will appear here").assertDoesNotExist()
    }

    @Test
    fun `an empty sent direction holds in one line`() {
        show(state(RequestsDirection.Sent))

        compose.onNodeWithText("No requests sent").assertExists()
        compose.onNodeWithText("Requests you send will appear here").assertDoesNotExist()
    }
}
