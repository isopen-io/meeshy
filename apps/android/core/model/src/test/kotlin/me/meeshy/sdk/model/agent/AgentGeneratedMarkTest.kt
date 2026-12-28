package me.meeshy.sdk.model.agent

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.MessageSourceKind
import org.junit.Test

/** « Généré par IA » (#24282) : sur tout message d'une intelligence artificielle, et sur aucun autre. */
class AgentGeneratedMarkTest {

    @Test
    fun `only the agent is labelled`() {
        assertThat(MessageSourceKind.entries.filter { AgentGeneratedMark.applies(it, isDeleted = false) })
            .containsExactly(MessageSourceKind.Agent)
    }

    @Test
    fun `a deleted message has nothing left to label`() {
        assertThat(AgentGeneratedMark.applies(MessageSourceKind.Agent, isDeleted = true)).isFalse()
    }
}
