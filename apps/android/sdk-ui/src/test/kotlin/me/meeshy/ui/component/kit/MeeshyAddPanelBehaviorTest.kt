package me.meeshy.ui.component.kit

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * K56 rendu : les onglets EN BAS, les filtres EN HAUT, les pages balayables entre les deux, le verbe de l'hôte, la page
 * lourde qui attend sa visite, et la poignée de défilement rapide que TalkBack règle de repère en repère. Miroir des
 * témoins de comportement de `MeeshyAddPanelTests` (iOS).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp")
class MeeshyAddPanelBehaviorTest {

    @get:Rule
    val compose = createComposeRule()

    private val isTab = SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Tab)

    private fun tab(name: String) = compose.onNode(hasContentDescription(name) and isTab)

    private val three = listOf(
        MeeshyAddPanelTab(id = "galerie", title = "Galerie"),
        MeeshyAddPanelTab(id = "meeshy", title = "Meeshy"),
        MeeshyAddPanelTab(id = "sondage", title = "Sondage", defersMount = true),
    )

    private fun filtersOf(onAction: (String) -> Unit = {}) = mapOf(
        "galerie" to MeeshyAddPanelFilters(
            chips = listOf(MeeshyChip(id = "camera", title = "Caméra", kind = MeeshyChipKind.Action)),
            selection = emptySet(),
            label = "Filtres de la galerie",
            mode = MeeshyChipRowMode.Actions,
            onAction = onAction,
        ),
    )

    @Composable
    private fun Panel(
        tabs: List<MeeshyAddPanelTab<String>> = three,
        filters: Map<String, MeeshyAddPanelFilters> = filtersOf(),
        marks: Map<String, MeeshyAddPanelMarks> = emptyMap(),
        verb: MeeshyAddPanelVerb? = null,
        presentation: MeeshyAddPanelPresentation = MeeshyAddPanelPresentation.Embedded,
        title: String? = null,
        onSelectionChange: (String) -> Unit = {},
    ) {
        MeeshyTheme(darkTheme = false) {
            Box(Modifier.width(400.dp).height(420.dp)) {
                MeeshyAddPanel(
                    label = "Panneau d'ajout",
                    tabsLabel = "Onglets",
                    tabs = tabs,
                    presentation = presentation,
                    title = title,
                    verb = verb,
                    filters = filters,
                    marks = marks,
                    onSelectionChange = onSelectionChange,
                ) { id -> Text("Page $id", Modifier.fillMaxSize()) }
            }
        }
    }

    @Test
    fun `les filtres sont en haut, la page au milieu, les onglets en bas`() {
        compose.setContent { Panel() }
        compose.waitForIdle()

        val filter = compose.onNodeWithContentDescription("Caméra").getUnclippedBoundsInRoot()
        val page = compose.onNodeWithText("Page galerie").getUnclippedBoundsInRoot()
        val tabRow = tab("Galerie").getUnclippedBoundsInRoot()
        assertThat(filter.bottom).isAtMost(page.top)
        assertThat(page.bottom).isAtMost(tabRow.top)
        tab("Galerie").assert(SemanticsMatcher.expectValue(SemanticsProperties.Selected, true))
    }

    @Test
    fun `douze dp au moins séparent les filtres de la page`() {
        compose.setContent { Panel() }
        compose.waitForIdle()

        val filter = compose.onNodeWithContentDescription("Caméra").getUnclippedBoundsInRoot()
        val page = compose.onNodeWithText("Page galerie").getUnclippedBoundsInRoot()
        assertThat((page.top - filter.bottom).value).isAtLeast(12f)
    }

    @Test
    fun `un seul onglet servi — la page seule, sans rangée d'onglets`() {
        compose.setContent { Panel(tabs = three.take(1)) }
        compose.waitForIdle()

        compose.onNodeWithText("Page galerie").assertIsDisplayed()
        assertThat(compose.onAllNodes(isTab).fetchSemanticsNodes()).isEmpty()
    }

    @Test
    fun `toucher un onglet montre sa page, le sélectionne et le dit à l'hôte, ses filtres seulement là où il en sert`() {
        val said = mutableListOf<String>()
        compose.setContent { Panel(onSelectionChange = { said += it }) }
        compose.waitForIdle()

        tab("Meeshy").performClick()
        compose.waitForIdle()

        compose.onNodeWithText("Page meeshy").assertIsDisplayed()
        tab("Meeshy").assert(SemanticsMatcher.expectValue(SemanticsProperties.Selected, true))
        assertThat(said).containsExactly("meeshy")
        compose.onNodeWithContentDescription("Caméra").assertDoesNotExist()
    }

    @Test
    fun `une page lourde attend sa première visite, puis reste construite`() {
        compose.setContent { Panel() }
        compose.waitForIdle()
        compose.onNodeWithText("Page sondage").assertDoesNotExist()

        tab("Sondage").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Page sondage").assertIsDisplayed()
    }

    @Test
    fun `un balayage horizontal change d'onglet, et la pastille suit l'onglet courant`() {
        val said = mutableListOf<String>()
        compose.setContent { Panel(onSelectionChange = { said += it }) }
        compose.waitForIdle()

        compose.onNodeWithText("Page galerie").performTouchInput { swipeLeft() }
        compose.waitForIdle()

        assertThat(said).containsExactly("meeshy")
        tab("Meeshy").assert(SemanticsMatcher.expectValue(SemanticsProperties.Selected, true))
    }

    @Test
    fun `une puce d'action des filtres rappelle l'hôte`() {
        val actions = mutableListOf<String>()
        compose.setContent { Panel(filters = filtersOf { actions += it }) }
        compose.waitForIdle()

        compose.onNodeWithContentDescription("Caméra").performClick()

        assertThat(actions).containsExactly("camera")
    }

    @Test
    fun `en feuille, le titre et le verbe de l'hôte se montrent, et le verbe agit`() {
        var posed = 0
        compose.setContent {
            Panel(
                presentation = MeeshyAddPanelPresentation.Sheet,
                title = "Ajouter à la scène",
                verb = MeeshyAddPanelVerb(title = "Poser (2)") { posed += 1 },
            )
        }
        compose.waitForIdle()

        compose.onNodeWithText("Ajouter à la scène").assertIsDisplayed()
        compose.onNodeWithText("Poser (2)").assertIsDisplayed().performClick()
        assertThat(posed).isEqualTo(1)
    }

    @Test
    fun `la poignée de défilement rapide se règle de repère en repère, et dit le repère courant`() {
        val jumped = mutableListOf<String>()
        val marks = mapOf(
            "galerie" to MeeshyAddPanelMarks(
                marks = listOf(
                    MeeshyAddPanelMark("2026-12", "Décembre 2026", "2026"),
                    MeeshyAddPanelMark("2026-11", "Novembre 2026", "2026"),
                    MeeshyAddPanelMark("2025-08", "Août 2025", "2025"),
                ),
                current = "2026-12",
                label = "Défiler par date",
                onMark = { jumped += it.id },
            ),
        )
        compose.setContent { Panel(marks = marks) }
        compose.waitForIdle()

        val handle = compose.onNodeWithContentDescription("Défiler par date")
        handle.assert(SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, "Décembre 2026"))
        val range = handle.fetchSemanticsNode().config.getOrNull(SemanticsProperties.ProgressBarRangeInfo)
        assertThat(range?.range?.endInclusive).isEqualTo(2f)

        handle.performSemanticsAction(SemanticsActions.SetProgress) { it(1f) }

        assertThat(jumped).containsExactly("2026-11")
    }

    @Test
    fun `moins de deux repères — la marge reste, sans poignée`() {
        val marks = mapOf(
            "galerie" to MeeshyAddPanelMarks(
                marks = listOf(MeeshyAddPanelMark("2026-12", "Décembre 2026")),
                current = "2026-12",
                label = "Défiler par date",
                onMark = {},
            ),
        )
        compose.setContent { Panel(marks = marks) }
        compose.waitForIdle()

        compose.onNodeWithContentDescription("Défiler par date").assertDoesNotExist()
    }
}
