package me.meeshy.sdk.model.game.rules

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.game.progression.ProgressionConcept
import org.junit.Test

class GameRulesLandingTest {

    private val flame: GlossaryKey = GlossaryKey.Concept(ProgressionConcept.Flame)

    @Test
    fun `an opening at a concept lands on its glossary entry first, as iOS scrolls to it first`() {
        assertThat(GameRulesLanding.onOpening(rule = 3, section = "badges", concept = flame, landed = false))
            .isEqualTo(GameRulesLanding.Concept(flame))
    }

    @Test
    fun `without a concept, a section comes before a rule`() {
        assertThat(GameRulesLanding.onOpening(rule = 3, section = "badges", concept = null, landed = false))
            .isEqualTo(GameRulesLanding.Section("badges"))
    }

    @Test
    fun `a rule alone lands on that rule`() {
        assertThat(GameRulesLanding.onOpening<String>(rule = 8, section = null, concept = null, landed = false))
            .isEqualTo(GameRulesLanding.Rule(8))
    }

    @Test
    fun `an opening without a target lands nowhere`() {
        assertThat(GameRulesLanding.onOpening<String>(rule = null, section = null, concept = null, landed = false)).isNull()
    }

    @Test
    fun `once landed, coming back to the book neither scrolls nor moves the screen reader again`() {
        assertThat(GameRulesLanding.onOpening(rule = 3, section = "badges", concept = flame, landed = true)).isNull()
        assertThat(GameRulesLanding.onOpening<String>(rule = 8, section = null, concept = null, landed = true)).isNull()
    }

    @Test
    fun `a rule and a concept are tinted, a section is not`() {
        assertThat(GameRulesLanding.Rule(2).tinted).isTrue()
        assertThat(GameRulesLanding.Concept(flame).tinted).isTrue()
        assertThat(GameRulesLanding.Section("atlas").tinted).isFalse()
    }

    @Test
    fun `the screen reader lands once the scroll has settled, like VoiceOver on iOS`() {
        assertThat(GameRulesLanding.AFTER_SCROLL_MILLIS).isEqualTo(GameRulesFocus.SCROLL_MILLIS)
    }
}
