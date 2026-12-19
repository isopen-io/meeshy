package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * Behavioural spec for the call-waiting decision core — the pure port of the iOS
 * `CallManager` pending-incoming-call slot + `CallWaitingBannerView` lifecycle.
 * Exercised entirely through the public API: [WaitingCall.from], the
 * [CallWaitingState] derivation, and the total [CallWaitingReducer].
 *
 * Every branch is covered: the identity builder's blank-id guard, the four-tier
 * name resolution incl. blank skips + the no-initiator fallback, the media flag,
 * and each reducer arm — offer (newest wins), reject, accept, and remote-end with
 * a matching id, a mismatched id, and no pending call at all.
 */
class CallWaitingTest {

    private fun payload(
        callId: String = "call-1",
        type: String? = "video",
        initiator: CallInitiatorInfo? = CallInitiatorInfo(userId = "u1", username = "bob", displayName = "Bob"),
    ) = CallInitiatedPayload(callId = callId, type = type, initiator = initiator)

    private fun waiting(callId: String = "call-1") =
        WaitingCall(callId = callId, callerId = "u1", callerName = "Bob", isVideo = true)

    // --- WaitingCall.from: identity builder -------------------------------

    @Test
    fun `from a full initiated frame carries id caller and video media`() {
        val call = WaitingCall.from(payload())

        assertThat(call).isEqualTo(
            WaitingCall(callId = "call-1", callerId = "u1", callerName = "Bob", isVideo = true),
        )
    }

    @Test
    fun `from a frame keeps its conversation so the call can be minimised into it`() {
        val call = WaitingCall.from(payload().copy(conversationId = "conv-42"))

        assertThat(call?.conversationId).isEqualTo("conv-42")
    }

    // --- #23632 : la sonnerie dit sa conversation de groupe -----------------

    @Test
    fun `#23632 a frame rung in a group conversation is known as a group from the ring`() {
        assertThat(WaitingCall.from(payload().copy(conversationType = "group"))?.isGroupConversation).isTrue()
    }

    @Test
    fun `#23632 a one-to-one frame stays no group, even when a gateway flags it as one - its type speaks first`() {
        assertThat(WaitingCall.from(payload().copy(conversationType = "dm", isGroup = true))?.isGroupConversation).isFalse()
        assertThat(WaitingCall.from(payload().copy(conversationType = "DM"))?.isGroupConversation).isFalse()
        assertThat(WaitingCall.from(payload().copy(conversationType = "direct", isGroup = true))?.isGroupConversation).isFalse()
    }

    @Test
    fun `#23632 a frame without conversation type falls back on the gateway group flag`() {
        assertThat(WaitingCall.from(payload().copy(isGroup = true))?.isGroupConversation).isTrue()
    }

    @Test
    fun `#23632 a direct frame, or one from an older gateway that says nothing, declares no group`() {
        assertThat(WaitingCall.from(payload().copy(conversationType = "direct"))?.isGroupConversation).isFalse()
        assertThat(WaitingCall.from(payload())?.isGroupConversation).isFalse()
    }

    @Test
    fun `#23632 the socket frame carries its conversation type and group flag through the decoder`() {
        val group = CallSignalMapper.incomingOffer(
            """{"callId":"c-1","conversationId":"g-1","type":"audio","conversationType":"group","initiator":{"userId":"u1"}}""",
        )
        val legacyOneToOne = CallSignalMapper.incomingOffer(
            """{"callId":"c-2","conversationType":"dm","isGroup":true,"initiator":{"userId":"u1"}}""",
        )
        val older = CallSignalMapper.incomingOffer("""{"callId":"c-3","initiator":{"userId":"u1"}}""")

        assertThat(group?.isGroupConversation).isTrue()
        assertThat(legacyOneToOne?.isGroupConversation).isFalse()
        assertThat(older?.isGroupConversation).isFalse()
    }

    @Test
    fun `from a frame without conversation keeps a blank conversation`() {
        assertThat(WaitingCall.from(payload())?.conversationId).isEmpty()
    }

    @Test
    fun `from a blank call id yields null - nothing to reject or answer`() {
        assertThat(WaitingCall.from(payload(callId = ""))).isNull()
    }

    @Test
    fun `an audio media type is not a video call`() {
        assertThat(WaitingCall.from(payload(type = "audio"))!!.isVideo).isFalse()
    }

    @Test
    fun `an absent media type defaults to audio`() {
        assertThat(WaitingCall.from(payload(type = null))!!.isVideo).isFalse()
    }

    @Test
    fun `the caller name prefers the display name`() {
        assertThat(WaitingCall.from(payload())!!.callerName).isEqualTo("Bob")
    }

    @Test
    fun `a blank display name falls back to the username`() {
        val call = WaitingCall.from(
            payload(initiator = CallInitiatorInfo(userId = "u1", username = "bob", displayName = "  ")),
        )
        assertThat(call!!.callerName).isEqualTo("bob")
    }

    @Test
    fun `a blank display name and username fall back to the user id`() {
        val call = WaitingCall.from(
            payload(initiator = CallInitiatorInfo(userId = "u1", username = "", displayName = null)),
        )
        assertThat(call!!.callerName).isEqualTo("u1")
        assertThat(call.callerId).isEqualTo("u1")
    }

    @Test
    fun `no initiator at all resolves to the shared fallback name and blank id`() {
        val call = WaitingCall.from(payload(initiator = null))

        assertThat(call!!.callerName).isEqualTo(WAITING_CALL_FALLBACK_NAME)
        assertThat(call.callerId).isEmpty()
    }

    // --- CallWaitingState derivation --------------------------------------

    @Test
    fun `the empty state shows no banner`() {
        assertThat(CallWaitingState.EMPTY.isBannerVisible).isFalse()
    }

    @Test
    fun `a pending call makes the banner visible`() {
        assertThat(CallWaitingState(pending = waiting()).isBannerVisible).isTrue()
    }

    // --- CallWaitingReducer -----------------------------------------------

    @Test
    fun `offering a second call raises the banner for that call`() {
        val next = CallWaitingReducer.reduce(CallWaitingState.EMPTY, CallWaitingEvent.Offered(waiting()))

        assertThat(next.pending).isEqualTo(waiting())
        assertThat(next.isBannerVisible).isTrue()
    }

    @Test
    fun `a newer offer replaces the older pending call`() {
        val first = CallWaitingReducer.reduce(CallWaitingState.EMPTY, CallWaitingEvent.Offered(waiting("call-1")))
        val second = CallWaitingReducer.reduce(first, CallWaitingEvent.Offered(waiting("call-2")))

        assertThat(second.pending?.callId).isEqualTo("call-2")
    }

    @Test
    fun `rejecting clears the pending call`() {
        val pending = CallWaitingState(pending = waiting())

        assertThat(CallWaitingReducer.reduce(pending, CallWaitingEvent.Rejected)).isEqualTo(CallWaitingState.EMPTY)
    }

    @Test
    fun `accepting clears the pending call`() {
        val pending = CallWaitingState(pending = waiting())

        assertThat(CallWaitingReducer.reduce(pending, CallWaitingEvent.Accepted)).isEqualTo(CallWaitingState.EMPTY)
    }

    @Test
    fun `a remote end matching the pending id dismisses the banner`() {
        val pending = CallWaitingState(pending = waiting("call-9"))

        val next = CallWaitingReducer.reduce(pending, CallWaitingEvent.RemotelyEnded("call-9"))

        assertThat(next).isEqualTo(CallWaitingState.EMPTY)
    }

    @Test
    fun `a remote end for a different id leaves the banner untouched`() {
        val pending = CallWaitingState(pending = waiting("call-9"))

        val next = CallWaitingReducer.reduce(pending, CallWaitingEvent.RemotelyEnded("call-other"))

        assertThat(next).isEqualTo(pending)
    }

    @Test
    fun `a remote end with no pending call is inert`() {
        val next = CallWaitingReducer.reduce(CallWaitingState.EMPTY, CallWaitingEvent.RemotelyEnded("call-9"))

        assertThat(next).isEqualTo(CallWaitingState.EMPTY)
    }

    // --- #13815 : les relais de la sonnerie ---

    @Test
    fun `from a frame carries the relays the gateway served to the callee`() {
        val raw = """{"callId":"call-1","type":"video","iceServers":[{"urls":["turn:r:3478"],"username":"u","credential":"p"}]}"""
        val payload = kotlinx.serialization.json.Json { ignoreUnknownKeys = true }.decodeFromString<CallInitiatedPayload>(raw)

        assertThat(WaitingCall.from(payload)!!.iceServers)
            .containsExactly(SocketIceServer(urls = listOf("turn:r:3478"), username = "u", credential = "p"))
    }

    @Test
    fun `from a frame of an older gateway has no relays`() {
        assertThat(WaitingCall.from(payload())!!.iceServers).isEmpty()
    }

    @Test
    fun `an incoming offer decoded from the wire keeps its relays and survives a malformed iceServers`() {
        val served = CallSignalMapper.incomingOffer(
            """{"callId":"c1","iceServers":[{"urls":"turn:r","username":"u","credential":"p"}]}""",
        )
        val malformed = CallSignalMapper.incomingOffer("""{"callId":"c1","iceServers":5}""")

        assertThat(served!!.iceServers.single().urls).containsExactly("turn:r")
        assertThat(malformed).isNotNull()
        assertThat(malformed!!.iceServers).isEmpty()
    }
}
