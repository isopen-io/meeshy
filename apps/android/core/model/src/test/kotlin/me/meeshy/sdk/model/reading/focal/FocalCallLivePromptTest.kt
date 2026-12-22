package me.meeshy.sdk.model.reading.focal

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.call.ActiveCallIdentity
import me.meeshy.sdk.model.call.ActiveCallIdentity.Presence
import me.meeshy.sdk.model.ongoing.OngoingCallPhase
import org.junit.Test

class FocalCallLivePromptTest {

    @Test
    fun `a device outside the call is invited to join`() {
        assertThat(FocalCallLivePrompt.of(Presence.NotIn)).isEqualTo(FocalCallLivePrompt.JoinHint)
    }

    @Test
    fun `a device inside the call is told so and the gesture returns to the call screen`() {
        val prompt = FocalCallLivePrompt.of(Presence.InTheCall)
        assertThat(prompt).isEqualTo(FocalCallLivePrompt.InTheCall)
        assertThat(prompt.returnsToCall).isTrue()
    }

    @Test
    fun `a ringing device says ringing and does not return`() {
        val prompt = FocalCallLivePrompt.of(Presence.RingingHere)
        assertThat(prompt).isEqualTo(FocalCallLivePrompt.RingingHere)
        assertThat(prompt.returnsToCall).isFalse()
    }

    @Test
    fun `a call that just ended here says nothing`() {
        assertThat(FocalCallLivePrompt.of(Presence.EndedHere)).isEqualTo(FocalCallLivePrompt.None)
    }

    @Test
    fun `only the device outside the call offers to join`() {
        assertThat(FocalCallLivePrompt.JoinHint.returnsToCall).isFalse()
    }

    private fun device(phase: OngoingCallPhase) = ActiveCallIdentity(callId = "call-1", conversationId = "conv-1", phase = phase)

    @Test
    fun `a live bubble of the device's own call reads in the call`() {
        assertThat(FocalCallLivePrompt.of("call-1", isLive = true, device(OngoingCallPhase.Connected))).isEqualTo(FocalCallLivePrompt.InTheCall)
    }

    @Test
    fun `a finished bubble is never compared to the device's call`() {
        assertThat(FocalCallLivePrompt.of("call-1", isLive = false, device(OngoingCallPhase.Connected))).isEqualTo(FocalCallLivePrompt.JoinHint)
    }

    @Test
    fun `a bubble with no call id offers to join`() {
        assertThat(FocalCallLivePrompt.of(null, isLive = true, device(OngoingCallPhase.Connected))).isEqualTo(FocalCallLivePrompt.JoinHint)
        assertThat(FocalCallLivePrompt.of("", isLive = true, device(OngoingCallPhase.Connected))).isEqualTo(FocalCallLivePrompt.JoinHint)
    }

    @Test
    fun `while the device rings for that call the gesture does nothing, the incoming banner answers`() {
        val prompt = FocalCallLivePrompt.of("call-1", isLive = true, device(OngoingCallPhase.RingingIncoming))
        assertThat(prompt.ignoresGesture).isTrue()
        assertThat(prompt.returnsToCall).isFalse()
    }

    @Test
    fun `only ringing here ignores the gesture`() {
        listOf(FocalCallLivePrompt.JoinHint, FocalCallLivePrompt.InTheCall, FocalCallLivePrompt.None).forEach {
            assertThat(it.ignoresGesture).isFalse()
        }
    }
}

