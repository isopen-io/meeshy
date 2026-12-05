package me.meeshy.sdk.model.conversationlist

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ConversationHeaderActionsTest {

    @Test
    fun `aucun verrou actif - seules les quatre actions de parite iOS, dans l'ordre`() {
        assertThat(conversationHeaderActions(canUnlockAll = false, hasMasterPin = false)).containsExactly(
            ConversationHeaderAction.FRIENDS_MAP,
            ConversationHeaderAction.FRIENDS,
            ConversationHeaderAction.CREATE_SHARE_LINK,
            ConversationHeaderAction.NEW_CONVERSATION,
        ).inOrder()
    }

    @Test
    fun `une conversation verrouillee range Tout deverrouiller derriere le menu de securite, jamais dans un disque a part`() {
        assertThat(conversationHeaderActions(canUnlockAll = true, hasMasterPin = false)).containsExactly(
            ConversationHeaderAction.LOCK_SECURITY_MENU,
            ConversationHeaderAction.FRIENDS_MAP,
            ConversationHeaderAction.FRIENDS,
            ConversationHeaderAction.CREATE_SHARE_LINK,
            ConversationHeaderAction.NEW_CONVERSATION,
        ).inOrder()
    }

    @Test
    fun `un code principal fait paraitre le menu de securite en tete`() {
        assertThat(conversationHeaderActions(canUnlockAll = false, hasMasterPin = true)).containsExactly(
            ConversationHeaderAction.LOCK_SECURITY_MENU,
            ConversationHeaderAction.FRIENDS_MAP,
            ConversationHeaderAction.FRIENDS,
            ConversationHeaderAction.CREATE_SHARE_LINK,
            ConversationHeaderAction.NEW_CONVERSATION,
        ).inOrder()
    }

    @Test
    fun `les deux verrous actifs ne posent qu'un seul menu de securite`() {
        val actions = conversationHeaderActions(canUnlockAll = true, hasMasterPin = true)

        assertThat(actions.count { it == ConversationHeaderAction.LOCK_SECURITY_MENU }).isEqualTo(1)
        assertThat(actions).hasSize(5)
    }

    @Test
    fun `la carte des amis puis la vue Amis precedent les deux gestes de creation (#21316)`() {
        val actions = conversationHeaderActions(canUnlockAll = false, hasMasterPin = false)

        assertThat(actions.indexOf(ConversationHeaderAction.FRIENDS_MAP)).isEqualTo(0)
        assertThat(actions.indexOf(ConversationHeaderAction.FRIENDS)).isEqualTo(1)
    }

    @Test
    fun `la nouvelle conversation est la seule action principale, toujours la derniere`() {
        val actions = conversationHeaderActions(canUnlockAll = true, hasMasterPin = true)

        assertThat(actions.last()).isEqualTo(ConversationHeaderAction.NEW_CONVERSATION)
        assertThat(actions.filter { it.isPrimary }).containsExactly(ConversationHeaderAction.NEW_CONVERSATION)
    }
}
