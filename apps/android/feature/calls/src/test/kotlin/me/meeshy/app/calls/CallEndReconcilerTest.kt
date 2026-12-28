package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import io.mockk.slot
import io.mockk.verify
import io.mockk.verifyOrder
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.call.CallPendingEnd
import me.meeshy.sdk.model.call.CallPendingEndLedger
import me.meeshy.sdk.socket.CallSignalManager
import org.junit.Test

class CallEndReconcilerTest {

    private fun signals(connected: Boolean): CallSignalManager =
        mockk(relaxed = true) { every { isSocketConnected } returns connected }

    @Test
    fun `a hang-up without network is deferred then emitted once on reconnect`() {
        var connected = false
        val s = mockk<CallSignalManager>(relaxed = true) {
            every { isSocketConnected } answers { connected }
            every { emitEndAcked(any(), any(), any()) } answers { thirdArg<(Boolean) -> Unit>().invoke(true) }
        }
        val reconciler = CallEndReconciler(s)

        reconciler.end("c1")
        verify(exactly = 0) { s.emitEndAcked(any(), any(), any()) }
        verify(exactly = 1) { s.emitEnd("c1", null) }
        assertThat(reconciler.pending.map { it.callId }).containsExactly("c1")

        connected = true
        reconciler.onSocketAuthenticated()
        reconciler.onSocketAuthenticated()

        verify(exactly = 1) { s.emitEndAcked("c1", null, any()) }
        assertThat(reconciler.pending).isEmpty()
    }

    @Test
    fun `a deferred decline keeps its reason on replay`() {
        var connected = false
        val s = mockk<CallSignalManager>(relaxed = true) { every { isSocketConnected } answers { connected } }
        val reconciler = CallEndReconciler(s)
        reconciler.end("c1", "rejected")

        connected = true
        reconciler.onSocketAuthenticated()

        verify(exactly = 1) { s.emitEndAcked("c1", "rejected", any()) }
    }

    /** La coupure emporte l'accusé : la bibliothèque ne rappelle personne. */
    @Test
    fun `an end whose ack is lost with the connection leaves again, at most four times`() {
        val s = signals(connected = true)
        val reconciler = CallEndReconciler(s)

        reconciler.end("c1", "rejected")
        assertThat(reconciler.pending.map { it.reason }).containsExactly("rejected")
        repeat(10) { reconciler.onSocketAuthenticated() }

        verify(exactly = 1 + CallPendingEndLedger.MAX_ARMINGS) { s.emitEndAcked("c1", "rejected", any()) }
        assertThat(reconciler.pending).isEmpty()
    }

    @Test
    fun `an unacked end is re-emitted and armed for the next reconnect`() {
        val s = signals(connected = true)
        val ack = slot<(Boolean) -> Unit>()
        every { s.emitEndAcked(any(), any(), capture(ack)) } returns Unit
        val reconciler = CallEndReconciler(s)

        reconciler.end("c1")
        ack.captured(false)

        verify { s.emitEnd("c1", null) }
        assertThat(reconciler.pending.map { it.callId }).containsExactly("c1")
    }

    @Test
    fun `an acked end leaves nothing pending`() {
        val s = signals(connected = true)
        val ack = slot<(Boolean) -> Unit>()
        every { s.emitEndAcked(any(), any(), capture(ack)) } returns Unit
        val reconciler = CallEndReconciler(s)

        reconciler.end("c1")
        ack.captured(true)

        assertThat(reconciler.pending).isEmpty()
        verify(exactly = 0) { s.emitEnd(any(), any()) }
    }

    /** Un appel de groupe refusé depuis sa notification reste ouvert : on peut le rejoindre, puis le quitter. */
    @Test
    fun `a call declined from its notification then joined can still be hung up`() {
        val s = signals(connected = true)
        every { s.emitEndAcked(any(), any(), any()) } answers { thirdArg<(Boolean) -> Unit>().invoke(true) }
        val reconciler = CallEndReconciler(s)

        reconciler.decline("c1")
        reconciler.end("c1")

        verifyOrder {
            s.emitEndAcked("c1", "rejected", any())
            s.emitEndAcked("c1", null, any())
        }
        assertThat(reconciler.pending).isEmpty()
    }

    /** Raccrocher sans réseau, toucher « Rejoindre », puis la socket revient : le rejeu suivrait le `call:join`. */
    @Test
    fun `an end still owed never reaches a call joined again, and the next hang-up of that call leaves`() {
        var connected = false
        val s = mockk<CallSignalManager>(relaxed = true) {
            every { isSocketConnected } answers { connected }
            every { emitEndAcked(any(), any(), any()) } answers { thirdArg<(Boolean) -> Unit>().invoke(true) }
        }
        val reconciler = CallEndReconciler(s)
        reconciler.end("c1")
        reconciler.end("c2")

        assertThat(reconciler.joining("c1")).isEqualTo(CallPendingEnd("c1", null))
        connected = true
        reconciler.onSocketAuthenticated()

        verify(exactly = 0) { s.emitEndAcked("c1", any(), any()) }
        verify(exactly = 1) { s.emitEndAcked("c2", null, any()) }

        reconciler.end("c1")

        verify(exactly = 1) { s.emitEndAcked("c1", null, any()) }
        assertThat(reconciler.pending).isEmpty()
    }

    @Test
    fun `a refused end does not leave again once the call is joined again`() {
        val s = signals(connected = true)
        val ack = slot<(Boolean) -> Unit>()
        every { s.emitEndAcked(any(), any(), capture(ack)) } returns Unit
        val reconciler = CallEndReconciler(s)
        reconciler.end("c1")

        reconciler.joining("c1")
        ack.captured(false)

        verify(exactly = 0) { s.emitEnd(any(), any()) }
        assertThat(reconciler.pending).isEmpty()
    }

    @Test
    fun `joining a call nobody hung up owes nothing`() {
        assertThat(CallEndReconciler(signals(connected = true)).joining("c1")).isNull()
    }

    /** Le registre vit autant que le processus, plus longtemps que la session : la fin de l'un partirait au nom de l'autre. */
    @Test
    fun `an end owed by the account that signed out never leaves under the next one`() = runTest {
        var connected = false
        val s = mockk<CallSignalManager>(relaxed = true) { every { isSocketConnected } answers { connected } }
        val reconciler = CallEndReconciler(s)
        reconciler.end("c1")
        reconciler.decline("c2")

        CallEndReconcilerModule.perAccount { reconciler }.clear()
        connected = true
        reconciler.onSocketAuthenticated()

        verify(exactly = 0) { s.emitEndAcked(any(), any(), any()) }
        assertThat(reconciler.pending).isEmpty()
    }

    @Test
    fun `a blank call id emits nothing`() {
        val s = signals(connected = true)

        CallEndReconciler(s).end(" ")

        verify(exactly = 0) { s.emitEndAcked(any(), any(), any()) }
    }
}
