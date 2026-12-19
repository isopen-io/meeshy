package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiParticipant
import me.meeshy.sdk.model.call.ActiveCallMetadata
import me.meeshy.sdk.model.call.ActiveCallSession
import org.junit.Test

/**
 * #23745 — rejoindre depuis le fil un appel en cours déclare la conversation de groupe par la même règle qu'un appel
 * lancé du fil : un groupe en est une, un 1:1 (`direct`, `dm`) n'en est jamais une, une conversation pas encore lue
 * non plus. L'identifiant et le média restent ceux de la session serveur.
 */
class ChatRejoinRequestTest {

    private val session = ActiveCallSession(
        id = "call-7",
        conversationId = "c-1",
        mode = "p2p",
        status = "active",
        metadata = ActiveCallMetadata(type = "video"),
    )

    private fun rejoinFrom(type: String): ChatRejoinRequest {
        val conversation = ApiConversation(
            id = "c-1",
            type = type,
            participants = listOf(ApiParticipant(id = "p-ada", userId = "ada")),
        )
        return ChatRejoinRequest.of(ChatOpenedConversation(conversation, viewer = null).callEntry, session, peerName = "Design")
    }

    @Test
    fun `#23745 rejoining from a group conversation declares its group conversation`() {
        assertThat(rejoinFrom("group").call.isGroupConversation).isTrue()
        assertThat(rejoinFrom("public").call.isGroupConversation).isTrue()
    }

    @Test
    fun `#23745 rejoining from a one-to-one, direct or legacy dm, declares no group conversation`() {
        assertThat(rejoinFrom("direct").call.isGroupConversation).isFalse()
        assertThat(rejoinFrom("dm").call.isGroupConversation).isFalse()
        assertThat(rejoinFrom("DM").call.isGroupConversation).isFalse()
    }

    @Test
    fun `#23745 rejoining before the conversation is read declares no group conversation`() {
        assertThat(ChatRejoinRequest.of(null, session, peerName = "Ada").call.isGroupConversation).isFalse()
    }

    @Test
    fun `#23745 the rejoin is the request a call placed from the same conversation would make, on the server call`() {
        val placed = ChatCallRequest.of(
            ChatOpenedConversation(ApiConversation(id = "c-1", type = "group"), viewer = null).callEntry,
            peerName = "Design",
            isVideo = true,
        )

        assertThat(rejoinFrom("group")).isEqualTo(ChatRejoinRequest(callId = "call-7", call = placed))
    }
}
