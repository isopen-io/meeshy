package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiParticipant
import me.meeshy.sdk.model.ServedProfileDecor
import me.meeshy.sdk.model.ServedProfileDecorItem
import org.junit.Test

class ChatHeaderAvatarDoorTest {

    @Test
    fun `un direct avec pair ouvre le profil et propose le menu d'appui long`() {
        val door = ChatHeaderAvatarDoor.resolve(isDirect = true, isGuest = false, peerUserId = "u2", hasConversation = true)
        assertThat(door).isEqualTo(ChatHeaderAvatarDoor.PROFILE)
        assertThat(door.hasLongPressMenu).isTrue()
    }

    @Test
    fun `un direct sans pair connu ouvre les details`() {
        assertThat(ChatHeaderAvatarDoor.resolve(true, false, null, true)).isEqualTo(ChatHeaderAvatarDoor.DETAILS)
        assertThat(ChatHeaderAvatarDoor.resolve(true, false, "", true)).isEqualTo(ChatHeaderAvatarDoor.DETAILS)
    }

    @Test
    fun `un groupe ouvre les details sans menu d'appui long`() {
        val door = ChatHeaderAvatarDoor.resolve(isDirect = false, isGuest = false, peerUserId = null, hasConversation = true)
        assertThat(door).isEqualTo(ChatHeaderAvatarDoor.DETAILS)
        assertThat(door.hasLongPressMenu).isFalse()
    }

    @Test
    fun `un invite ou une conversation pas encore chargee garde la bascule`() {
        assertThat(ChatHeaderAvatarDoor.resolve(true, true, "u2", true)).isEqualTo(ChatHeaderAvatarDoor.TOGGLE)
        assertThat(ChatHeaderAvatarDoor.resolve(false, false, null, false)).isEqualTo(ChatHeaderAvatarDoor.TOGGLE)
    }

    @Test
    fun `les non-lus du retour excluent la conversation ouverte et ne sont jamais negatifs`() {
        val direct = ApiConversation(
            id = "c1",
            type = "direct",
            avatar = "conv.png",
            unreadCount = 3,
            participants = listOf(
                ApiParticipant(id = "p1", userId = "me", username = "moi"),
                ApiParticipant(id = "p2", userId = "u2", username = "fatima", displayName = "Fatima", avatar = "fatima.png"),
            ),
        )
        val state = ChatHeaderController.headerStateOf(direct, totalUnread = 10, readerId = "me")
        assertThat(state.otherConversationsUnread).isEqualTo(7)
        assertThat(state.avatarUrl).isEqualTo("fatima.png")
        assertThat(state.peerUsername).isEqualTo("fatima")
        assertThat(state.peerDisplayName).isEqualTo("Fatima")
        assertThat(ChatHeaderController.headerStateOf(direct, totalUnread = 1, readerId = "me").otherConversationsUnread)
            .isEqualTo(0)
    }

    @Test
    fun `un groupe montre la photo de la conversation et aucun pair`() {
        val group = ApiConversation(id = "g", type = "group", avatar = "g.png")
        val state = ChatHeaderController.headerStateOf(group, totalUnread = 4, readerId = "me")
        assertThat(state.avatarUrl).isEqualTo("g.png")
        assertThat(state.peerUsername).isNull()
        assertThat(state.otherConversationsUnread).isEqualTo(4)
    }

    @Test
    fun `l'en-tete porte le contour du pair d'un direct, celui d'aucun membre d'un groupe (#26878)`() {
        val ring = ServedProfileDecorItem(pack = "contours", item = "anneau")
        val members = listOf(
            ApiParticipant(id = "p1", userId = "me", username = "moi", profileDecor = ServedProfileDecor(avatarRing = ring.copy(item = "le-mien"))),
            ApiParticipant(id = "p2", userId = "u2", username = "fatima", profileDecor = ServedProfileDecor(avatarRing = ring)),
        )
        fun ringOf(type: String, participants: List<ApiParticipant>) = ChatHeaderController
            .headerStateOf(ApiConversation(id = "c1", type = type, participants = participants), totalUnread = 0, readerId = "me").avatarRing

        assertThat(ringOf("direct", members)).isEqualTo(ring)
        assertThat(ringOf("direct", members.map { it.copy(profileDecor = null) })).isNull()
        assertThat(ringOf("group", members)).isNull()
    }

    @Test
    fun `l'en-tete sait nommer qui epie avec les membres deja servis`() {
        val group = ApiConversation(
            id = "g",
            type = "group",
            title = "Équipe",
            participants = listOf(ApiParticipant(id = "p1", userId = "u1", displayName = "Awa")),
        )
        val subject = requireNotNull(ChatHeaderController.headerStateOf(group, totalUnread = 0, readerId = "me").peekSubject)
        assertThat(subject.conversationId).isEqualTo("g")
        assertThat(subject.name).isEqualTo("Équipe")
        assertThat(subject.peerUserId).isNull()
        assertThat(subject.nameOf("u1")).isEqualTo("Awa")
    }
}

class ChatHeaderEncryptionBadgeTest {

    @Test
    fun `le regime se lit sans casse ni blancs et un mode inconnu ne s'annonce pas`() {
        assertThat(ChatHeaderEncryptionBadge.of(" E2EE ")).isEqualTo(ChatHeaderEncryptionBadge.END_TO_END)
        assertThat(ChatHeaderEncryptionBadge.of("server")).isEqualTo(ChatHeaderEncryptionBadge.SERVER)
        assertThat(ChatHeaderEncryptionBadge.of("hybrid")).isEqualTo(ChatHeaderEncryptionBadge.SERVER)
        assertThat(ChatHeaderEncryptionBadge.of("plain")).isNull()
        assertThat(ChatHeaderEncryptionBadge.of(null)).isNull()
    }
}
