package me.meeshy.sdk.model.agent

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Un sujet que la passerelle refuserait se refuse à l'écran, avant l'envoi (#24284). */
class AgentTopicRuleTest {

    @Test
    fun `a topic is trimmed and kept as written`() {
        assertThat(AgentTopicRule.cleaned("  Cuisine italienne \n")).isEqualTo("Cuisine italienne")
    }

    @Test
    fun `an empty topic or one with a line break or a control character is refused`() {
        listOf("", "   ", "a\nb", "a\tb", "a\u2028b", "a\u2029b", "a\u0000b", "a\u0085b").forEach { raw ->
            assertThat(AgentTopicRule.cleaned(raw)).isNull()
        }
    }

    @Test
    fun `sixty characters pass and sixty-one do not, counted as the gateway counts them`() {
        assertThat(AgentTopicRule.cleaned("a".repeat(60))).isEqualTo("a".repeat(60))
        assertThat(AgentTopicRule.cleaned("a".repeat(61))).isNull()
        assertThat(AgentTopicRule.cleaned("🍝".repeat(30))).isEqualTo("🍝".repeat(30))
        assertThat(AgentTopicRule.cleaned("🍝".repeat(31))).isNull()
    }

    @Test
    fun `adding refuses a duplicate whatever its case and a full list`() {
        val nine = (1..9).map { "sujet $it" }

        assertThat(AgentTopicRule.adding(" Football ", listOf("Cuisine"))).containsExactly("Cuisine", "Football").inOrder()
        assertThat(AgentTopicRule.adding("CUISINE", listOf("Cuisine"))).isNull()
        assertThat(AgentTopicRule.adding("Dixième", nine)).hasSize(10)
        assertThat(AgentTopicRule.adding("Onzième", nine + "Dixième")).isNull()
    }

    @Test
    fun `an emoji made of a joiner is a topic like another`() {
        assertThat(AgentTopicRule.cleaned("👨‍👩‍👧 famille")).isEqualTo("👨‍👩‍👧 famille")
    }
}
