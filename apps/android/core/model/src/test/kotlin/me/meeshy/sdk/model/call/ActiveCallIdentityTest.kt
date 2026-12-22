package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.call.ActiveCallIdentity.Presence
import me.meeshy.sdk.model.ongoing.OngoingCallPhase
import org.junit.Test

class ActiveCallIdentityTest {

    private fun identity(phase: OngoingCallPhase, callId: String? = "call-1", conversationId: String? = "conv-1") =
        ActiveCallIdentity(callId = callId, conversationId = conversationId, phase = phase)

    @Test
    fun `a device with no call is not in any call`() {
        assertThat(ActiveCallIdentity.NONE.presenceInCall("call-1")).isEqualTo(Presence.NotIn)
        assertThat(ActiveCallIdentity.NONE.presenceInConversation("conv-1")).isEqualTo(Presence.NotIn)
    }

    @Test
    fun `another call is not this call whatever the phase`() {
        assertThat(identity(OngoingCallPhase.Connected).presenceInCall("call-2")).isEqualTo(Presence.NotIn)
        assertThat(identity(OngoingCallPhase.Connected).presenceInConversation("conv-2")).isEqualTo(Presence.NotIn)
    }

    @Test
    fun `a connected call is the device being in the call`() {
        assertThat(identity(OngoingCallPhase.Connected).presenceInCall("call-1")).isEqualTo(Presence.InTheCall)
        assertThat(identity(OngoingCallPhase.Connected).presenceInConversation("conv-1")).isEqualTo(Presence.InTheCall)
    }

    @Test
    fun `connecting reconnecting and an outgoing ring all count as being in the call`() {
        listOf(OngoingCallPhase.Connecting, OngoingCallPhase.Reconnecting, OngoingCallPhase.RingingOutgoing).forEach {
            assertThat(identity(it).presenceInCall("call-1")).isEqualTo(Presence.InTheCall)
        }
    }

    @Test
    fun `an incoming ring is ringing here and offers nothing to join`() {
        val ringing = identity(OngoingCallPhase.RingingIncoming)
        assertThat(ringing.presenceInCall("call-1")).isEqualTo(Presence.RingingHere)
        assertThat(ringing.presenceInConversation("conv-1")).isEqualTo(Presence.RingingHere)
    }

    @Test
    fun `a call that just ended here is ended here and offers nothing to join`() {
        assertThat(identity(OngoingCallPhase.Ended).presenceInCall("call-1")).isEqualTo(Presence.EndedHere)
        assertThat(identity(OngoingCallPhase.Ended).presenceInConversation("conv-1")).isEqualTo(Presence.EndedHere)
    }

    @Test
    fun `an idle phase is not in the call even with matching ids`() {
        assertThat(identity(OngoingCallPhase.Idle).presenceInCall("call-1")).isEqualTo(Presence.NotIn)
    }

    @Test
    fun `an id still unknown matches nothing`() {
        val noCallIdYet = identity(OngoingCallPhase.RingingOutgoing, callId = null)
        assertThat(noCallIdYet.presenceInCall("call-1")).isEqualTo(Presence.NotIn)
        assertThat(noCallIdYet.presenceInConversation("conv-1")).isEqualTo(Presence.InTheCall)
    }

    @Test
    fun `only in the call and not in show the list chip`() {
        assertThat(Presence.InTheCall.showsListChip).isTrue()
        assertThat(Presence.NotIn.showsListChip).isTrue()
        assertThat(Presence.RingingHere.showsListChip).isFalse()
        assertThat(Presence.EndedHere.showsListChip).isFalse()
    }
}
