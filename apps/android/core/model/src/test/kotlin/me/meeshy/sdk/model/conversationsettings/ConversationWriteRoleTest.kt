package me.meeshy.sdk.model.conversationsettings

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ConversationWriteRoleTest {

    @Test
    fun `chaque valeur servie se relit, une absence vaut tout le monde et une valeur inconnue la plus fermee`() {
        ConversationWriteRole.entries.forEach { assertThat(ConversationWriteRole.of(it.wire)).isEqualTo(it) }
        assertThat(ConversationWriteRole.of("ADMIN")).isEqualTo(ConversationWriteRole.ADMINS)
        assertThat(ConversationWriteRole.of(null)).isEqualTo(ConversationWriteRole.EVERYONE)
        assertThat(ConversationWriteRole.of("demain")).isEqualTo(ConversationWriteRole.CREATOR)
    }

    @Test
    fun `le mode annonce reserve l ecriture aux administrateurs, quel que soit le role regle`() {
        assertThat(ConversationWriteRole.inForce(ConversationWriteRole.EVERYONE, isAnnouncement = true)).isEqualTo(ConversationWriteRole.ADMINS)
        assertThat(ConversationWriteRole.inForce(ConversationWriteRole.CREATOR, isAnnouncement = true)).isEqualTo(ConversationWriteRole.ADMINS)
        assertThat(ConversationWriteRole.inForce(ConversationWriteRole.MEMBERS, isAnnouncement = false)).isEqualTo(ConversationWriteRole.MEMBERS)
    }
}
