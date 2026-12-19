package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * #23709 — la sonnerie d'un appel de groupe connaît le nom du groupe que `call:initiated` sert (`conversationTitle`).
 * Absent (passerelle antérieure), nul ou blanc, et pour tout tête-à-tête : la sonnerie est exactement celle d'avant.
 */
class WaitingCallGroupTitleTest {

    private fun frame(
        conversationType: String? = "group",
        conversationTitle: String? = "Design Team",
        isGroup: Boolean? = null,
    ) = CallInitiatedPayload(
        callId = "call-1",
        conversationId = "g-1",
        type = "audio",
        initiator = CallInitiatorInfo(userId = "u-alice", username = "alice", displayName = "Alice"),
        conversationType = conversationType,
        isGroup = isGroup,
        conversationTitle = conversationTitle,
    )

    @Test
    fun `#23709 a group ring carries the group title it is served`() {
        assertThat(WaitingCall.from(frame())?.groupTitle).isEqualTo("Design Team")
    }

    @Test
    fun `#23709 the served title is trimmed`() {
        assertThat(WaitingCall.from(frame(conversationTitle = "  Design Team \n"))?.groupTitle).isEqualTo("Design Team")
    }

    @Test
    fun `#23709 an invitation into a duo made group carries the title too`() {
        assertThat(WaitingCall.from(frame(conversationType = null, isGroup = true))?.groupTitle).isEqualTo("Design Team")
    }

    @Test
    fun `#23709 a ring without a title, a null or a blank one, is exactly the ring of before`() {
        val before = WaitingCall.from(frame(conversationTitle = null))

        assertThat(before?.groupTitle).isNull()
        assertThat(WaitingCall.from(frame(conversationTitle = "   "))).isEqualTo(before)
        assertThat(WaitingCall.from(frame(conversationTitle = ""))).isEqualTo(before)
        assertThat(before).isEqualTo(
            WaitingCall(
                callId = "call-1",
                callerId = "u-alice",
                callerName = "Alice",
                isVideo = false,
                conversationId = "g-1",
                isGroupConversation = true,
            ),
        )
    }

    @Test
    fun `#23709 a one-to-one ring never carries a title, even when one is served`() {
        assertThat(WaitingCall.from(frame(conversationType = "direct", conversationTitle = "Alice"))?.groupTitle).isNull()
        assertThat(WaitingCall.from(frame(conversationType = "dm", isGroup = true))?.groupTitle).isNull()
        assertThat(WaitingCall.from(frame(conversationType = null))?.groupTitle).isNull()
    }

    @Test
    fun `#23709 a frame from an older gateway decodes without the field`() {
        val legacy = CallInitiatedPayload(callId = "call-1", initiator = CallInitiatorInfo(userId = "u-alice", displayName = "Alice"))

        assertThat(WaitingCall.from(legacy)?.groupTitle).isNull()
    }
}
