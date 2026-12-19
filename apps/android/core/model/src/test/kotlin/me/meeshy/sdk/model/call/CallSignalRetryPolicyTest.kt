package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class CallSignalRetryPolicyTest {
    @Test
    fun `the backoff starts at half a second and doubles`() {
        assertThat(CallSignalRetryPolicy.delayBeforeMs(1)).isEqualTo(0L)
        assertThat(CallSignalRetryPolicy.delayBeforeMs(2)).isEqualTo(500L)
        assertThat(CallSignalRetryPolicy.delayBeforeMs(3)).isEqualTo(1_000L)
        assertThat(CallSignalRetryPolicy.delayBeforeMs(4)).isEqualTo(2_000L)
    }

    @Test
    fun `iOS attempt budgets`() {
        assertThat(CallSignalRetryPolicy.OFFER_MAX_ATTEMPTS).isEqualTo(3)
        assertThat(CallSignalRetryPolicy.ANSWER_TOTAL_ATTEMPTS).isEqualTo(4)
    }

    @Test
    fun `an acknowledged send is not repeated`() = kotlinx.coroutines.test.runTest {
        var sends = 0
        val ok = CallSdpRedelivery.deliver(3, pause = {}, send = { sends++; true })
        assertThat(ok).isTrue()
        assertThat(sends).isEqualTo(1)
    }

    @Test
    fun `a lost offer is sent three times at 0, 500 and 1000 ms then goes quiet`() = kotlinx.coroutines.test.runTest {
        val pauses = mutableListOf<Long>()
        var sends = 0
        val ok = CallSdpRedelivery.deliver(CallSignalRetryPolicy.OFFER_MAX_ATTEMPTS, pause = { pauses += it }, send = { sends++; false })
        assertThat(ok).isFalse()
        assertThat(sends).isEqualTo(3)
        assertThat(pauses).containsExactly(500L, 1_000L).inOrder()
    }

    @Test
    fun `an answer gets four attempts and a late ack stops the loop`() = kotlinx.coroutines.test.runTest {
        var sends = 0
        val ok = CallSdpRedelivery.deliver(CallSignalRetryPolicy.ANSWER_TOTAL_ATTEMPTS, pause = {}, send = { ++sends == 3 })
        assertThat(ok).isTrue()
        assertThat(sends).isEqualTo(3)
    }

    @Test
    fun `a superseded signal stops before its next attempt and is never sent again`() = kotlinx.coroutines.test.runTest {
        var current = true
        var sends = 0
        val ok = CallSdpRedelivery.deliver(
            CallSignalRetryPolicy.ANSWER_TOTAL_ATTEMPTS,
            pause = {},
            isCurrent = { current },
            send = { sends++; current = false; false },
        )
        assertThat(ok).isFalse()
        assertThat(sends).isEqualTo(1)
    }
}
