package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class CallKeptConnectionLawTest {
    private val alive = listOf(CallLinkState.NEW, CallLinkState.CONNECTING, CallLinkState.CONNECTED, CallLinkState.DISCONNECTED)
    private val dead = listOf(CallLinkState.FAILED, CallLinkState.CLOSED)

    @Test
    fun `a connection neither closed nor failed is declared kept`() {
        alive.forEach { assertThat(CallKeptConnectionLaw.declares(listOf(it))).isTrue() }
    }

    @Test
    fun `a failed or closed connection, or none at all, declares nothing`() {
        dead.forEach { assertThat(CallKeptConnectionLaw.declares(listOf(it))).isFalse() }
        assertThat(CallKeptConnectionLaw.declares(emptyList())).isFalse()
    }

    @Test
    fun `one dead link among several declares nothing`() {
        assertThat(CallKeptConnectionLaw.declares(listOf(CallLinkState.CONNECTED, CallLinkState.FAILED))).isFalse()
    }

    @Test
    fun `a returning peer that keeps its connection over a live negotiated link is not offered`() {
        alive.forEach { assertThat(CallKeptConnectionLaw.spares(declared = true, negotiated = true, state = it)).isTrue() }
    }

    @Test
    fun `a dead link is offered, whatever the peer declares`() {
        dead.forEach { assertThat(CallKeptConnectionLaw.spares(declared = true, negotiated = true, state = it)).isFalse() }
    }

    @Test
    fun `a peer that declares nothing is offered as before`() {
        assertThat(CallKeptConnectionLaw.spares(declared = false, negotiated = true, state = CallLinkState.CONNECTED)).isFalse()
    }

    @Test
    fun `a link no offer and answer ever completed is offered`() {
        assertThat(CallKeptConnectionLaw.spares(declared = true, negotiated = false, state = CallLinkState.NEW)).isFalse()
    }

    @Test
    fun `the fallback renegotiates whenever the media is not back`() {
        CallLinkState.entries.forEach {
            assertThat(CallKeptConnectionLaw.fallsBack(it)).isEqualTo(it != CallLinkState.CONNECTED)
        }
    }

    @Test
    fun `the fallback waits one ICE restart budget`() {
        assertThat(CallKeptConnectionLaw.FALLBACK_DELAY_MS).isEqualTo(10_000L)
    }
}
