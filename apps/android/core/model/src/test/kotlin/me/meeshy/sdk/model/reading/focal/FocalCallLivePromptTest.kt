package me.meeshy.sdk.model.reading.focal

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.call.ActiveCallIdentity.Presence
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
}
