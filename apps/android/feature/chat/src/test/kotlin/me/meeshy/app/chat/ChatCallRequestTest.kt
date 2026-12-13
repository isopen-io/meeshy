package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiParticipant
import org.junit.Test

/**
 * #23632 — l'appel lancé depuis le fil porte la conversation de groupe que la conversation OUVERTE déclare (son entrée
 * d'appel) : un groupe en est une, un 1:1 n'en est jamais une, qu'il soit `direct` ou du type hérité `dm` (qui perdrait
 * sinon son `bye` in-band), et une conversation pas encore lue non plus.
 */
class ChatCallRequestTest {

    private fun requestFrom(type: String): ChatCallRequest {
        val conversation = ApiConversation(
            id = "c-1",
            type = type,
            participants = listOf(ApiParticipant(id = "p-ada", userId = "ada")),
        )
        return ChatCallRequest.of(ChatOpenedConversation(conversation, viewer = null).callEntry, peerName = "Ada", isVideo = true)
    }

    @Test
    fun `#23632 a call placed from a group conversation declares its group conversation`() {
        assertThat(requestFrom("group").isGroupConversation).isTrue()
        assertThat(requestFrom("public").isGroupConversation).isTrue()
    }

    @Test
    fun `#23632 a call placed from a one-to-one, direct or legacy dm, declares no group conversation`() {
        assertThat(requestFrom("direct").isGroupConversation).isFalse()
        assertThat(requestFrom("dm").isGroupConversation).isFalse()
        assertThat(requestFrom("DM").isGroupConversation).isFalse()
    }

    @Test
    fun `#23632 a call placed before the conversation is read declares no group conversation`() {
        assertThat(ChatCallRequest.of(null, peerName = "Ada", isVideo = false).isGroupConversation).isFalse()
    }

    @Test
    fun `#23632 the request keeps the name and the media the header asked for`() {
        assertThat(requestFrom("group")).isEqualTo(ChatCallRequest(peerName = "Ada", isVideo = true, isGroupConversation = true))
    }
}
