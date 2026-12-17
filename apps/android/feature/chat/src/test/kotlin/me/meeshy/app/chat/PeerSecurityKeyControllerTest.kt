package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.e2ee.libsignal.PeerSecurityKeyAlerts
import me.meeshy.sdk.e2ee.libsignal.PeerSecurityKeyChanges
import org.junit.Test

/** #18982 — une clé de contact remplacée se dit dans le fil chiffré, jusqu'à ce qu'elle soit lue. */
@OptIn(ExperimentalCoroutinesApi::class)
class PeerSecurityKeyControllerTest {

    private class FakeHost(override val scope: CoroutineScope, val ui: MutableStateFlow<ChatUiState>) : ChatControllerHost {
        override val conversationId = "sealed"
        override val uiState: StateFlow<ChatUiState> = ui
        override val messages: StateFlow<List<LocalMessage>> = MutableStateFlow(emptyList())
        override fun reportError(message: String?) = Unit
    }

    private val sealedDirect = ChatUiState(
        conversationId = "sealed",
        conversationTitle = "Alice Martin",
        directPeerUserId = "peer",
        encryptionMode = "e2ee",
    )

    private val change = mockk<PeerSecurityKeyChanges>()
    private val unread = MutableStateFlow<PeerSecurityKeyChanges?>(null)
    private val alerts = mockk<PeerSecurityKeyAlerts>(relaxed = true) { every { unread("peer") } returns unread }
    private val controller = PeerSecurityKeyController(alerts)

    @Test
    fun `a replaced key is said with the contact's first name, and goes away once read`() = runTest {
        controller.attach(FakeHost(backgroundScope, MutableStateFlow(sealedDirect)))
        runCurrent()
        assertThat(controller.banner.value).isNull()

        unread.value = change
        runCurrent()
        val shown = requireNotNull(controller.banner.value)
        assertThat(shown.peerFirstName).isEqualTo("Alice")

        controller.markRead(shown)
        runCurrent()
        coVerify(exactly = 1) { alerts.markRead(change) }
        unread.value = null
        runCurrent()
        assertThat(controller.banner.value).isNull()
    }

    @Test
    fun `a readable conversation says nothing of encryption keys`() = runTest {
        unread.value = change
        controller.attach(FakeHost(backgroundScope, MutableStateFlow(sealedDirect.copy(encryptionMode = "server"))))
        runCurrent()

        assertThat(controller.banner.value).isNull()
    }
}
