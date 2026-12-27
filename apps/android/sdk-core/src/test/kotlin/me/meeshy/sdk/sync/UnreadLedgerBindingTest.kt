package me.meeshy.sdk.sync

import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.conversation.ConversationReadLedgerStore
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.UnreadUpdateEvent
import me.meeshy.sdk.model.socket.ServerCapabilities
import me.meeshy.sdk.notification.ActiveConversationStore
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.MessageSocketManager
import me.meeshy.sdk.socket.SocketManager
import org.junit.Test

/** #26650 — combien d'accusés de réception partent pour les messages que la socket livre. */
@OptIn(ExperimentalCoroutinesApi::class)
class UnreadLedgerBindingTest {

    private class Rig(private val test: TestScope, capabilities: Set<String>) {
        val sent = mutableListOf<String>()
        private val arrivals = MutableSharedFlow<ApiMessage>(extraBufferCapacity = 8)
        private val binding = UnreadLedgerBinding(
            socket = mockk<MessageSocketManager> {
                every { messageReceived } returns arrivals
                every { unreadUpdated } returns MutableSharedFlow<UnreadUpdateEvent>()
            },
            connection = mockk<SocketManager> { every { serverCapabilities } returns MutableStateFlow(capabilities) },
            store = mockk<ConversationReadLedgerStore>(relaxed = true),
            active = ActiveConversationStore(),
            coalescer = ReceiptCoalescer(
                scope = test.backgroundScope,
                quota = ReceiptQuota(),
                isOnline = { true },
                nowMillis = { test.currentTime },
                send = { sent += it },
            ),
            session = mockk<SessionRepository> { every { currentUserId } returns "me" },
            io = StandardTestDispatcher(test.testScheduler),
        )

        fun receive(vararg messages: ApiMessage) {
            binding.attach()
            test.runCurrent()
            messages.forEach { arrivals.tryEmit(it) }
            test.advanceTimeBy(ReceiptCoalescer.DEFAULT_WINDOW_MILLIS + 1)
            binding.detach()
        }
    }

    private fun message(id: String, conversationId: String, type: String = "text", sender: String = "other") =
        ApiMessage(id = id, conversationId = conversationId, senderId = sender, messageType = type)

    @Test
    fun `une passerelle qui remet elle-meme ne recoit aucun accuse`() = runTest {
        val rig = Rig(this, setOf(ServerCapabilities.AUTO_DELIVERY))

        rig.receive(message("m1", "c1"), message("m2", "c2"))

        assertThat(rig.sent).isEmpty()
    }

    @Test
    fun `une passerelle anterieure recoit un accuse par conversation`() = runTest {
        val rig = Rig(this, emptySet())

        rig.receive(message("m1", "c1"), message("m2", "c1"), message("m3", "c2"), message("m4", "c3", sender = "me"))

        assertThat(rig.sent).containsExactly("c1", "c2")
    }

    @Test
    fun `un avis systeme garde son accuse sous la capacite`() = runTest {
        val rig = Rig(this, setOf(ServerCapabilities.AUTO_DELIVERY))

        rig.receive(message("m1", "c1"), message("m2", "c2", type = "system"))

        assertThat(rig.sent).containsExactly("c2")
    }
}
