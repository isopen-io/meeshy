package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Pendant un appel ICI, l'en-tête retire l'appel, Bring et le talkie (#24155). */
class CallHeaderHostedCallTest {

    @Test
    fun `an active call hosted by this conversation is hosted here`() {
        assertThat(CallHeaderSnapshot(isActive = true, conversationId = "conv-1").hostsCall("conv-1")).isTrue()
    }

    @Test
    fun `an active call hosted by another conversation is not hosted here`() {
        assertThat(CallHeaderSnapshot(isActive = true, conversationId = "conv-2").hostsCall("conv-1")).isFalse()
    }

    @Test
    fun `an active call whose conversation is unknown keeps the header actions`() {
        assertThat(CallHeaderSnapshot(isActive = true, conversationId = null).hostsCall("conv-1")).isFalse()
        assertThat(CallHeaderSnapshot(isActive = true, conversationId = " ").hostsCall("conv-1")).isFalse()
    }

    @Test
    fun `no call is hosted when the call stack is idle`() {
        assertThat(CallHeaderSnapshot.IDLE.hostsCall("conv-1")).isFalse()
        assertThat(CallHeaderSnapshot(isActive = false, conversationId = "conv-1").hostsCall("conv-1")).isFalse()
    }

    @Test
    fun `the hosting conversation offers the counter alone, the others every action`() {
        val hosted = CallHeaderSnapshot(isActive = true, conversationId = "conv-1")
        assertThat(hosted.headerOffer("conv-1")).isEqualTo(CallHeaderOffer.CounterOnly)
        assertThat(hosted.headerOffer("conv-2")).isEqualTo(CallHeaderOffer.AllActions)
    }
}
