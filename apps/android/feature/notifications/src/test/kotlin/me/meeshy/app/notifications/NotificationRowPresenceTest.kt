package me.meeshy.app.notifications

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.flow.flowOf
import me.meeshy.sdk.model.ApiNotification
import me.meeshy.sdk.model.NotificationActor
import me.meeshy.sdk.model.NotificationState
import me.meeshy.sdk.model.PresenceState
import me.meeshy.sdk.socket.PresenceStore
import me.meeshy.ui.component.LocalPresenceStore
import me.meeshy.ui.component.presenceDotTag
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * L'avatar d'une rangée de la cloche porte la présence VIVANTE de l'acteur, comme
 * `NotificationRowView` (iOS : `MeeshyLivePresence` + `presenceState`) : le point est celui que la
 * carte de présence de la session sert, et rien n'est fabriqué quand elle ne sert rien.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class NotificationRowPresenceTest {

    @get:Rule
    val compose = createComposeRule()

    private fun store(served: Map<String, PresenceState>): PresenceStore = mockk {
        every { currentStateOf(any()) } answers { served[firstArg()] }
        every { presenceOf(any()) } answers { flowOf(served[firstArg()]) }
        every { currentStateOf(any(), any()) } answers { served[firstArg()] }
        every { presenceOf(any(), any()) } answers { flowOf(served[firstArg()]) }
    }

    private fun notification(actor: NotificationActor?) = ApiNotification(
        id = "n1",
        type = "new_message",
        title = "Ana",
        content = "On se voit demain",
        actor = actor,
        state = NotificationState(isRead = false, createdAt = "2026-07-13T06:56:34Z"),
    )

    private fun show(notification: ApiNotification, served: Map<String, PresenceState>) = compose.setContent {
        MeeshyTheme {
            CompositionLocalProvider(LocalPresenceStore provides store(served)) {
                NotificationRow(
                    notification = notification,
                    isFriend = true,
                    isConnectRequested = false,
                    onOpen = {},
                    onMarkRead = {},
                    onDelete = {},
                    onQuickAction = { _, _ -> },
                )
            }
        }
    }

    private fun assertNoDot() = PresenceState.values().forEach {
        compose.onNodeWithTag(presenceDotTag(it), useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `l'avatar d'un acteur en ligne porte le point vert`() {
        show(notification(NotificationActor(id = "u1", username = "ana", displayName = "Ana")), mapOf("u1" to PresenceState.ONLINE))

        compose.onNodeWithTag(presenceDotTag(PresenceState.ONLINE), useUnmergedTree = true).assertExists()
    }

    @Test
    fun `l'avatar d'un acteur absent passe a l'orange`() {
        show(notification(NotificationActor(id = "u1", username = "ana", displayName = "Ana")), mapOf("u1" to PresenceState.AWAY))

        compose.onNodeWithTag(presenceDotTag(PresenceState.AWAY), useUnmergedTree = true).assertExists()
    }

    @Test
    fun `un acteur dont la carte ne sert rien n'a aucun point`() {
        show(notification(NotificationActor(id = "u1", username = "ana", displayName = "Ana")), emptyMap())

        assertNoDot()
    }

    @Test
    fun `une notification sans acteur n'a aucun point`() {
        show(notification(actor = null), mapOf("u1" to PresenceState.ONLINE))

        assertNoDot()
    }
}
