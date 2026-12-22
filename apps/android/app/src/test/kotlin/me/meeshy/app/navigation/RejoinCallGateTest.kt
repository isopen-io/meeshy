package me.meeshy.app.navigation

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.call.ActiveCallProbe
import me.meeshy.sdk.model.call.ActiveCallSession
import org.junit.Test

/** #25892 — « Rejoindre » relit l'appel AVANT de naviguer (iOS `LiveCallJoiner.join`). */
class RejoinCallGateTest {

    private fun live(id: String) = ActiveCallProbe.Live(
        ActiveCallSession(id = id, conversationId = "conv-1", mode = "p2p", status = "active"),
    )

    private fun gate(answer: ActiveCallProbe, asked: MutableList<String> = mutableListOf()) =
        RejoinCallGate { conversationId -> asked += conversationId; answer }

    @Test
    fun `the call the row announces is still live - the join goes through`() = runTest {
        val asked = mutableListOf<String>()
        assertThat(gate(live("call-1"), asked).resolve("call-1", "conv-1")).isEqualTo(RejoinOutcome.JOIN)
        assertThat(asked).containsExactly("conv-1")
    }

    @Test
    fun `the call is over - the user is told, no screen opens`() = runTest {
        assertThat(gate(ActiveCallProbe.Ended).resolve("call-1", "conv-1")).isEqualTo(RejoinOutcome.ENDED)
    }

    @Test
    fun `another call is live in the conversation - the announced one is over`() = runTest {
        assertThat(gate(live("call-2")).resolve("call-1", "conv-1")).isEqualTo(RejoinOutcome.ENDED)
    }

    @Test
    fun `the probe did not answer - the join fails loudly instead of ringing`() = runTest {
        assertThat(gate(ActiveCallProbe.Unreachable).resolve("call-1", "conv-1")).isEqualTo(RejoinOutcome.FAILED)
    }
}
