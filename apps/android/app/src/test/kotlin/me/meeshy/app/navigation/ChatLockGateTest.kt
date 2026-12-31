package me.meeshy.app.navigation

import android.app.Activity
import android.content.Context
import android.view.Window
import android.view.WindowManager
import androidx.activity.ComponentDialog
import androidx.compose.material3.Text
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableStateFlow
import me.meeshy.feature.conversations.R as ConversationsR
import me.meeshy.sdk.chat.ChatRouterBus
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
            chats = chats,
            kernel = kernel,
            door = door,
        )
    }

    private var window: Window? = null

    private fun show(conversationId: String = "a", onBack: () -> Unit = {}) {
        compose.setContent {
            window = (LocalContext.current as Activity).window
            MeeshyTheme(darkTheme = false) { ChatLockGate(conversationId, onBack = onBack, viewModel = gate) { Text(THREAD) } }
        }
        compose.waitForIdle()
    }

    private fun isOutOfRecents(): Boolean = compose.runOnIdle {
        (checkNotNull(window).attributes.flags and WindowManager.LayoutParams.FLAG_SECURE) != 0
    }

    @Test
    fun `an open protected chat never shows in the recent apps, as long as it keeps its code`() {
        session.unlock("a")
        show("a")

        compose.onNodeWithText(THREAD).assertExists()
        assertThat(isOutOfRecents()).isTrue()

        locks.removeLock("a")

        assertThat(isOutOfRecents()).isFalse()
    }

    @Test
    fun `an ordinary chat still shows there, until it takes a code`() {
        show("b")
        assertThat(isOutOfRecents()).isFalse()

        session.unlock("b")
        locks.setLock("b", "1234")

        assertThat(isOutOfRecents()).isTrue()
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

    /**
     * I1 (#26800) : qui touche une bannière « Conversation protégée », un lien ou la cloche n'a pas encore donné le code. La
     * feuille dit qu'un code est demandé, pas de quel chat, et ne laisse pas une phrase à trou à la place du nom.
     */
    @Test
    fun `the code sheet opened from outside says a code is asked, never whose chat it is`() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val sentence = context.getString(ConversationsR.string.conversations_lock_subtitle_open, HOLE)

        show()

        compose.onNodeWithText(context.getString(ConversationsR.string.conversations_lock_title_open)).assertExists()
        sentence.split(HOLE).map(String::trim).filter { it.isNotEmpty() }.forEach { piece ->
            compose.onAllNodesWithText(piece, substring = true).assertCountEquals(0)
        }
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
        const val HOLE = "\u0000"
    }
}
