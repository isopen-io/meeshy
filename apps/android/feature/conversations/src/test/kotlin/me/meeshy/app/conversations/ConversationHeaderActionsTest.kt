package me.meeshy.app.conversations

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * L'en-tête Chats porte les trois disques d'iOS et rien d'autre (#21857) : la carte des amis et des proches, la vue
 * Amis, puis « + ». Le lien de partage vit dans l'appui long du « + » ; « Tout déverrouiller » et le code maître
 * vivent dans les Réglages (`SecurityLockSection`), comme sur iOS.
 */
class ConversationHeaderActionsTest {

    @Test
    fun `the header carries exactly the three iOS discs, in order`() {
        assertThat(conversationHeaderActions()).containsExactly(
            ConversationHeaderAction.FRIENDS_MAP,
            ConversationHeaderAction.FRIENDS,
            ConversationHeaderAction.NEW_CONVERSATION,
        ).inOrder()
    }

    @Test
    fun `neither the share link nor the lock affordances have a disc of their own`() {
        assertThat(ConversationHeaderAction.entries.map { it.name })
            .containsNoneOf("CREATE_SHARE_LINK", "UNLOCK_ALL", "LOCK_SECURITY_MENU")
    }
}
