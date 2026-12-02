package me.meeshy.sdk.model.origin

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.conversationlist.LastMessageFacet
import me.meeshy.sdk.model.conversationlist.applyingLastMessage
import me.meeshy.sdk.model.conversationlist.lastMessageFacet
import org.junit.Test

class AudioKindListFacetTest {

    @Test
    fun `la ligne de liste garde la nature d'un audio recu, de la trame au dernier message et retour`() {
        val message = ApiMessage(
            id = "m1",
            conversationId = "c1",
            senderId = "zoe",
            messageType = "audio",
            attachments = listOf(ApiMessageAttachment(id = "a1", mimeType = "audio/mp4", audioKind = "talkie")),
        )
        val facet = LastMessageFacet.of(message, readerId = "me", youLabel = "Vous")

        val applied = ApiConversation(id = "c1").applyingLastMessage(facet)

        assertThat(applied.lastMessage?.attachments?.single()?.audioKind).isEqualTo("talkie")
        assertThat(applied.lastMessageFacet()?.attachments?.single()?.audioKind).isEqualTo("talkie")
    }
}
