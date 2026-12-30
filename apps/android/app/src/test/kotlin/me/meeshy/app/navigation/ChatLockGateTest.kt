package me.meeshy.app.navigation

import androidx.activity.ComponentDialog
import androidx.compose.material3.Text
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.mockk
import kotlinx.coroutines.flow.MutableStateFlow
import me.meeshy.sdk.chat.ChatRouterBus
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.lock.ConversationUnlockSessionStore
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.sdk.lock.KernelConversations
import me.meeshy.sdk.lock.KernelDoor
import me.meeshy.sdk.lock.KernelOpening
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

    private val locks = InMemoryConversationLockStore(kernelServed = MutableStateFlow(true)).also {
        it.setMasterPin("123456")
        it.setLock("a", "1234")
    }
    private val session = ConversationUnlockSessionStore()
    private val kernel = KernelConversations(locks, session)
    private val door = KernelDoor()

    private val gate by lazy {
        ChatLockGateViewModel(
            lockStore = locks,
            unlockSession = session,
            conversations = mockk<ConversationRepository>(relaxed = true) { coEvery { cachedById(any()) } returns null },
            sessionRepository = mockk(relaxed = true),
            chats = chats,
            kernel = kernel,
            door = door,
        )
    }

    private fun show(onBack: () -> Unit = {}) {
        compose.setContent {
            MeeshyTheme(darkTheme = false) { ChatLockGate("a", onBack = onBack, viewModel = gate) { Text(THREAD) } }
        }
        compose.waitForIdle()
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

    @Test
    fun `a chat kept in the Kernel asks for the Kernel, never for its own code`() {
        kernel.moveIn("a")

        show()

        compose.onNodeWithText(THREAD).assertDoesNotExist()
        assertThat(ShadowDialog.getLatestDialog()).isNull()
        assertThat(door.requested.value).isEqualTo(KernelOpening.Chat("a"))
    }

    @Test
    fun `once the Kernel admits it the chat shows, for this opening only`() {
        kernel.moveIn("a")
        show()

        kernel.admit("a")
        door.forget(KernelOpening.Chat("a"))
        compose.waitForIdle()

        compose.onNodeWithText(THREAD).assertExists()
        kernel.closed("a")
        compose.waitForIdle()
        compose.onNodeWithText(THREAD).assertDoesNotExist()
    }

    @Test
    fun `a Kernel closed without opening leaves the chat, and forgets what was asked of it`() {
        var left = 0
        kernel.moveIn("a")
        show(onBack = { left++ })
        chats.requestSearch("a")
        assertThat(left).isEqualTo(0)

        door.forget(KernelOpening.Chat("a"))
        compose.waitForIdle()

        assertThat(left).isEqualTo(1)
        assertThat(chats.state.value.hasPendingFor("a")).isFalse()
        compose.onNodeWithText(THREAD).assertDoesNotExist()
    }

    @Test
    fun `a chat the Kernel gives back asks for its own code again`() {
        kernel.moveIn("a")
        show()

        kernel.release()
        compose.waitForIdle()

        compose.onNodeWithText(THREAD).assertDoesNotExist()
        assertThat(ShadowDialog.getLatestDialog()).isNotNull()
    }

    private companion object {
        const val THREAD = "Le fil"
    }
}
