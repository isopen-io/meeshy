package me.meeshy.app.conversations

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiParticipant
import me.meeshy.sdk.model.call.CallEndedSignal
import me.meeshy.sdk.model.call.CallEvent
import me.meeshy.sdk.model.call.WaitingCall
import me.meeshy.sdk.model.presence.ConversationViewers
import org.junit.Test

class ConversationLiveCallsTest {

    private fun ring(callId: String = "call-1", conversationId: String = "c1", group: Boolean = false) = WaitingCall(
        callId = callId,
        callerId = "peer",
        callerName = "Peer",
        isVideo = true,
        conversationId = conversationId,
        isGroupConversation = group,
        groupTitle = if (group) "Équipe" else null,
    )

    private fun conversation(type: String) = ApiConversation(
        id = "c1",
        type = type,
        title = "Équipe",
        participants = listOf(
            ApiParticipant(id = "p-me", userId = "me", displayName = "Me"),
            ApiParticipant(id = "p-peer", userId = "peer", displayName = "Peer"),
        ),
    )

    private fun rig(): Triple<MutableSharedFlow<WaitingCall>, MutableSharedFlow<CallEndedSignal>, ConversationLiveCallRegistry> {
        val offers = MutableSharedFlow<WaitingCall>(extraBufferCapacity = 8)
        val endings = MutableSharedFlow<CallEndedSignal>(extraBufferCapacity = 8)
        val registry = ConversationLiveCallRegistry(offers, endings, CoroutineScope(Dispatchers.Unconfined))
        return Triple(offers, endings, registry)
    }

    @Test
    fun `a ring on a conversation fills the signal so its row offers to join`() = runTest {
        val (offers, _, registry) = rig()
        val source = rowSignalsSource(MutableStateFlow(emptySet()), MutableStateFlow(ConversationViewers()), registry)

        source.observe().test {
            assertThat(awaitItem().hasCallInProgress("c1")).isFalse()

            offers.emit(ring())

            val signals = awaitItem()
            assertThat(signals.hasCallInProgress("c1")).isTrue()
            assertThat(signals.hasCallInProgress("c2")).isFalse()
            assertThat(signals.liveCall("c1")?.callId).isEqualTo("call-1")
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `the end of the call removes the offer`() = runTest {
        val (offers, endings, registry) = rig()
        offers.emit(ring())
        assertThat(registry.calls.value.forConversation("c1")).isNotNull()

        endings.emit(CallEndedSignal("call-1", CallEvent.RemoteHangUp))

        assertThat(registry.calls.value.forConversation("c1")).isNull()
    }

    @Test
    fun `the end of another call leaves the offer alone`() = runTest {
        val (offers, endings, registry) = rig()
        offers.emit(ring())

        endings.emit(CallEndedSignal("call-other", CallEvent.RemoteHangUp))

        assertThat(registry.calls.value.forConversation("c1")).isNotNull()
    }

    @Test
    fun `an answer taken on another device is not an end`() = runTest {
        val (offers, endings, registry) = rig()
        offers.emit(ring())

        endings.emit(CallEndedSignal("call-1", CallEvent.RemoteHangUp, answeredElsewhere = true))

        assertThat(registry.calls.value.forConversation("c1")).isNotNull()
    }

    @Test
    fun `a ring that names no conversation has no row to land on`() = runTest {
        val (offers, _, registry) = rig()

        offers.emit(ring(conversationId = ""))

        assertThat(registry.calls.value.byConversation).isEmpty()
    }

    @Test
    fun `the gesture carries the server call id, the media and the group the row knows`() {
        val live = ConversationLiveCall("call-1", "c1", true, false, null, "peer", "Peer")

        val request = ConversationRowJoinRequest.of(conversation("group"), live, "me")

        assertThat(request.callId).isEqualTo("call-1")
        assertThat(request.isVideo).isTrue()
        assertThat(request.isGroupConversation).isTrue()
        assertThat(request.groupTitle).isEqualTo("Équipe")
    }

    @Test
    fun `a direct conversation joins as a one to one under the caller name`() {
        val live = ConversationLiveCall("call-1", "c1", false, false, null, "peer", "Peer")

        val request = ConversationRowJoinRequest.of(conversation("direct"), live, "me")

        assertThat(request.isGroupConversation).isFalse()
        assertThat(request.groupTitle).isNull()
        assertThat(request.callerName).isEqualTo("Peer")
        assertThat(request.callerId).isEqualTo("peer")
    }

    @Test
    fun `the row gesture emits the join request and a row without a call offers nothing`() {
        var joined: ConversationRowJoinRequest? = null
        val navigation = ConversationRowNavigation(onJoinCall = { joined = it })
        val live = ConversationLiveCall("call-1", "c1", true, false, null, "peer", "Peer")
        val base = ConversationRowActions()

        base.withNavigation(navigation, conversation("group"), "me", live).onJoinCall()

        assertThat(joined?.callId).isEqualTo("call-1")
        assertThat(joined?.isGroupConversation).isTrue()

        joined = null
        base.withNavigation(navigation, conversation("group"), "me", null).onJoinCall()
        assertThat(joined).isNull()
    }
}
