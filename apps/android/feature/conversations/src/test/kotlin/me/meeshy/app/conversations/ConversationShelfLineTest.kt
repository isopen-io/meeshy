package me.meeshy.app.conversations

import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.conversations.R
import me.meeshy.sdk.model.conversationlist.ConversationListScope
import me.meeshy.sdk.model.conversationlist.ConversationShelf
import me.meeshy.sdk.model.lock.ConversationShelter
import org.junit.Test

class ConversationShelfLineTest {

    private fun line(shelf: ConversationShelf, state: ConversationListUiState, isOpen: Boolean = false) =
        ConversationShelfLine.of(shelf, state, isOpen)

    @Test
    fun `Archives counts its chats, or says it is empty even while open`() {
        assertThat(line(ConversationShelf.ARCHIVES, ConversationListUiState(archivedCount = 4)))
            .isEqualTo(ConversationShelfLine(subtitle = null, badge = 4))
        assertThat(line(ConversationShelf.ARCHIVES, ConversationListUiState(), isOpen = true))
            .isEqualTo(ConversationShelfLine(R.string.conversations_shelf_archives_empty, badge = null))
    }

    @Test
    fun `Protected chats counts what is unread, and says how to protect one while there is none`() {
        val some = ConversationListUiState(
            scope = ConversationListScope(shelter = ConversationShelter(protectedIds = setOf("c1"))),
            protectedUnread = 2,
        )

        assertThat(line(ConversationShelf.PROTECTED, some)).isEqualTo(ConversationShelfLine(subtitle = null, badge = 2))
        assertThat(line(ConversationShelf.PROTECTED, some, isOpen = true).subtitle).isEqualTo(R.string.conversations_shelf_back)
        assertThat(line(ConversationShelf.PROTECTED, ConversationListUiState()).subtitle)
            .isEqualTo(R.string.conversations_shelf_protected_how)
    }

    @Test
    fun `the Kernel entry never tells how many chats it keeps`() {
        val kept = ConversationListUiState(
            scope = ConversationListScope(shelter = ConversationShelter(kernelIds = setOf("c1", "c2"))),
        )

        assertThat(line(ConversationShelf.KERNEL, kept))
            .isEqualTo(ConversationShelfLine(R.string.conversations_shelf_kernel_code, badge = null))
    }
}
