package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiConversation
import org.junit.Test

/**
 * #23632 — l'appel lancé depuis le fil porte la conversation de groupe que la conversation OUVERTE déclare : un groupe
 * en est une, un 1:1 n'en est jamais une, qu'il soit `direct` ou du type hérité `dm` (qui perdrait sinon son `bye`
 * in-band), et une conversation pas encore lue non plus.
 */
class ChatCallRequestTest {

    private fun requestFrom(type: String): ChatCallRequest {
        val state = ChatOpenedConversation(ApiConversation(id = "c-1", type = type), viewer = null).applyTo(ChatUiState())
        return ChatCallRequest.of(state, peerName = "Ada", isVideo = true)
    }

    @Test
    fun `#23632 a call placed from a group conversation declares its group conversation`() {
        assertThat(requestFrom("group").isGroupConversation).isTrue()
        assertThat(requestFrom("community").isGroupConversation).isTrue()
    }

    @Test
    fun `#23632 a call placed from a one-to-one, direct or legacy dm, declares no group conversation`() {
        assertThat(requestFrom("direct").isGroupConversation).isFalse()
        assertThat(requestFrom("dm").isGroupConversation).isFalse()
        assertThat(requestFrom("DM").isGroupConversation).isFalse()
    }

    @Test
    fun `#23632 a call placed before the conversation is read declares no group conversation`() {
        assertThat(ChatCallRequest.of(ChatUiState(), peerName = "Ada", isVideo = false).isGroupConversation).isFalse()
    }

    @Test
    fun `#23632 the request keeps the name and the media the header asked for`() {
        assertThat(requestFrom("group")).isEqualTo(ChatCallRequest(peerName = "Ada", isVideo = true, isGroupConversation = true))
    }
}
