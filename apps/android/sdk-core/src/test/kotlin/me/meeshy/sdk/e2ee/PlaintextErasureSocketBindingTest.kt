package me.meeshy.sdk.e2ee

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import me.meeshy.sdk.conversation.runHarnessTest
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageSender
import me.meeshy.sdk.model.ConversationClosedSocketEvent
import me.meeshy.sdk.model.ConversationDeletedSocketEvent
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * #14655 — une conversation supprimée ou fermée pendant que le fil est FERMÉ (aucun `ChatRealtimeController` attaché)
 * s'inscrit quand même dans la file durable : le coffre se videra. #24341 — ce que la passerelle annonce d'un MESSAGE n'y
 * entre plus : cette liaison n'écoute même plus la famille « fil ».
 */
@RunWith(RobolectricTestRunner::class)
class PlaintextErasureSocketBindingTest {

    /** La liaison écrit sur ses propres coroutines (Room a son exécuteur) : on attend l'écriture, en temps réel. */
    private suspend fun <T : Any> eventually(read: suspend () -> T?): T = withContext(Dispatchers.Default) {
        withTimeout(5_000) {
            var value = read()
            while (value == null) {
                delay(20)
                value = read()
            }
            value
        }
    }

    private fun sealed(id: String, author: String, cid: String? = null) = ApiMessage(
        id = id, conversationId = "c1", senderId = "p_$author", sender = ApiMessageSender(userId = author),
        content = "[Encrypted]", isEncrypted = true, encryptionMode = "e2ee", clientMessageId = cid,
        createdAt = "2026-11-01T09:00:00Z",
    )

    @Test
    fun `a conversation deleted or closed with the thread closed is recorded, and no message of another is`() = runHarnessTest { harness ->
        harness.seedSynced(sealed("m1", "me", cid = "cid_1"))
        val deleted = MutableSharedFlow<ConversationDeletedSocketEvent>(extraBufferCapacity = 8)
        val closed = MutableSharedFlow<ConversationClosedSocketEvent>(extraBufferCapacity = 8)
        val ledger = PlaintextErasureLedger(harness.database, harness.clock) { "me" }
        val binding = PlaintextErasureSocketBinding(deleted, closed, ledger, CoroutineScope(Dispatchers.Unconfined))

        binding.attach()
        deleted.emit(ConversationDeletedSocketEvent("c7"))
        closed.emit(ConversationClosedSocketEvent("c8", closedBy = "alice"))

        val pending = eventually { ledger.pending("me", 100).takeIf { it.size == 2 } }
        binding.detach()
        assertThat(pending.mapNotNull { it.conversationId }).containsExactly("c7", "c8")
        assertThat(pending.flatMap { it.messageKeys("me") }).isEmpty()
        assertThat(harness.database.messageDao().find("m1")).isNotNull()
    }
}
