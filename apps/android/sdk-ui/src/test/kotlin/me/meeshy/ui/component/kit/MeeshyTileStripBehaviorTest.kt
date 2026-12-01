package me.meeshy.ui.component.kit

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.click
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * K19 — la bande de vignettes rendue : ce que le lecteur d'écran lit (nom, rôle, valeur, élément ajustable, actions
 * nommées), ce que le doigt déclenche, la cible tactile, l'encombrement, la courante en vue, et que changer la sélection ne
 * recompose que deux vignettes quand défiler n'en recompose aucune. Miroir des témoins de comportement de
 * `MeeshyTileStripTests` (iOS). Les lois pures sont dans `MeeshyTileStripTest`.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MeeshyTileStripBehaviorTest {

    @get:Rule
    val compose = createComposeRule()

    private fun show(content: @Composable () -> Unit) {
        compose.setContent { MeeshyTheme(darkTheme = false) { content() } }
        compose.waitForIdle()
    }

    private fun tile(id: String, title: String = id) = MeeshyTile(id = id, title = title)

    private val looks = listOf("Aucun", "Chaud", "Froid", "Mono", "Vif").map { tile(it) }

    private val manyLooks = listOf("Aucun", "Chaud", "Froid", "Mono", "Vif", "Doux", "Film", "Aube", "Nuit", "Sépia", "Néon", "Mat").map { tile(it) }

    private fun isShown(description: String): Boolean =
        runCatching { compose.onNodeWithContentDescription(description).assertIsDisplayed() }.isSuccess

    @Composable
    private fun Strip(
        tiles: List<MeeshyTile<String>> = looks,
        selection: String? = "Chaud",
        modifier: Modifier = Modifier,
        label: String = "Looks",
        onSelect: (String) -> Unit = {},
        layout: MeeshyTileStripLayout = MeeshyTileStripLayout.Strip,
        tileSize: DpSize = DpSize(50.dp, 64.dp),
        names: MeeshyTileNames = MeeshyTileNames.Each,
        isSolo: Boolean = false,
        enabled: Boolean = true,
        currentGestures: MeeshyTileCurrentGestures? = null,
        onVisibleRange: ((IntRange?) -> Unit)? = null,
        onScrollingChange: ((Boolean) -> Unit)? = null,
        preview: @Composable (MeeshyTile<String>, MeeshyTileState) -> Unit = { _, _ -> },
    ) {
        MeeshyTileStrip(
            tiles = tiles,
            selection = selection,
            label = label,
            onSelect = onSelect,
            modifier = modifier,
            layout = layout,
            tileSize = tileSize,
            names = names,
            isSolo = isSolo,
            enabled = enabled,
            currentGestures = currentGestures,
            onVisibleRange = onVisibleRange,
            onScrollingChange = onScrollingChange,
            preview = preview,
        )
    }

    // region Le nom, le role et la valeur

    @Test
    fun `une vignette est un bouton radio nomme, la courante est selectionnee`() {
        show { Strip() }

        compose.onNodeWithContentDescription("Chaud")
            .assertHasClickAction()
            .assertIsSelected()
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.RadioButton))
        compose.onNodeWithContentDescription("Froid").assert(SemanticsMatcher.expectValue(SemanticsProperties.Selected, false))
    }

    @Test
    fun `le groupe porte son nom`() {
        show { Strip(label = "Filtres de la photo") }

        compose.onNodeWithContentDescription("Filtres de la photo").assertExists()
    }

    @Test
    fun `une vignette sans titre est nommee par son accessibilityLabel, avec son sous-titre sinon`() {
        val tiles = listOf(
            MeeshyTile(id = "font", title = "", accessibilityLabel = "Police moderne"),
            MeeshyTile(id = "film", title = "Film", subtitle = "Kodak"),
        )
        show { Strip(tiles = tiles, selection = null, names = MeeshyTileNames.None) }

        compose.onNodeWithContentDescription("Police moderne").assertHasClickAction()
        compose.onNodeWithContentDescription("Film, Kodak").assertHasClickAction()
    }

    @Test
    fun `l'aide d'une vignette est le libelle de son action`() {
        val tiles = listOf(tile("a").copy(hint = "Applique le look"), tile("b"))
        show { Strip(tiles = tiles, selection = "b") }

        val label = compose.onNodeWithContentDescription("a").fetchSemanticsNode().config.getOrNull(SemanticsActions.OnClick)?.label
        assertThat(label).isEqualTo("Applique le look")
    }

    // endregion

    // region Le geste

    @Test
    fun `toucher une autre vignette choisit une fois`() {
        val chosen = mutableListOf<String>()
        show { Strip(onSelect = { chosen += it }) }

        compose.onNodeWithContentDescription("Froid").performClick()

        assertThat(chosen).containsExactly("Froid")
    }

    @Test
    fun `la courante ne repond pas`() {
        val chosen = mutableListOf<String>()
        show { Strip(onSelect = { chosen += it }) }

        compose.onNodeWithContentDescription("Chaud").performClick()

        assertThat(chosen).isEmpty()
    }

    @Test
    fun `desactivee, la bande est annoncee et non activable`() {
        val chosen = mutableListOf<String>()
        show { Strip(enabled = false, onSelect = { chosen += it }) }

        compose.onNodeWithContentDescription("Froid").assertIsNotEnabled().performClick()

        assertThat(chosen).isEmpty()
    }

    @Test
    fun `une vignette desactivee ne declenche rien, ses voisines si`() {
        val tiles = looks.map { if (it.id == "Froid") it.copy(isEnabled = false) else it }
        val chosen = mutableListOf<String>()
        show { Strip(tiles = tiles, onSelect = { chosen += it }) }

        compose.onNodeWithContentDescription("Froid").assertIsNotEnabled().performClick()
        compose.onNodeWithContentDescription("Mono").performClick()

        assertThat(chosen).containsExactly("Mono")
    }

    @Test
    fun `la selection de l'hote est appliquee tout de suite`() {
        var selection by mutableStateOf<String?>("Chaud")
        show { Strip(selection = selection, onSelect = { selection = it }) }

        compose.onNodeWithContentDescription("Vif").performClick()
        compose.waitForIdle()

        compose.onNodeWithContentDescription("Vif").assertIsSelected()
        compose.onNodeWithContentDescription("Chaud").assert(SemanticsMatcher.expectValue(SemanticsProperties.Selected, false))
    }

    // endregion

    // region Les gestes de l'hote sur la courante

    @Test
    fun `la courante offre les actions que l'hote a nommees, et elles seules`() {
        var doubled = 0
        val phases = mutableListOf<MeeshyTileHoldPhase>()
        val gestures = MeeshyTileCurrentGestures(
            onDoubleTap = { doubled++ },
            doubleTapName = "Photographier",
            onHold = { phases += it },
            holdName = "Filmer",
        )
        show { Strip(currentGestures = gestures) }

        val actions = compose.onNodeWithContentDescription("Chaud").fetchSemanticsNode().config
            .getOrNull(SemanticsActions.CustomActions).orEmpty()
        assertThat(actions.map { it.label }).containsExactly("Photographier", "Filmer").inOrder()
        actions.forEach { it.action() }

        assertThat(doubled).isEqualTo(1)
        assertThat(phases).containsExactly(MeeshyTileHoldPhase.Began)
        assertThat(compose.onNodeWithContentDescription("Froid").fetchSemanticsNode().config.getOrNull(SemanticsActions.CustomActions)).isNull()
    }

    @Test
    fun `sans nom, un geste de l'hote n'offre aucune action`() {
        val gestures = MeeshyTileCurrentGestures(onDoubleTap = {})
        show { Strip(currentGestures = gestures) }

        assertThat(compose.onNodeWithContentDescription("Chaud").fetchSemanticsNode().config.getOrNull(SemanticsActions.CustomActions).orEmpty())
            .isEmpty()
    }

    // endregion

    // region Les dispositions

    @Test
    fun `une bande vide ne rend rien - ni hauteur ni marge`() {
        show { Box(Modifier.testTag("host")) { Strip(tiles = emptyList(), selection = null, label = "Vide", names = MeeshyTileNames.None) } }

        compose.onNodeWithTag("host").assertHeightIsEqualTo(0.dp)
    }

    @Test
    fun `en solo, seule la courante reste`() {
        show { Strip(isSolo = true) }

        compose.onNodeWithContentDescription("Chaud").assertIsDisplayed()
        compose.onNodeWithContentDescription("Froid").assertDoesNotExist()
    }

    @Test
    fun `en solo sans courante, rien n'est rendu`() {
        show { Box(Modifier.testTag("host")) { Strip(selection = null, isSolo = true) } }

        compose.onNodeWithTag("host").assertHeightIsEqualTo(0.dp)
    }

    @Test
    fun `la bande garde l'encombrement des vignettes, la reserve du cercle vit dans le defilement`() {
        show { Strip(names = MeeshyTileNames.None, tileSize = DpSize(56.dp, 72.dp), modifier = Modifier.testTag("strip")) }

        compose.onNodeWithTag("strip").assertHeightIsEqualTo(72.dp)
    }

    @Test
    fun `la grille replie les vignettes sur quatre colonnes egales`() {
        show {
            Box(Modifier.width(328.dp)) {
                Strip(tiles = manyLooks, selection = "Froid", layout = MeeshyTileStripLayout.Grid(columns = 4), tileSize = DpSize(70.dp, 56.dp))
            }
        }

        val first = compose.onNodeWithContentDescription("Aucun").getUnclippedBoundsInRoot()
        val fourth = compose.onNodeWithContentDescription("Mono").getUnclippedBoundsInRoot()
        val fifth = compose.onNodeWithContentDescription("Vif").getUnclippedBoundsInRoot()
        assertThat(fourth.top).isEqualTo(first.top)
        assertThat(fifth.top).isGreaterThan(first.top)
        assertThat(fifth.left).isEqualTo(first.left)
        compose.onNodeWithContentDescription("Froid").assertIsSelected()
    }

    @Test
    fun `le nom de la courante seul se lit sous la bande quand les noms sont current`() {
        show { Strip(names = MeeshyTileNames.Current) }

        compose.onNodeWithContentDescription("Chaud").assertIsSelected()
        compose.onNodeWithContentDescription("Chaud").assertHeightIsAtLeast(48.dp)
    }

    @Test
    fun `en RTL, la premiere vignette est a droite`() {
        show { CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) { Strip(selection = null) } }

        val first = compose.onNodeWithContentDescription("Aucun").getUnclippedBoundsInRoot()
        val second = compose.onNodeWithContentDescription("Chaud").getUnclippedBoundsInRoot()
        assertThat(first.left).isGreaterThan(second.left)
    }

    // endregion

    // region La cible tactile

    @Test
    fun `la cible tactile atteint 48 dp, meme pour une petite vignette`() {
        show { Strip(tileSize = DpSize(40.dp, 40.dp)) }

        compose.onNodeWithContentDescription("Froid").assertHeightIsAtLeast(48.dp).assertWidthIsAtLeast(48.dp)
    }

    // endregion

    // region Le carrousel

    @Test
    fun `un carrousel est un seul element ajustable, sa valeur est le nom de la courante`() {
        show { Strip(selection = "Mono", label = "Effets", layout = MeeshyTileStripLayout.Carousel(dimsNeighbours = true)) }

        val config = compose.onNodeWithContentDescription("Effets").fetchSemanticsNode().config
        assertThat(config.getOrNull(SemanticsProperties.StateDescription)).isEqualTo("Mono")
        assertThat(config.getOrNull(SemanticsProperties.ProgressBarRangeInfo)).isEqualTo(ProgressBarRangeInfo(3f, 0f..4f, 3))
        compose.onNodeWithContentDescription("Froid").assertDoesNotExist()
    }

    @Test
    fun `ajuster le carrousel choisit un pas plus loin, borne aux extremites`() {
        val chosen = mutableListOf<String>()
        show { Strip(selection = "Vif", label = "Effets", layout = MeeshyTileStripLayout.Carousel(), onSelect = { chosen += it }) }

        compose.onNodeWithContentDescription("Effets").performSemanticsAction(SemanticsActions.SetProgress) { it(3f) }
        compose.onNodeWithContentDescription("Effets").performSemanticsAction(SemanticsActions.SetProgress) { it(99f) }

        assertThat(chosen).containsExactly("Mono")
    }

    @Test
    fun `le carrousel offre aussi les actions nommees de l'hote`() {
        val gestures = MeeshyTileCurrentGestures(onDoubleTap = {}, doubleTapName = "Photographier")
        show { Strip(label = "Effets", layout = MeeshyTileStripLayout.Carousel(), currentGestures = gestures) }

        val labels = compose.onNodeWithContentDescription("Effets").fetchSemanticsNode().config
            .getOrNull(SemanticsActions.CustomActions).orEmpty().map { it.label }
        assertThat(labels).containsExactly("Photographier")
    }

    @Test
    fun `desactive, le carrousel est annonce et ne s'ajuste plus`() {
        val chosen = mutableListOf<String>()
        show { Strip(selection = "Vif", label = "Effets", layout = MeeshyTileStripLayout.Carousel(), enabled = false, onSelect = { chosen += it }) }

        val node = compose.onNodeWithContentDescription("Effets")
        node.assertIsNotEnabled()
        assertThat(node.fetchSemanticsNode().config.getOrNull(SemanticsActions.SetProgress)).isNull()
        assertThat(chosen).isEmpty()
    }

    @Test
    fun `toucher une voisine du carrousel la choisit une fois et la centre`() {
        val chosen = mutableListOf<String>()
        var selection by mutableStateOf<String?>("Chaud")
        show {
            Strip(
                selection = selection, label = "Effets", layout = MeeshyTileStripLayout.Carousel(),
                onSelect = { chosen += it; selection = it },
            )
        }

        compose.onNodeWithContentDescription("Effets").performTouchInput {
            click(Offset(centerX + 58.dp.toPx(), 44.dp.toPx()))
        }
        compose.waitForIdle()

        assertThat(chosen).containsExactly("Froid")
        val config = compose.onNodeWithContentDescription("Effets").fetchSemanticsNode().config
        assertThat(config.getOrNull(SemanticsProperties.ProgressBarRangeInfo)?.current).isEqualTo(2f)
    }

    @Test
    fun `un carrousel ouvert sans courante ne choisit pas la premiere vignette`() {
        val chosen = mutableListOf<String>()
        show { Strip(selection = null, label = "Effets", layout = MeeshyTileStripLayout.Carousel(), onSelect = { chosen += it }) }
        compose.waitForIdle()

        assertThat(chosen).isEmpty()
    }

    @Test
    fun `un carrousel dont le doigt traverse des vignettes ne choisit jamais deux fois la meme`() {
        val chosen = mutableListOf<String>()
        var selection by mutableStateOf<String?>("Aucun")
        show {
            Strip(
                tiles = manyLooks, selection = selection, label = "Effets", layout = MeeshyTileStripLayout.Carousel(),
                onSelect = { chosen += it; selection = it },
            )
        }

        compose.onNodeWithContentDescription("Effets").performTouchInput { swipeLeft() }
        compose.waitForIdle()

        assertThat(chosen).containsNoDuplicates()
        assertThat(chosen).isNotEmpty()
        assertThat(chosen.last()).isEqualTo(selection)
    }

    // endregion

    // region La performance

    @Test
    fun `changer la selection ne recompose que deux vignettes`() {
        val counts = mutableMapOf<String, Int>()
        val seen = mutableMapOf<String, MeeshyTileState>()
        val counting: @Composable (MeeshyTile<String>, MeeshyTileState) -> Unit = { tile, state ->
            counts[tile.id] = (counts[tile.id] ?: 0) + 1
            seen[tile.id] = state
        }
        var selection by mutableStateOf<String?>("Aucun")
        show { Strip(selection = selection, preview = counting) }
        val before = counts.toMap()

        selection = "Froid"
        compose.waitForIdle()

        val recomposed = counts.filter { (id, count) -> count > (before[id] ?: 0) }.keys
        assertWithMessage("avant=$before après=$counts").that(recomposed).containsExactly("Aucun", "Froid")
    }

    @Test
    fun `recomposer la bande a l'identique ne recompose aucune vignette`() {
        val counts = mutableMapOf<String, Int>()
        val seen = mutableMapOf<String, MeeshyTileState>()
        val counting: @Composable (MeeshyTile<String>, MeeshyTileState) -> Unit = { tile, state ->
            counts[tile.id] = (counts[tile.id] ?: 0) + 1
            seen[tile.id] = state
        }
        var tick by mutableStateOf(0)
        show {
            Box(Modifier.testTag("tick-$tick")) {
                Strip(selection = "Aucun", preview = counting)
            }
        }
        val before = counts.toMap()

        tick++
        compose.waitForIdle()

        assertWithMessage("avant=$before après=$counts").that(counts).isEqualTo(before)
    }

    @Test
    fun `defiler ne recompose aucune vignette deja affichee`() {
        val counts = mutableMapOf<String, Int>()
        val seen = mutableMapOf<String, MeeshyTileState>()
        val counting: @Composable (MeeshyTile<String>, MeeshyTileState) -> Unit = { tile, state ->
            counts[tile.id] = (counts[tile.id] ?: 0) + 1
            seen[tile.id] = state
        }
        show {
            Box(Modifier.width(200.dp)) {
                Strip(tiles = manyLooks, selection = null, preview = counting)
            }
        }
        val before = counts.toMap()
        assertThat(before).isNotEmpty()
        assertThat(seen.values.map { it.isSelected }).doesNotContain(true)

        compose.onNodeWithContentDescription("Looks").performTouchInput { swipeLeft() }
        compose.waitForIdle()

        before.forEach { (id, count) -> assertThat(counts.getValue(id)).isEqualTo(count) }
    }

    @Test
    fun `la plage visible ne part qu'au changement de plage`() {
        val ranges = mutableListOf<IntRange?>()
        show {
            Box(Modifier.width(200.dp)) {
                Strip(tiles = manyLooks, selection = null, onVisibleRange = { ranges += it })
            }
        }
        val initial = ranges.toList()

        compose.onNodeWithContentDescription("Looks").performTouchInput { swipeLeft() }
        compose.waitForIdle()

        assertThat(initial).hasSize(1)
        assertThat(ranges.size).isAtLeast(2)
        ranges.zipWithNext().forEach { (a, b) -> assertThat(a).isNotEqualTo(b) }
    }

    @Test
    fun `le defilement dit qu'il est en cours puis au repos`() {
        val moves = mutableListOf<Boolean>()
        show {
            Box(Modifier.width(200.dp)) {
                Strip(tiles = manyLooks, selection = null, onScrollingChange = { moves += it })
            }
        }

        compose.onNodeWithContentDescription("Looks").performTouchInput { swipeLeft() }
        compose.waitUntil(timeoutMillis = 5_000) { moves.lastOrNull() == false }

        assertThat(moves).containsExactly(true, false).inOrder()
    }

    // endregion

    // region Montrer la courante

    @Test
    fun `la courante est en vue a l'apparition, puis apres chaque changement`() {
        var selection by mutableStateOf<String?>("Mat")
        show { Box(Modifier.width(200.dp)) { Strip(tiles = manyLooks, selection = selection) } }

        assertThat(isShown("Mat")).isTrue()
        assertThat(isShown("Aucun")).isFalse()

        selection = "Aucun"
        compose.waitForIdle()

        assertThat(isShown("Aucun")).isTrue()
        assertThat(isShown("Mat")).isFalse()
    }

    @Test
    fun `sous reduire les animations, la courante est montree sans animation`() {
        var selection by mutableStateOf<String?>("Mat")
        show {
            CompositionLocalProvider(LocalReduceMotion provides true) {
                Box(Modifier.width(200.dp)) { Strip(tiles = manyLooks, selection = selection) }
            }
        }
        val before = compose.mainClock.currentTime

        selection = "Aucun"
        compose.waitForIdle()

        assertThat(isShown("Aucun")).isTrue()
        assertThat(compose.mainClock.currentTime - before).isLessThan(MeeshyTileRecipe.REVEAL_MILLIS.toLong())
    }

    @Test
    fun `l'apercu recoit l'etat de sa vignette`() {
        val states = mutableMapOf<String, MeeshyTileState>()
        show { Strip(enabled = true, preview = { tile, state -> states[tile.id] = state }) }

        assertThat(states.getValue("Chaud")).isEqualTo(MeeshyTileState(isSelected = true, isEnabled = true))
        assertThat(states.getValue("Froid")).isEqualTo(MeeshyTileState(isSelected = false, isEnabled = true))
    }

    // endregion
}
