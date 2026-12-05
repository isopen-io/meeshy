package me.meeshy.sdk.model.game.rules

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.game.progression.ProgressionConcept
import org.junit.Test

class GameRulesFocusTest {

    @Test
    fun `a rule wire names one of the eight rules`() {
        assertThat(GameRulesFocus.parse("rule-3")).isEqualTo(GameRulesFocus.Rule(3))
        assertThat(GameRulesFocus.parse("rule-8")).isEqualTo(GameRulesFocus.Rule(8))
    }

    @Test
    fun `a rule outside the book or malformed opens the book at the top`() {
        assertThat(GameRulesFocus.parse("rule-0")).isNull()
        assertThat(GameRulesFocus.parse("rule-9")).isNull()
        assertThat(GameRulesFocus.parse("rule-x")).isNull()
        assertThat(GameRulesFocus.parse("top")).isNull()
        assertThat(GameRulesFocus.parse(null)).isNull()
    }

    @Test
    fun `the badges wire names the badges section`() {
        assertThat(GameRulesFocus.parse("badges")).isEqualTo(GameRulesFocus.Badges)
    }

    @Test
    fun `a rule round-trips through its wire`() {
        assertThat(GameRulesFocus.parse(GameRulesFocus.Rule(5).wire)).isEqualTo(GameRulesFocus.Rule(5))
    }

    @Test
    fun `a concept wire names one entry of the glossary, like the web concept-key address`() {
        assertThat(GameRulesFocus.parse("concept-flame")).isEqualTo(GameRulesFocus.Concept(GlossaryKey.Concept(ProgressionConcept.Flame)))
        assertThat(GameRulesFocus.parse("concept-tailwind")).isEqualTo(GameRulesFocus.Concept(GlossaryKey.Extra.Tailwind))
    }

    @Test
    fun `every glossary entry has its own address, which round-trips`() {
        val wires = GameRulesBook.glossary.map { GameRulesFocus.Concept(it).wire }
        assertThat(wires.toSet()).hasSize(wires.size)
        GameRulesBook.glossary.forEach { key ->
            assertThat(GameRulesFocus.parse(GameRulesFocus.Concept(key).wire)).isEqualTo(GameRulesFocus.Concept(key))
        }
        ProgressionConcept.entries.forEach { concept ->
            assertThat(GameRulesBook.glossary).contains(GlossaryKey.Concept(concept))
        }
    }

    @Test
    fun `a concept the book does not carry opens the book at the top`() {
        listOf("concept-", "concept-unknown", "CONCEPT-flame", "concept-Flame").forEach { assertThat(GameRulesFocus.parse(it)).isNull() }
    }

    @Test
    fun `the timings follow iOS - settle, scroll, tint, hold then fade`() {
        assertThat(GameRulesFocus.ANCHOR).isEqualTo(0.18f)
        assertThat(GameRulesFocus.SETTLE_MILLIS).isEqualTo(250)
        assertThat(GameRulesFocus.SCROLL_MILLIS).isEqualTo(350)
        assertThat(GameRulesFocus.TINT_ALPHA).isEqualTo(0.14f)
        assertThat(GameRulesFocus.HOLD_MILLIS).isEqualTo(1_600)
        assertThat(GameRulesFocus.FADE_MILLIS).isEqualTo(400)
    }
}
