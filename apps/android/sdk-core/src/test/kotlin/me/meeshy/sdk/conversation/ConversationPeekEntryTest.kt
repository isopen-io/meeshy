package me.meeshy.sdk.conversation

import io.mockk.coVerify
import io.mockk.mockk
import io.mockk.verify
import io.mockk.verifyOrder
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.socket.ConversationPeekingReporter
import me.meeshy.sdk.socket.ConversationViewingReporter
import org.junit.Test

class ConversationPeekEntryTest {

    private val peeking: ConversationPeekingReporter = mockk(relaxed = true)
    private val viewing: ConversationViewingReporter = mockk(relaxed = true)
    private val conversations: ConversationRepository = mockk(relaxed = true)
    private val entry = ConversationPeekEntry(peeking, viewing, conversations)

    @Test
    fun `entrer arrete l'epiage puis annonce le regard, sortir le retire`() {
        entry.enter("c1")
        verifyOrder {
            peeking.conversationEntered("c1")
            viewing.conversationOpened("c1")
        }

        entry.leave("c1")
        verify(exactly = 1) { viewing.conversationClosed("c1") }
    }

    @Test
    fun `la lecture normale s'applique une fois entre`() = runTest {
        entry.markRead("c1")
        coVerify(exactly = 1) { conversations.markReadOptimistic("c1", any()) }
    }
}
