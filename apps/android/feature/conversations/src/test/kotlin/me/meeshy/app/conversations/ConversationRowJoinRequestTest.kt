package me.meeshy.app.conversations

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiParticipant
import me.meeshy.sdk.model.preview.ConversationActiveCall
import org.junit.Test

/**
 * #23770 — « Rejoindre » depuis la liste lit l'appel que la passerelle SERT sur la ligne (`activeCall`, liste et
 * `conversation:updated`), comme iOS `LiveCallJoinRequest(conversation:)` : jamais une sonnerie retenue à côté.
 */
class ConversationRowJoinRequestTest {

    private fun call(id: String = "call-1", kind: String = "video") =
        ConversationActiveCall(id = id, kind = kind, participantCount = 2, startedAt = "2026-12-18T10:00:00.000Z")

    private fun conversation(type: String, activeCall: ConversationActiveCall? = call()) = ApiConversation(
        id = "c1",
        type = type,
        title = "Équipe",
        participants = listOf(
            ApiParticipant(id = "p-me", userId = "me", displayName = "Me"),
            ApiParticipant(id = "p-peer", userId = "peer", displayName = "Peer"),
        ),
        activeCall = activeCall,
    )

    @Test
    fun `a row without a served call offers nothing to join`() {
        assertThat(ConversationRowJoinRequest.of(conversation("direct", activeCall = null), "me")).isNull()
    }

    @Test
    fun `a served call without an id is not joinable`() {
        assertThat(ConversationRowJoinRequest.of(conversation("direct", activeCall = call(id = " ")), "me")).isNull()
    }

    @Test
    fun `a direct conversation joins the served call as a one to one with its peer`() {
        val request = ConversationRowJoinRequest.of(conversation("direct"), "me")

        assertThat(request).isEqualTo(
            ConversationRowJoinRequest(
                callId = "call-1",
                conversationId = "c1",
                callerName = "Peer",
                callerId = "peer",
                isVideo = true,
                isGroupConversation = false,
                groupTitle = null,
            ),
        )
    }

    @Test
    fun `a group conversation joins by the mesh under its name`() {
        val request = ConversationRowJoinRequest.of(conversation("group"), "me")

        assertThat(request?.isGroupConversation).isTrue()
        assertThat(request?.groupTitle).isEqualTo("Équipe")
        assertThat(request?.callerName).isEqualTo("Équipe")
        assertThat(request?.callerId).isEmpty()
    }

    @Test
    fun `an audio call is joined as audio`() {
        assertThat(ConversationRowJoinRequest.of(conversation("direct", activeCall = call(kind = "audio")), "me")?.isVideo)
            .isFalse()
    }

    @Test
    fun `the row gesture emits the join request of the served call and a row without a call keeps it inert`() {
        val joined = mutableListOf<ConversationRowJoinRequest>()
        val navigation = ConversationRowNavigation(onJoinCall = { joined += it })
        val base = ConversationRowActions()

        base.withNavigation(navigation, conversation("group"), "me").onJoinCall()
        base.withNavigation(navigation, conversation("group", activeCall = null), "me").onJoinCall()

        assertThat(joined.map { it.callId }).containsExactly("call-1")
    }
}
