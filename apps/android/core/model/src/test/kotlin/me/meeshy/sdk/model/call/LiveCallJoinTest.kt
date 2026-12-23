package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #25892 — « Rejoindre » relit l'appel AVANT de naviguer : les branches serveur d'iOS `LiveCallJoiner.join`. */
class LiveCallJoinTest {

    private fun live(id: String, conversationId: String = "conv-1") =
        ActiveCallProbe.Live(ActiveCallSession(id = id, conversationId = conversationId, mode = "p2p", status = "active"))

    @Test
    fun `the call the row announces is still live - the join goes through`() {
        assertThat(LiveCallJoin.verdict("call-1", "conv-1", live("call-1"))).isEqualTo(LiveCallJoinVerdict.JOIN)
    }

    @Test
    fun `the call is over - the user is told, no screen opens`() {
        assertThat(LiveCallJoin.verdict("call-1", "conv-1", ActiveCallProbe.Ended)).isEqualTo(LiveCallJoinVerdict.ENDED)
    }

    @Test
    fun `another call is live in the conversation - the announced one is over`() {
        assertThat(LiveCallJoin.verdict("call-1", "conv-1", live("call-2"))).isEqualTo(LiveCallJoinVerdict.ENDED)
    }

    @Test
    fun `a session served for another conversation never confirms this one`() {
        assertThat(LiveCallJoin.verdict("call-1", "conv-1", live("call-1", conversationId = "conv-2")))
            .isEqualTo(LiveCallJoinVerdict.ENDED)
    }

    @Test
    fun `the probe did not answer - the join fails loudly instead of ringing`() {
        assertThat(LiveCallJoin.verdict("call-1", "conv-1", ActiveCallProbe.Unreachable)).isEqualTo(LiveCallJoinVerdict.FAILED)
    }
}
