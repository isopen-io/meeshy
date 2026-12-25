package me.meeshy.sdk.model.conversationoptions

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** « Notifications » en une ligne : Toutes, Mentions, Aucune, à la place du muet et de « mentions seulement ». */
class ConversationNotificationChoiceTest {

    @Test
    fun `le choix se lit des deux preferences, le muet l emporte`() {
        assertThat(ConversationNotificationChoice.of(ConversationOptionsValues())).isEqualTo(ConversationNotificationChoice.ALL)
        assertThat(ConversationNotificationChoice.of(ConversationOptionsValues(mentionsOnly = true))).isEqualTo(ConversationNotificationChoice.MENTIONS)
        assertThat(ConversationNotificationChoice.of(ConversationOptionsValues(isMuted = true))).isEqualTo(ConversationNotificationChoice.NONE)
        assertThat(ConversationNotificationChoice.of(ConversationOptionsValues(isMuted = true, mentionsOnly = true)))
            .isEqualTo(ConversationNotificationChoice.NONE)
    }

    @Test
    fun `chaque choix ecrit les deux preferences et se relit pareil`() {
        ConversationNotificationChoice.entries.forEach { choice ->
            val before = ConversationOptionsValues(isMuted = true, mentionsOnly = true, isPinned = true)

            val after = ConversationOptionsEdit.Notifications(choice).applyTo(before)

            assertThat(ConversationNotificationChoice.of(after)).isEqualTo(choice)
            assertThat(after.isPinned).isTrue()
        }
        assertThat(ConversationNotificationChoice.ALL.mentionsOnly).isFalse()
        assertThat(ConversationNotificationChoice.NONE.mentionsOnly).isFalse()
    }

    @Test
    fun `les mentions ne se proposent que dans un groupe, sauf si le reglage est deja pose`() {
        assertThat(ConversationNotificationChoice.offered(isDirect = false, current = ConversationNotificationChoice.ALL))
            .containsExactly(ConversationNotificationChoice.ALL, ConversationNotificationChoice.MENTIONS, ConversationNotificationChoice.NONE).inOrder()
        assertThat(ConversationNotificationChoice.offered(isDirect = true, current = ConversationNotificationChoice.ALL))
            .containsExactly(ConversationNotificationChoice.ALL, ConversationNotificationChoice.NONE).inOrder()
        assertThat(ConversationNotificationChoice.offered(isDirect = true, current = ConversationNotificationChoice.MENTIONS))
            .contains(ConversationNotificationChoice.MENTIONS)
    }

    @Test
    fun `le geste suivant remplace le precedent dans l affichage`() {
        val overlay = ConversationOptionsOverlay()
            .pending(ConversationOptionsEdit.Notifications(ConversationNotificationChoice.NONE))
            .pending(ConversationOptionsEdit.Notifications(ConversationNotificationChoice.MENTIONS))

        assertThat(ConversationNotificationChoice.of(overlay.displayed(ConversationOptionsValues()))).isEqualTo(ConversationNotificationChoice.MENTIONS)
    }
}
