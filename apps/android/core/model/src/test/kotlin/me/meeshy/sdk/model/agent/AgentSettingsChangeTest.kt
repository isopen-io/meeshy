package me.meeshy.sdk.model.agent

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** UN réglage changé : seule sa clé part, et « la langue de mon message » part en `null` explicite (#24284). */
class AgentSettingsChangeTest {

    @Test
    fun `each change sends its own key and nothing else`() {
        val bodies = listOf(
            AgentSettingsChange.Tone(AgentTone.FUNNY),
            AgentSettingsChange.Length(AgentReplyLength.MEDIUM),
            AgentSettingsChange.Language("pt"),
            AgentSettingsChange.Language(null),
            AgentSettingsChange.Interests(listOf("cuisine", "football")),
            AgentSettingsChange.Avoid(emptyList()),
        ).map { it.body().toString() }

        assertThat(bodies).containsExactly(
            """{"tone":"funny"}""",
            """{"length":"medium"}""",
            """{"language":"pt"}""",
            """{"language":null}""",
            """{"interests":["cuisine","football"]}""",
            """{"avoid":[]}""",
        ).inOrder()
    }

    @Test
    fun `a change only moves its own setting`() {
        val before = AgentSettings(AgentTone.CALM, AgentReplyLength.LONG, "es", listOf("a"), listOf("b"))

        assertThat(before.applying(AgentSettingsChange.Tone(AgentTone.DIRECT))).isEqualTo(before.copy(tone = AgentTone.DIRECT))
        assertThat(before.applying(AgentSettingsChange.Length(AgentReplyLength.SHORT))).isEqualTo(before.copy(length = AgentReplyLength.SHORT))
        assertThat(before.applying(AgentSettingsChange.Language(null))).isEqualTo(before.copy(language = null))
        assertThat(before.applying(AgentSettingsChange.Interests(listOf("c")))).isEqualTo(before.copy(interests = listOf("c")))
        assertThat(before.applying(AgentSettingsChange.Avoid(emptyList()))).isEqualTo(before.copy(avoid = emptyList()))
    }

    @Test
    fun `two changes of the same setting replace each other whatever their value`() {
        val calm = AgentSettingsChange.Tone(AgentTone.CALM)

        assertThat(calm.concernsSameSettingAs(AgentSettingsChange.Tone(AgentTone.FUNNY))).isTrue()
        assertThat(calm.concernsSameSettingAs(AgentSettingsChange.Length(AgentReplyLength.LONG))).isFalse()
        assertThat(AgentSettingsChange.Interests(emptyList()).concernsSameSettingAs(AgentSettingsChange.Avoid(emptyList()))).isFalse()
    }
}
