package me.meeshy.app.navigation.graph

import com.google.common.truth.Truth.assertThat
import me.meeshy.app.game.progression.GameRulesSection
import me.meeshy.app.game.progression.ProgressionSection
import me.meeshy.sdk.model.game.pages.GamePage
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

    @Test
    fun `each dedicated page opens the rules at the entry of its concept, like iOS and the web`() {
        val expected = mapOf(
            GamePage.League to "progression/rules/concept-league",
            GamePage.Season to "progression/rules/concept-season",
            GamePage.Showcase to "progression/rules/concept-showcase",
            GamePage.Atlas to "progression/rules/concept-atlas",
            GamePage.Prestige to "progression/rules/concept-prestige",
        )
        expected.forEach { (page, route) -> assertThat(GameRoutes.rulesEntry(page)).isEqualTo(route) }
    }

    @Test
    fun `the game settings, which explain no concept, open the rules at their section`() {
        val route = GameRoutes.rulesEntry(GamePage.Settings)
        assertThat(route).isEqualTo("progression/rules/regles")
        assertThat(GameRulesSection.fromWire(route.removePrefix("progression/rules/"))).isEqualTo(GameRulesSection.Regles)
    }

    @Test
    fun `challenges and achievements open their entry, the medals keep their own guide`() {
        assertThat(GameRoutes.rulesEntry(ProgressionSection.Defis)).isEqualTo("progression/rules/concept-defis")
        assertThat(GameRoutes.rulesEntry(ProgressionSection.Succes)).isEqualTo("progression/rules/concept-succes")
        assertThat(GameRoutes.rulesEntry(ProgressionSection.Badges)).isNull()
    }

    @Test
    fun `every dedicated address is one the rules know how to open`() {
        (GamePage.entries.map { GameRoutes.rulesEntry(it) } + ProgressionSection.entries.mapNotNull { GameRoutes.rulesEntry(it) })
            .map { it.removePrefix("progression/rules/") }
            .forEach { wire -> assertThat(GameRulesFocus.parse(wire) != null || GameRulesSection.fromWire(wire) != null).isTrue() }
    }
}
