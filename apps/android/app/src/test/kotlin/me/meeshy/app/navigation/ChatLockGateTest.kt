package me.meeshy.app.navigation

import androidx.activity.ComponentDialog
import androidx.compose.material3.Text
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.mockk
import me.meeshy.sdk.chat.ChatRouterBus
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.lock.ConversationUnlockSessionStore
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog

/** Un code abandonné emporte ce que l'ouverture avait armé (iOS `Router.abandonLockedOpening`). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ChatLockGateTest {

    @get:Rule
    val compose = createComposeRule()

    private val chats = ChatRouterBus()

    private val gate by lazy {
        ChatLockGateViewModel(
            lockStore = InMemoryConversationLockStore().also { it.setLock("a", "1234") },
            unlockSession = ConversationUnlockSessionStore(),
            conversations = mockk<ConversationRepository>(relaxed = true) { coEvery { cachedById(any()) } returns null },
            sessionRepository = mockk(relaxed = true),
            chats = chats,
        )
    }

    @Test
    fun `leaving the code forgets what was asked of this conversation, never of another`() {
        var left = 0
        compose.setContent {
            MeeshyTheme(darkTheme = false) { ChatLockGate("a", onBack = { left++ }, viewModel = gate) { Text(THREAD) } }
        }
        compose.waitForIdle()
        compose.onNodeWithText(THREAD).assertDoesNotExist()
        chats.requestSearch("a")
        chats.requestHighlight("m2", "b")

        compose.runOnUiThread { (ShadowDialog.getLatestDialog() as ComponentDialog).onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()

        assertThat(left).isEqualTo(1)
        assertThat(chats.state.value.hasPendingFor("a")).isFalse()
        assertThat(chats.consume("b").highlightMessageId).isEqualTo("m2")
    }

    @Test
    fun `a message asked while the code was shown does not wait for the next opening`() {
        chats.requestHighlight("m1", "a")

        gate.abandon("a")

        assertThat(chats.consume("a").highlightMessageId).isNull()
    }

    private companion object {
        const val THREAD = "Le fil"
    }
}
