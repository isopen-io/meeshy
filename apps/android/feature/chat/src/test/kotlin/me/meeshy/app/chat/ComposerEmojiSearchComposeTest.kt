package me.meeshy.app.chat

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.chat.R
import me.meeshy.ui.R as UiR
import me.meeshy.ui.component.composer.ComposerDrawerTab
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * La page Emoji cherchée par le champ du panneau (#26246) : la catégorie d'abord, puis partout ; aucun second champ. L'onglet
 * est retenu tant qu'on ne le demande pas (#23181) : la page se vérifie donc seule, avec la recherche du panneau.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-mdpi")
class ComposerEmojiSearchComposeTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val searches = ComposerPanelSearches()
    private val picked = mutableListOf<String>()
    private val isTab = SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Tab)

    private fun string(id: Int): String = RuntimeEnvironment.getApplication().getString(id)
    private fun waitFor(condition: () -> Boolean) = compose.waitUntil(5_000) { compose.waitForIdle(); condition() }
    private fun shown(text: String) = compose.onAllNodes(hasText(text)).fetchSemanticsNodes().isNotEmpty()
    private fun animals() = compose.onNode(hasContentDescription(string(UiR.string.emoji_category_animals)) and isTab)

    private fun write(text: String) {
        compose.runOnIdle { searches.write(ComposerDrawerTab.Emoji, text) }
        compose.waitForIdle()
    }

    private fun openAnimals() {
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                Box(Modifier.height(500.dp)) {
                    ComposerEmojiPage(searches.rememberPageSearch(ComposerDrawerTab.Emoji, Color.Blue), Color.Blue, onSelect = { picked += it })
                }
            }
        }
        animals().performScrollTo().performClick()
        waitFor { shown(CAT) }
    }

    @Test
    fun `la page n'a pas son propre champ`() {
        openAnimals()
        compose.onNode(hasSetTextAction()).assertDoesNotExist()
        assertThat(shown(string(UiR.string.emoji_search))).isFalse()
    }

    @Test
    fun `le texte cherche dans la catégorie, puis partout sans catégorie choisie, et en toucher une y revient`() {
        openAnimals()
        write("manger")
        waitFor { shown(string(R.string.composer_panel_search_everywhere)) }
        assertThat(shown(PIZZA)).isFalse()
        animals().assertIsSelected()

        compose.onNodeWithText(string(R.string.composer_panel_search_everywhere)).performScrollTo().performClick()
        waitFor { shown(PIZZA) }
        animals().assertIsNotSelected()
        assertThat(searches.text(ComposerDrawerTab.Emoji)).isEqualTo("manger")

        animals().performScrollTo().performClick()
        compose.waitForIdle()
        animals().assertIsSelected()
        assertThat(shown(PIZZA)).isFalse()
    }

    @Test
    fun `effacer le texte cherché partout rallume la catégorie d'avant`() {
        openAnimals()
        write("manger")
        waitFor { shown(string(R.string.composer_panel_search_everywhere)) }
        compose.onNodeWithText(string(R.string.composer_panel_search_everywhere)).performScrollTo().performClick()
        waitFor { shown(PIZZA) }
        write("")
        waitFor { shown(CAT) }
        animals().assertIsSelected()
    }

    @Test
    fun `rien nulle part propose d'effacer, ce qui rend la catégorie`() {
        openAnimals()
        write("zzqxw")
        waitFor { shown(string(R.string.composer_panel_search_no_results)) }
        compose.onNodeWithText(string(R.string.common_clear_search)).performScrollTo().performClick()
        waitFor { shown(CAT) }
        assertThat(searches.text(ComposerDrawerTab.Emoji)).isEmpty()
        animals().assertIsSelected()
    }

    @Test
    fun `un emoji trouvé se remet au message`() {
        openAnimals()
        write("cat")
        waitFor { shown(CAT) }
        compose.onNodeWithText(CAT).performClick()
        compose.waitForIdle()
        assertThat(picked).containsExactly(CAT)
    }

    private companion object {
        const val CAT = "🐱"
        const val PIZZA = "🍕"
    }
}
