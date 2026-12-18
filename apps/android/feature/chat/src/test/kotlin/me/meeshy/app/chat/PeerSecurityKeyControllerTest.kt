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
import me.meeshy.feature.chat.R
import me.meeshy.sdk.e2ee.libsignal.PeerSecurityKeyChanges
import me.meeshy.sdk.e2ee.libsignal.PeerSecurityKeyEvent
import org.junit.Test

/** #18982, #24342 — une clé de contact remplacée ou un appareil ajouté se dit dans le fil chiffré, jusqu'à ce que ce soit lu. */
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

    private fun changes(event: PeerSecurityKeyEvent) = mockk<PeerSecurityKeyChanges> { every { this@mockk.event } returns event }

    @Test
    fun `a device added to the contact's account is said as such, not as a changed key`() = runTest {
        val added = changes(PeerSecurityKeyEvent.DEVICE_ADDED)
        controller.attach(FakeHost(backgroundScope, MutableStateFlow(sealedDirect)))
        unread.value = added
        runCurrent()

        val shown = requireNotNull(controller.banner.value)

        assertThat(shown.peerFirstName).isEqualTo("Alice")
        assertThat(shown.wording).isEqualTo(
            PeerSecurityKeyWording(
                named = R.string.chat_security_device_added,
                anonymous = R.string.chat_security_device_added_anonymous,
                detail = R.string.chat_security_device_added_detail,
            ),
        )
    }

    @Test
    fun `a replaced key keeps the sentence of a changed security key`() = runTest {
        controller.attach(FakeHost(backgroundScope, MutableStateFlow(sealedDirect)))
        unread.value = changes(PeerSecurityKeyEvent.KEY_REPLACED)
        runCurrent()

        assertThat(requireNotNull(controller.banner.value).wording).isEqualTo(
            PeerSecurityKeyWording(
                named = R.string.chat_security_key_changed,
                anonymous = R.string.chat_security_key_changed_anonymous,
                detail = R.string.chat_security_key_changed_detail,
            ),
        )
    }

    @Test
    fun `reading the banner marks read only what it showed, and what arrived meanwhile is said next`() = runTest {
        val added = changes(PeerSecurityKeyEvent.DEVICE_ADDED)
        val replacedMeanwhile = changes(PeerSecurityKeyEvent.KEY_REPLACED)
        controller.attach(FakeHost(backgroundScope, MutableStateFlow(sealedDirect)))
        unread.value = added
        runCurrent()
        val shown = requireNotNull(controller.banner.value)
        unread.value = replacedMeanwhile
        runCurrent()

        controller.markRead(shown)
        runCurrent()

        coVerify(exactly = 1) { alerts.markRead(added) }
        coVerify(exactly = 0) { alerts.markRead(replacedMeanwhile) }
        assertThat(requireNotNull(controller.banner.value).changes).isSameInstanceAs(replacedMeanwhile)
    }

    @Test
    fun `a readable conversation says nothing of encryption keys`() = runTest {
        unread.value = change
        controller.attach(FakeHost(backgroundScope, MutableStateFlow(sealedDirect.copy(encryptionMode = "server"))))
        runCurrent()

        assertThat(controller.banner.value).isNull()
    }
}
