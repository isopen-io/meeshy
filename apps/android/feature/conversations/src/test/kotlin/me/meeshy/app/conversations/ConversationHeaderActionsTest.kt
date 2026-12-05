package me.meeshy.app.conversations

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ConversationHeaderActionsTest {

    @Test
    fun `neither lock affordance active - only the three iOS-parity actions show, in order`() {
        assertThat(conversationHeaderActions(canUnlockAll = false, hasMasterPin = false)).containsExactly(
            ConversationHeaderAction.FRIENDS_MAP,
            ConversationHeaderAction.FRIENDS,
            ConversationHeaderAction.NEW_CONVERSATION,
        ).inOrder()
    }

    @Test
    fun `canUnlockAll only - unlock leads, then the three parity actions`() {
        assertThat(conversationHeaderActions(canUnlockAll = true, hasMasterPin = false)).containsExactly(
            ConversationHeaderAction.UNLOCK_ALL,
            ConversationHeaderAction.FRIENDS_MAP,
            ConversationHeaderAction.FRIENDS,
            ConversationHeaderAction.NEW_CONVERSATION,
        ).inOrder()
    }

    @Test
    fun `hasMasterPin only - lock menu leads, then the three parity actions`() {
        assertThat(conversationHeaderActions(canUnlockAll = false, hasMasterPin = true)).containsExactly(
            ConversationHeaderAction.LOCK_SECURITY_MENU,
            ConversationHeaderAction.FRIENDS_MAP,
            ConversationHeaderAction.FRIENDS,
            ConversationHeaderAction.NEW_CONVERSATION,
        ).inOrder()
    }

    @Test
    fun `both lock affordances active - both lead, then the three parity actions, never reordered`() {
        assertThat(conversationHeaderActions(canUnlockAll = true, hasMasterPin = true)).containsExactly(
            ConversationHeaderAction.UNLOCK_ALL,
            ConversationHeaderAction.LOCK_SECURITY_MENU,
            ConversationHeaderAction.FRIENDS_MAP,
            ConversationHeaderAction.FRIENDS,
            ConversationHeaderAction.NEW_CONVERSATION,
        ).inOrder()
    }

    @Test
    fun `the friends map then the Friends view sit before the two creation gestures (#21316)`() {
        val actions = conversationHeaderActions(canUnlockAll = false, hasMasterPin = false)

        assertThat(actions.indexOf(ConversationHeaderAction.FRIENDS_MAP)).isEqualTo(0)
        assertThat(actions.indexOf(ConversationHeaderAction.FRIENDS)).isEqualTo(1)
    }

    @Test
    fun `the share link has no top-level disc - it lives in the long-press menu of plus, like iOS (#21857)`() {
        val actions = conversationHeaderActions(canUnlockAll = true, hasMasterPin = true)

        assertThat(actions.map { it.name }).doesNotContain("CREATE_SHARE_LINK")
        assertThat(actions.last()).isEqualTo(ConversationHeaderAction.NEW_CONVERSATION)
    }
}
