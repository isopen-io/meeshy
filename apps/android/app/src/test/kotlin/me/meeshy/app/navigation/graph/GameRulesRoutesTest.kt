package me.meeshy.app.navigation.graph

import com.google.common.truth.Truth.assertThat
import me.meeshy.app.game.progression.GameRulesSection
import me.meeshy.sdk.model.game.progression.ProgressionConcept
import me.meeshy.sdk.model.game.rules.GameRulesFocus
import me.meeshy.sdk.model.game.rules.GlossaryKey
import org.junit.Test

/** L'adresse du carnet (#22031) : une section, une règle, ou l'entrée d'un concept, comme `concept-<clé>` du web. */
class GameRulesRoutesTest {

    @Test
    fun `a concept opens the rules at its glossary entry`() {
        val route = GameRoutes.rulesEntry(ProgressionConcept.Flame)
        assertThat(route).isEqualTo("progression/rules/concept-flame")
        val wire = route.removePrefix("progression/rules/")
        assertThat(GameRulesFocus.parse(wire)).isEqualTo(GameRulesFocus.Concept(GlossaryKey.Concept(ProgressionConcept.Flame)))
        assertThat(GameRulesSection.fromWire(wire)).isNull()
    }

    @Test
    fun `the existing addresses of the rules do not change`() {
        assertThat(GameRoutes.rules(GameRulesSection.Badges)).isEqualTo("progression/rules/badges")
        assertThat(GameRoutes.rule(3)).isEqualTo("progression/rules/rule-3")
        assertThat(GameRoutes.RULES_TOP).isEqualTo("progression/rules/top")
    }
}
