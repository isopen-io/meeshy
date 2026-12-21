package me.meeshy.app.game.progression

import android.content.Context
import androidx.annotation.StringRes
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.isDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.game.R
import me.meeshy.sdk.model.game.rules.AtlasFamily
import me.meeshy.sdk.model.game.rules.GameRulesAtlas
import me.meeshy.sdk.model.game.rules.GameRulesBook
import me.meeshy.sdk.model.game.rules.GlossaryKey
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Le carnet « Comment ça marche » entier, à l'iso d'iOS `GameRulesPage` : règles, glossaire, médailles, étapes. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class GameRulesScreenComposeTest {

    @get:Rule val compose = createComposeRule()

    private val context: Context = ApplicationProvider.getApplicationContext()

    private fun show(focused: GameRulesSection?, focusedRule: Int? = null, focusedConcept: GlossaryKey? = null) {
        compose.setContent {
            MeeshyTheme { GameRulesScreen(onBack = {}, focused = focused, focusedRule = focusedRule, focusedConcept = focusedConcept) }
        }
        compose.waitForIdle()
    }

    @Test
    fun `opened at the top, the book starts with Mee and Meo and the first rule`() {
        show(focused = null)
        compose.onNodeWithText(context.getString(R.string.game_rules_intro)).assertIsDisplayed()
        compose.onNodeWithText(context.getString(R.string.game_rules_1_title)).assertIsDisplayed()
        compose.onNodeWithTag(RULES_BADGES_TAG).assertIsNotDisplayed()
    }

    @Test
    fun `the book carries every rule, every concept, the medals and every step, in iOS order`() {
        show(focused = null)
        GameRulesBook.ruleIndices.forEach { compose.onNodeWithTag(rulesRuleTag(it)).assertExists() }
        GameRulesBook.glossary.forEach { compose.onNodeWithTag(rulesConceptTag(it)).assertExists() }
        GameRulesBook.onboardingSteps.forEach { compose.onNodeWithTag(rulesStepTag(it.key)).assertExists() }
        compose.onNodeWithText(context.getString(R.string.game_rules_concept_chest_body)).assertExists()
        compose.onNodeWithText(context.getString(R.string.game_guide_step_first_points_means)).assertExists()
        compose.onNodeWithText(context.getString(R.string.game_guide_step_of, "7", "7").uppercase()).assertExists()
        val tops = listOf(RULES_RULES_TAG, RULES_CONCEPTS_TAG, RULES_BADGES_TAG, RULES_STEPS_TAG)
            .map { compose.onNodeWithTag(it).getUnclippedBoundsInRoot().top.value }
        assertThat(tops).isInStrictOrder()
    }

    @Test
    fun `the book names its five sections in page order, with the web and iOS addresses`() {
        assertThat(GameRulesSection.entries.map { it.wire }).containsExactly("regles", "concepts", "badges", "atlas", "etapes").inOrder()
        GameRulesSection.entries.forEach { assertThat(GameRulesSection.fromWire(it.wire)).isEqualTo(it) }
        assertThat(GameRulesSection.fromWire("badges")).isEqualTo(GameRulesSection.Badges)
        assertThat(GameRulesSection.fromWire("rule-3")).isNull()
        assertThat(GameRulesSection.fromWire(null)).isNull()
    }

    @Test
    fun `the table of contents reads before the first section, one named entry per section`() {
        show(focused = null)
        compose.onNodeWithContentDescription(context.getString(R.string.game_rules_toc_label)).assertExists()
        val titles = GameRulesSection.entries.map { context.getString(it.tocTitle) }
        assertThat(titles.toSet()).hasSize(GameRulesSection.entries.size)
        titles.forEach { compose.onNode(hasText(it) and hasAnyAncestor(hasTestTag(RULES_TOC_TAG)), useUnmergedTree = true).assertExists() }
        val toc = compose.onNodeWithTag(RULES_TOC_TAG).getUnclippedBoundsInRoot().top.value
        val firstSection = compose.onNodeWithTag(RULES_RULES_TAG).getUnclippedBoundsInRoot().top.value
        assertThat(toc).isLessThan(firstSection)
    }

    @Test
    fun `touching a table of contents entry brings its section on screen`() {
        show(focused = null)
        compose.onNode(hasText(context.getString(R.string.game_rules_toc_etapes)) and hasAnyAncestor(hasTestTag(RULES_TOC_TAG)), useUnmergedTree = true)
            .performClick()
        val steps = compose.onNodeWithTag(rulesStepTag(GameRulesBook.onboardingSteps.first().key))
        compose.waitUntil(timeoutMillis = 5_000) { steps.isDisplayed() }
        compose.onNodeWithText(context.getString(R.string.game_rules_intro)).assertIsNotDisplayed()
    }

    @Test
    fun `opened at the atlas address, the book scrolls to its atlas`() {
        show(focused = GameRulesSection.Atlas)
        val atlas = compose.onNodeWithTag(RULES_ATLAS_TAG)
        compose.waitUntil(timeoutMillis = 5_000) { atlas.isDisplayed() }
        compose.onNodeWithText(context.getString(R.string.game_rules_intro)).assertIsNotDisplayed()
    }

    @Test
    fun `opened at the medals, the book scrolls to its medals section`() {
        show(focused = GameRulesSection.Badges)
        val medals = compose.onNodeWithText(context.getString(R.string.game_rules_badges_ladder))
        compose.waitUntil(timeoutMillis = 5_000) { medals.isDisplayed() }
        medals.assertIsDisplayed()
        compose.onNodeWithText(context.getString(R.string.game_rules_1_title)).assertIsNotDisplayed()
    }

    @Test
    fun `opened at a rule, the book scrolls down to it`() {
        show(focused = null, focusedRule = 8)
        val rule = compose.onNodeWithTag(rulesRuleTag(8))
        compose.waitUntil(timeoutMillis = 5_000) { rule.isDisplayed() }
        compose.onNodeWithText(context.getString(R.string.game_rules_intro)).assertIsNotDisplayed()
    }

    @Test
    fun `opened at a concept, the book scrolls down to its glossary entry`() {
        val last = GameRulesBook.glossary.last()
        show(focused = null, focusedConcept = last)
        val entry = compose.onNodeWithTag(rulesConceptTag(last))
        compose.waitUntil(timeoutMillis = 5_000) { entry.isDisplayed() }
        compose.onNodeWithText(context.getString(R.string.game_rules_intro)).assertIsNotDisplayed()
    }

    private fun SemanticsNodeInteraction.focused(): Boolean =
        fetchSemanticsNode().config.getOrElse(SemanticsProperties.Focused) { false }

    private fun awaitFocus(node: SemanticsNodeInteraction) {
        compose.waitUntil(timeoutMillis = 5_000) { node.focused() }
    }

    private fun titleIn(@StringRes text: Int, sectionTag: String): SemanticsNodeInteraction =
        compose.onNode(hasText(context.getString(text)) and hasAnyAncestor(hasTestTag(sectionTag)))

    @Test
    fun `opened at a rule, TalkBack lands on that rule`() {
        show(focused = null, focusedRule = 8)
        awaitFocus(titleIn(R.string.game_rules_8_title, RULES_RULES_TAG))
        assertThat(titleIn(R.string.game_rules_1_title, RULES_RULES_TAG).focused()).isFalse()
    }

    @Test
    fun `opened at a concept, TalkBack lands on its glossary entry`() {
        val last = GameRulesBook.glossary.last()
        show(focused = null, focusedConcept = last)
        awaitFocus(compose.onNodeWithTag(rulesConceptTag(last)))
    }

    @Test
    fun `opened at a section, TalkBack lands on the section title`() {
        show(focused = GameRulesSection.Etapes)
        awaitFocus(titleIn(R.string.game_rules_section_steps, RULES_STEPS_TAG))
    }

    @Test
    fun `opened at the medals, TalkBack lands on the medals title`() {
        show(focused = GameRulesSection.Badges)
        awaitFocus(titleIn(R.string.game_rules_badges_title, RULES_BADGES_TAG))
    }

    @Test
    fun `opened at the atlas, TalkBack lands on the title of its first family, as on iOS`() {
        val first: AtlasFamily = GameRulesAtlas.families.first()
        show(focused = GameRulesSection.Atlas)
        awaitFocus(titleIn(AtlasCopy.family(first).title, atlasFamilyTag(first)))
    }

    @Test
    fun `a concept outranks a section and a rule, in the order the book scrolls`() {
        val last = GameRulesBook.glossary.last()
        show(focused = GameRulesSection.Badges, focusedRule = 2, focusedConcept = last)
        awaitFocus(compose.onNodeWithTag(rulesConceptTag(last)))
        assertThat(titleIn(R.string.game_rules_badges_title, RULES_BADGES_TAG).focused()).isFalse()
    }

    @Test
    fun `opened at the top, TalkBack is not moved`() {
        show(focused = null)
        compose.mainClock.advanceTimeBy(3_000)
        compose.waitForIdle()
        assertThat(titleIn(R.string.game_rules_section_rules, RULES_RULES_TAG).focused()).isFalse()
        assertThat(titleIn(R.string.game_rules_1_title, RULES_RULES_TAG).focused()).isFalse()
    }

    @Test
    fun `touching a table of contents entry lands TalkBack on its section title`() {
        show(focused = null)
        compose.onNode(hasText(context.getString(R.string.game_rules_toc_etapes)) and hasAnyAncestor(hasTestTag(RULES_TOC_TAG)), useUnmergedTree = true)
            .performClick()
        awaitFocus(titleIn(R.string.game_rules_section_steps, RULES_STEPS_TAG))
    }

    @Test
    @Config(qualifiers = "fr")
    fun `les cartes des sept etapes ne portent plus la ligne Ensuite du guide en cours`() {
        show(focused = null)
        listOf("Fais ton premier geste", "Regarde ton anneau se remplir", "Immortalisons ton départ en photo").forEach { invite ->
            compose.onNodeWithText(invite, substring = true).assertDoesNotExist()
        }
    }

    @Test
    @Config(qualifiers = "fr")
    fun `la regle des etincelles et celle de la frappe disent leur phrase au repos et rangent le calcul derriere un i nomme par sa question`() {
        show(focused = null)
        compose.onNodeWithText(context.getString(R.string.game_rules_1_body)).assertExists()
        compose.onNodeWithText(context.getString(R.string.game_rules_3_body)).assertExists()
        compose.onNodeWithText(context.getString(R.string.game_rules_3_more)).assertDoesNotExist()
        listOf(
            R.string.game_rules_1_question to R.string.game_rules_1_more,
            R.string.game_rules_3_question to R.string.game_rules_3_more,
        ).forEach { (question, more) ->
            val info = compose.onNodeWithContentDescription(context.getString(question))
            info.assertExists()
            assertThat(info.fetchSemanticsNode().config[SemanticsProperties.StateDescription]).isEqualTo(context.getString(more))
        }
    }

    @Test
    @Config(qualifiers = "fr")
    fun `toucher le i de la frappe deplie le calcul de la part de lumiere`() {
        show(focused = null)
        compose.onNodeWithContentDescription(context.getString(R.string.game_rules_3_question)).performScrollTo().performClick()
        compose.onNodeWithText(context.getString(R.string.game_rules_3_more)).assertExists()
    }

    @Test
    @Config(qualifiers = "fr")
    fun `le ruban et l email rejoignent la ligne de l echelle derriere un i nomme par sa question`() {
        show(focused = GameRulesSection.Badges)
        compose.onNodeWithText(context.getString(R.string.game_rules_badges_ladder)).assertIsDisplayed()
        compose.onNodeWithText(context.getString(R.string.game_rules_badges_imprint)).assertExists()
        compose.onNodeWithText(context.getString(R.string.game_rules_badges_ribbon)).assertDoesNotExist()
        val info = compose.onNodeWithContentDescription(context.getString(R.string.game_rules_badges_ribbon_question))
        info.assertExists()
        assertThat(info.fetchSemanticsNode().config[SemanticsProperties.StateDescription])
            .isEqualTo(context.getString(R.string.game_rules_badges_ribbon))
        info.performClick()
        compose.onNodeWithText(context.getString(R.string.game_rules_badges_ribbon)).assertExists()
    }

    @Test
    @Config(qualifiers = "fr")
    fun `la regle huit et le vent arriere disent leur phrase courte au repos`() {
        show(focused = null)
        compose.onNodeWithText(context.getString(R.string.game_rules_8_body)).assertExists()
        compose.onNodeWithText(context.getString(R.string.game_rules_concept_tailwind_body)).assertExists()
    }
}
