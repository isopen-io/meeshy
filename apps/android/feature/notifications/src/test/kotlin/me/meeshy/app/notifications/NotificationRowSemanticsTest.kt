package me.meeshy.app.notifications

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiNotification
import me.meeshy.sdk.model.NotificationActor
import me.meeshy.sdk.model.NotificationContext
import me.meeshy.sdk.model.NotificationState
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en-w360dp-h740dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class NotificationRowSemanticsTest {

    @get:Rule
    val compose = createComposeRule()

    private fun notification(isRead: Boolean) = ApiNotification(
        id = "n1",
        type = "new_message",
        title = "Ana",
        content = "See you soon",
        actor = NotificationActor(id = "u1", username = "ana", displayName = "Ana"),
        state = NotificationState(isRead = isRead, createdAt = "2026-07-13T06:56:34Z"),
    )

    private fun show(
        notification: ApiNotification,
        isProtected: Boolean = false,
        onOpen: (ApiNotification) -> Unit = {},
    ) = compose.setContent {
        NotificationRow(
            notification = notification,
            isFriend = false,
            isConnectRequested = false,
            onOpen = onOpen,
            onMarkRead = {},
            onDelete = {},
            onQuickAction = { _, _ -> },
            isProtected = isProtected,
        )
    }

    private fun described(prefix: String) = compose.onAllNodes(
        SemanticsMatcher("description starts with $prefix") {
            it.config.getOrNull(SemanticsProperties.ContentDescription)
                ?.any { d -> d.startsWith(prefix) } == true
        },
    ).fetchSemanticsNodes()

    @Test
    fun `an unread row is ONE node prefixed Unread with title and body`() {
        show(notification(isRead = false))
        val nodes = described("Unread. Ana. See you soon")
        assertThat(nodes).hasSize(1)
    }

    @Test
    fun `a read row carries no unread prefix`() {
        show(notification(isRead = true))
        assertThat(described("Unread.")).isEmpty()
        assertThat(described("Ana. See you soon")).hasSize(1)
    }

    @Test
    fun `the row of a chat with a code says neither who nor what, and offers no gesture`() {
        val joined = notification(isRead = false).copy(
            type = "contact_joined",
            context = NotificationContext(conversationId = "c1", conversationTitle = "Famille"),
        )
        show(joined, isProtected = true)

        assertThat(described("Unread. Protected conversation")).hasSize(1)
        listOf("Ana", "See you soon", "Famille").forEach { named ->
            compose.onAllNodesWithText(named, substring = true, useUnmergedTree = true).assertCountEquals(0)
            compose.onAllNodesWithContentDescription(named, substring = true, useUnmergedTree = true).assertCountEquals(0)
        }
        compose.onAllNodesWithText("Protected conversation", useUnmergedTree = true).assertCountEquals(1)
    }
}
