package me.meeshy.app.conversations

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ConversationHeaderActionsTest {

    @Test
    fun `neither lock affordance active - only the four iOS-parity actions show, in order`() {
        assertThat(conversationHeaderActions(canUnlockAll = false, hasMasterPin = false)).containsExactly(
            ConversationHeaderAction.FRIENDS_MAP,
            ConversationHeaderAction.FRIENDS,
            ConversationHeaderAction.CREATE_SHARE_LINK,
            ConversationHeaderAction.NEW_CONVERSATION,
        ).inOrder()
    }

    @Test
    fun `canUnlockAll only - unlock leads, then the four parity actions`() {
        assertThat(conversationHeaderActions(canUnlockAll = true, hasMasterPin = false)).containsExactly(
            ConversationHeaderAction.UNLOCK_ALL,
            ConversationHeaderAction.FRIENDS_MAP,
            ConversationHeaderAction.FRIENDS,
            ConversationHeaderAction.CREATE_SHARE_LINK,
            ConversationHeaderAction.NEW_CONVERSATION,
        ).inOrder()
    }

    @Test
    fun `hasMasterPin only - lock menu leads, then the four parity actions`() {
        assertThat(conversationHeaderActions(canUnlockAll = false, hasMasterPin = true)).containsExactly(
            ConversationHeaderAction.LOCK_SECURITY_MENU,
            ConversationHeaderAction.FRIENDS_MAP,
            ConversationHeaderAction.FRIENDS,
            ConversationHeaderAction.CREATE_SHARE_LINK,
            ConversationHeaderAction.NEW_CONVERSATION,
        ).inOrder()
    }

    @Test
    fun `both lock affordances active - both lead, then the four parity actions, never reordered`() {
        assertThat(conversationHeaderActions(canUnlockAll = true, hasMasterPin = true)).containsExactly(
            ConversationHeaderAction.UNLOCK_ALL,
            ConversationHeaderAction.LOCK_SECURITY_MENU,
            ConversationHeaderAction.FRIENDS_MAP,
            ConversationHeaderAction.FRIENDS,
            ConversationHeaderAction.CREATE_SHARE_LINK,
            ConversationHeaderAction.NEW_CONVERSATION,
        ).inOrder()
    }

    @Test
    fun `the friends map then the Friends view sit before the two creation gestures (#21316)`() {
        val actions = conversationHeaderActions(canUnlockAll = false, hasMasterPin = false)

        assertThat(actions.indexOf(ConversationHeaderAction.FRIENDS_MAP)).isEqualTo(0)
        assertThat(actions.indexOf(ConversationHeaderAction.FRIENDS)).isEqualTo(1)
    }
}
