package me.meeshy.app.kernel

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import me.meeshy.core.kernel.vault.KernelCreateOutcome
import me.meeshy.core.kernel.vault.KernelPhase
import me.meeshy.sdk.lock.ConversationUnlockSessionStore
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.sdk.lock.KernelConversations
import me.meeshy.sdk.lock.KernelDoor
import me.meeshy.sdk.lock.KernelOpening
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #26785 — la puce « Chats » du Kernel, et l'arrivée dans un chat rangé une fois le code du Kernel accepté. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en-w411dp-h891dp")
class KernelChatListTest {

    @get:Rule val compose = createComposeRule()

    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val opened = mutableListOf<String>()
    private val takenOut = mutableListOf<String>()

    @After
    fun tearDown() {
        appScope.cancel()
    }

    private fun screen(content: @Composable () -> Unit) {
        compose.setContent { CompositionLocalProvider(LocalReduceMotion provides true) { MeeshyTheme { content() } } }
        compose.waitForIdle()
    }

    private fun list(vararg rows: KernelChatRow) = screen {
        KernelChatList(
            KernelChatsActions(
                rows = MutableStateFlow(rows.toList()), readerId = "me", now = { 0L },
                open = { opened += it }, takeOut = { takenOut.add(it) },
            ),
        )
    }

    @Test
    fun `an empty shelf says how a chat gets here`() {
        list()

        compose.onNodeWithText("swipe", substring = true).assertExists()
    }

    @Test
    fun `a touch opens the chat, and a screen reader can take it out without a swipe`() {
        list(KernelChatRow("c1", ApiConversation(id = "c1", type = "group", title = "Famille")))

        compose.onNodeWithTag(kernelChatTag("c1")).assertContentDescriptionEquals("Famille").performClick()
        assertThat(opened).containsExactly("c1")

        val action = compose.onNodeWithTag(kernelChatTag("c1")).fetchSemanticsNode()
            .config.getOrNull(SemanticsActions.CustomActions)?.single { it.label == "Take out of the Kernel" }
        compose.runOnIdle { action?.action?.invoke() }
        assertThat(takenOut).containsExactly("c1")
    }

    @Test
    fun `a chat that could not be read keeps its row`() {
        list(KernelChatRow("c9", null))

        compose.onNodeWithTag(kernelChatTag("c9")).assertContentDescriptionEquals("This chat couldn't be read").performClick()

        assertThat(opened).containsExactly("c9")
    }

    private fun openKernel(asked: KernelOpening?): KernelViewModel {
        val locks = InMemoryConversationLockStore(MutableStateFlow(true)).apply {
            setMasterPin("123456")
            setLock("c1", "1111")
            moveToKernel("c1")
        }
        val door = KernelDoor().also { door -> asked?.let(door::open) }
        val shelf = KernelChatShelf(locks, KernelConversations(locks, ConversationUnlockSessionStore()), door, KernelChatFinder.None)
        val gateway = HostGateway().apply { hasVault = true }
        val viewModel = KernelViewModel(
            gateway, HostClients(), SilentStateEvents, StillForeground, appScope, SystemKernelClock(), memoryPins(), FakeKeepAccount(), shelf = shelf,
        )
        screen { KernelScreen(onClose = {}, onCreatePassword = {}, onOpenChat = { opened += it }, viewModel = viewModel) }
        compose.waitUntil(timeoutMillis = 5_000) { viewModel.host.value is KernelHost.Ready }
        assertThat(opened).isEmpty()
        val vault = (viewModel.host.value as KernelHost.Ready).vault
        compose.waitUntil(timeoutMillis = 5_000) { vault.state.value.phase is KernelPhase.Locked }
        assertThat(runBlocking { vault.create("246813", null) }).isEqualTo(KernelCreateOutcome.CREATED)
        return viewModel
    }

    private val chatsChip = hasContentDescription("Chats") and hasClickAction()

    @Test
    fun `asked for a chat, the open Kernel leads straight to it, never through its home`() {
        openKernel(KernelOpening.Chat("c1"))

        compose.waitUntil(timeoutMillis = 5_000) { opened.isNotEmpty() }

        assertThat(opened).containsExactly("c1")
    }

    @Test
    fun `asked from the list, the open Kernel shows its chats`() {
        openKernel(KernelOpening.Chats)

        compose.waitUntil(timeoutMillis = 5_000) { compose.onAllNodes(chatsChip).fetchSemanticsNodes().isNotEmpty() }
        compose.waitUntil(timeoutMillis = 5_000) { compose.onAllNodesWithTag(kernelChatTag("c1")).fetchSemanticsNodes().isNotEmpty() }
        assertThat(opened).isEmpty()
    }
}
