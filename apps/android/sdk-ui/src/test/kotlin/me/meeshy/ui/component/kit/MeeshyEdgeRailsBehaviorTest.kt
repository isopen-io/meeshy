package me.meeshy.ui.component.kit

import androidx.activity.ComponentActivity
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTouchHeightIsEqualTo
import androidx.compose.ui.test.assertWidthIsEqualTo
import androidx.compose.ui.test.click
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

private object ProbeCounter {
    var compositions = 0
}

/** Un emplacement dont chaque composition se compte : le rail qui le porte ne se recompose pas quand son voisin change. */
private val CountingSlot: @Composable (String, MeeshyEdgeRailsPresentation) -> Unit = { _, _ ->
    SideEffect { ProbeCounter.compositions++ }
    Text("Coller")
}

private fun railItem(
    id: String,
    label: String,
    title: String? = null,
    isOn: Boolean = false,
    isEnabled: Boolean = true,
    role: MeeshyEdgeRailRole = MeeshyEdgeRailRole.Normal,
    longPressLabel: String? = null,
    value: String? = null,
): MeeshyEdgeRailItem = MeeshyEdgeRailItem(
    id = id, label = label, icon = MeeshyIcons.Photo, title = title, isOn = isOn, isEnabled = isEnabled, role = role,
    longPressLabel = longPressLabel, value = value,
)

private val AddTools = listOf(
    railItem("text", "Ajouter un texte", "Texte"),
    railItem("media", "Ajouter une photo", "Média"),
    railItem("sticker", "Ajouter un sticker", "Sticker"),
    railItem("sound", "Ajouter un son", "Son"),
    railItem("drawing", "Dessiner", "Dessin"),
    railItem("background", "Changer le fond", "Fond"),
)

private fun addRail(header: String? = null, items: List<MeeshyEdgeRailItem> = AddTools): MeeshyEdgeRailSpec =
    MeeshyEdgeRailSpec(name = "Ce qu'on pose", header = header, entries = items.map { MeeshyEdgeRailEntry.Item(it) })

private val SceneRail = MeeshyEdgeRailSpec(
    name = "La scène",
    header = "Scène",
    entries = listOf(
        MeeshyEdgeRailEntry.Item(railItem("preview", "Aperçu de la scène", "Aperçu")),
        MeeshyEdgeRailEntry.Item(railItem("more", "Plus d'options", "Plus")),
    ),
)

/**
 * K12 — les rails rendus : ce que le lecteur d'écran lit, les mesures de la capsule et de la rangée, le toucher (une action,
 * un appui long, un rail grisé ou rangé qui n'en sert aucun), la sortie et le rangement, le retournement RTL et ce que le rail
 * ne recompose pas. Miroir des témoins de comportement de `MeeshyEdgeRailsTests` (iOS). Les lois pures vivent dans
 * `MeeshyEdgeRailsTest`.
 *
 * L'écran de test fait 1000 dp à 1 px par dp : les mesures de la fiche se lisent telles quelles.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w1000dp-h800dp-mdpi")
class MeeshyEdgeRailsBehaviorTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun show(
        width: Int = HOST_WIDTH,
        height: Int = HOST_HEIGHT,
        direction: LayoutDirection = LayoutDirection.Ltr,
        reduceMotion: Boolean = false,
        content: @Composable () -> Unit,
    ) {
        compose.mainClock.autoAdvance = true
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                CompositionLocalProvider(
                    LocalLayoutDirection provides direction,
                    LocalReduceMotion provides reduceMotion,
                ) {
                    Box(Modifier.width(width.dp).height(height.dp).testTag(HOST)) { content() }
                }
            }
        }
        compose.waitForIdle()
    }

    // region Le nom, le role et l'ordre

    @Test
    fun `un rail court est un groupe nomme, chaque bouton garde son nom, et aucun mot n'est affiche`() {
        show { MeeshyEdgeRails(leading = addRail(header = "Ajouter"), onAction = {}) }

        compose.onNodeWithContentDescription("Ce qu'on pose").assertIsDisplayed()
        AddTools.forEach { compose.onNodeWithContentDescription(it.label).assertIsDisplayed() }
        compose.onNodeWithText("Texte").assertDoesNotExist()
        compose.onNodeWithText("AJOUTER").assertDoesNotExist()
    }

    @Test
    fun `un rail libelle lit son en-tete dans sa casse comme un titre, montre le mot de chaque rangee, et garde le nom de chaque rangee`() {
        show { MeeshyEdgeRails(leading = addRail(header = "Ajouter"), onAction = {}, presentation = MeeshyEdgeRailsPresentation.Labeled()) }

        compose.onNode(hasContentDescription("Ajouter") and SemanticsMatcher.keyIsDefined(SemanticsProperties.Heading))
            .assertIsDisplayed()
        compose.onNodeWithText("AJOUTER").assertDoesNotExist()
        compose.onNodeWithText("Texte", useUnmergedTree = true).assertIsDisplayed()
        compose.onNodeWithContentDescription("Ajouter un texte").assertIsDisplayed()
    }

    @Test
    fun `une rangee allumee se dit selectionnee`() {
        val lit = AddTools.map { if (it.id == "sound") it.copy(isOn = true) else it }
        show { MeeshyEdgeRails(leading = addRail(items = lit), onAction = {}, presentation = MeeshyEdgeRailsPresentation.Labeled()) }

        compose.onNodeWithContentDescription("Ajouter un son").assertIsSelected()
    }

    @Test
    fun `un rail sans entree ou sans rail n'existe pas`() {
        show { MeeshyEdgeRails(leading = MeeshyEdgeRailSpec(name = "Vide", entries = emptyList()), onAction = {}) }

        compose.onNodeWithContentDescription("Vide").assertDoesNotExist()
    }

    // endregion

    // region Les mesures

    @Test
    fun `un rail court mesure 54 de large et exactement n x 44 + (n - 1) x 6 + 10 de haut`() {
        show { MeeshyEdgeRails(leading = addRail(), onAction = {}) }

        compose.onNodeWithContentDescription("Ce qu'on pose")
            .assertWidthIsEqualTo(MeeshyEdgeRailsRecipe.compactWidth.dp)
            .assertHeightIsEqualTo(MeeshyEdgeRailsRecipe.length(count = 6, dividers = 0).dp)
    }

    @Test
    fun `un rail court trop haut defile - il prend la hauteur donnee, sans la depasser`() {
        val long = addRail(items = List(14) { railItem("tool-$it", "Outil $it") })
        show(height = 280) { MeeshyEdgeRails(leading = long, onAction = {}) }

        compose.onNodeWithContentDescription("Ce qu'on pose").assertHeightIsEqualTo(280.dp)
    }

    @Test
    fun `un rail libelle de 210 mesure 210 de large, sa rangee 44 de haut, avec une cible de 48`() = checkLabeledWidth(MeeshyEdgeRailWidth.Regular)

    @Test
    fun `un rail libelle de 150 mesure 150 de large, sa rangee 44 de haut, avec une cible de 48`() = checkLabeledWidth(MeeshyEdgeRailWidth.Narrow)

    @Test
    fun `un rail libelle de 112 mesure 112 de large, sa rangee 44 de haut, avec une cible de 48`() = checkLabeledWidth(MeeshyEdgeRailWidth.Tight)

    private fun checkLabeledWidth(width: MeeshyEdgeRailWidth) {
        show { MeeshyEdgeRails(leading = addRail(), onAction = {}, presentation = MeeshyEdgeRailsPresentation.Labeled(width)) }

        compose.onNodeWithContentDescription("Ce qu'on pose").assertWidthIsEqualTo(width.dp.dp)
        compose.onNodeWithContentDescription("Ajouter un texte")
            .assertHeightIsEqualTo(MeeshyEdgeRailsRecipe.rowHeight.dp)
            .assertTouchHeightIsEqualTo(MeeshyEdgeRailsRecipe.tapTarget.dp)
    }

    @Test
    fun `le rail de debut est a la marge du bord de debut, celui de fin au bord de fin`() {
        show { MeeshyEdgeRails(leading = addRail(), trailing = SceneRail, onAction = {}) }

        val leading = compose.onNodeWithContentDescription("Ce qu'on pose").getBoundsInRoot()
        val trailing = compose.onNodeWithContentDescription("La scène").getBoundsInRoot()
        assertThat(leading.left).isEqualTo(MeeshyEdgeRailsRecipe.defaultEdgeInset.dp)
        assertThat(trailing.right).isEqualTo((HOST_WIDTH - MeeshyEdgeRailsRecipe.defaultEdgeInset).dp)
    }

    @Test
    fun `RTL - les cotes s'echangent`() {
        show(direction = LayoutDirection.Rtl) { MeeshyEdgeRails(leading = addRail(), trailing = SceneRail, onAction = {}) }

        val leading = compose.onNodeWithContentDescription("Ce qu'on pose").getBoundsInRoot()
        val trailing = compose.onNodeWithContentDescription("La scène").getBoundsInRoot()
        assertThat(leading.right).isEqualTo((HOST_WIDTH - MeeshyEdgeRailsRecipe.defaultEdgeInset).dp)
        assertThat(trailing.left).isEqualTo(MeeshyEdgeRailsRecipe.defaultEdgeInset.dp)
    }

    @Test
    fun `la zone sure et ce que l'hote garde libre poussent le rail vers l'interieur`() {
        show {
            MeeshyEdgeRails(
                leading = addRail(),
                onAction = {},
                safeInset = 47.dp,
                leadingClearance = MeeshyEdgeRailClearance(inline = 20.dp),
            )
        }

        val bounds = compose.onNodeWithContentDescription("Ce qu'on pose").getBoundsInRoot()
        assertThat(bounds.left).isEqualTo((47 + MeeshyEdgeRailsRecipe.defaultEdgeInset + 20).dp)
    }

    // endregion

    // region Le toucher

    @Test
    fun `un toucher sert l'action UNE fois, avec l'identifiant de la rangee - court`() = checkTapServesOnce(MeeshyEdgeRailsPresentation.Compact)

    @Test
    fun `un toucher sert l'action UNE fois, avec l'identifiant de la rangee - libelle`() = checkTapServesOnce(MeeshyEdgeRailsPresentation.Labeled())

    private fun checkTapServesOnce(presentation: MeeshyEdgeRailsPresentation) {
        val actions = mutableListOf<String>()
        show { MeeshyEdgeRails(leading = addRail(), onAction = { actions += it }, presentation = presentation) }

        compose.onNodeWithContentDescription("Ajouter un son").performClick()
        compose.waitForIdle()

        assertThat(actions).containsExactly("sound")
    }

    @Test
    fun `une rangee desactivee ne sert rien - court`() = checkDisabledServesNothing(MeeshyEdgeRailsPresentation.Compact)

    @Test
    fun `une rangee desactivee ne sert rien - libelle`() = checkDisabledServesNothing(MeeshyEdgeRailsPresentation.Labeled())

    private fun checkDisabledServesNothing(presentation: MeeshyEdgeRailsPresentation) {
        val actions = mutableListOf<String>()
        val items = listOf(railItem("a", "Rangée A", isEnabled = false), railItem("b", "Rangée B", isEnabled = false))
        show { MeeshyEdgeRails(leading = addRail(items = items), onAction = { actions += it }, presentation = presentation) }

        compose.onNodeWithContentDescription("Rangée A").performClick()
        compose.waitForIdle()

        assertThat(actions).isEmpty()
    }

    @Test
    fun `un appui long sert onLongPress, jamais l'action - court`() = checkLongPress(MeeshyEdgeRailsPresentation.Compact)

    @Test
    fun `un appui long sert onLongPress, jamais l'action - libelle`() = checkLongPress(MeeshyEdgeRailsPresentation.Labeled())

    private fun checkLongPress(presentation: MeeshyEdgeRailsPresentation) {
        val actions = mutableListOf<String>()
        val longs = mutableListOf<String>()
        val items = listOf(
            railItem("long", "Changer de caméra", longPressLabel = "Choisir la caméra"),
            railItem("plain", "Sans appui long"),
        )
        show {
            MeeshyEdgeRails(
                leading = addRail(items = items),
                onAction = { actions += it },
                onLongPress = { longs += it },
                presentation = presentation,
            )
        }

        compose.onNodeWithContentDescription("Changer de caméra").performTouchInput { longClick(durationMillis = 800) }
        compose.waitForIdle()

        assertThat(longs).containsExactly("long")
        assertThat(actions).doesNotContain("long")
    }

    @Test
    fun `grise - le rail court est dessine mais ni lu, ni touche`() = checkDimmedIsInert(MeeshyEdgeRailsPresentation.Compact)

    @Test
    fun `grise - le rail libelle est dessine mais ni lu, ni touche`() = checkDimmedIsInert(MeeshyEdgeRailsPresentation.Labeled())

    private fun checkDimmedIsInert(presentation: MeeshyEdgeRailsPresentation) {
        val actions = mutableListOf<String>()
        show {
            MeeshyEdgeRails(
                leading = addRail(),
                onAction = { actions += it },
                presentation = presentation,
                visibility = MeeshyEdgeRailsVisibility.Dimmed,
            )
        }

        compose.onNodeWithContentDescription("Ajouter un texte").assertDoesNotExist()
        compose.onNodeWithContentDescription("Ce qu'on pose").assertDoesNotExist()
        compose.onNodeWithTag(HOST).performTouchInput { click(Offset(FIRST_DISC_X, FIRST_DISC_Y)) }
        compose.waitForIdle()

        assertThat(actions).isEmpty()
    }

    @Test
    fun `range en libelle - le rail garde sa place mais n'est ni lu ni touche`() {
        show {
            MeeshyEdgeRails(
                leading = addRail(),
                onAction = {},
                presentation = MeeshyEdgeRailsPresentation.Labeled(),
                visibility = MeeshyEdgeRailsVisibility.Hidden,
            )
        }

        compose.onNodeWithContentDescription("Ajouter un texte").assertDoesNotExist()
        compose.onNodeWithText("Texte", useUnmergedTree = true).assertIsDisplayed()
    }

    // endregion

    // region La sortie et le rangement

    @Test
    fun `un rail court range se demonte une fois la sortie jouee, et revient quand on le demande`() {
        var visibility by mutableStateOf(MeeshyEdgeRailsVisibility.Shown)
        show { MeeshyEdgeRails(leading = addRail(), onAction = {}, visibility = visibility) }
        compose.onNodeWithContentDescription("Ce qu'on pose").assertIsDisplayed()

        compose.runOnUiThread { visibility = MeeshyEdgeRailsVisibility.Hidden }
        compose.waitForIdle()
        compose.mainClock.advanceTimeBy(AFTER_SLIDE)
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Ce qu'on pose").assertDoesNotExist()

        compose.runOnUiThread { visibility = MeeshyEdgeRailsVisibility.Shown }
        compose.waitForIdle()
        compose.mainClock.advanceTimeBy(AFTER_SLIDE)
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Ce qu'on pose").assertIsDisplayed()
    }

    @Test
    fun `un rail qui repart sert encore le toucher pendant la sortie`() {
        var visibility by mutableStateOf(MeeshyEdgeRailsVisibility.Shown)
        val actions = mutableListOf<String>()
        show { MeeshyEdgeRails(leading = addRail(), onAction = { actions += it }, visibility = visibility) }

        compose.mainClock.autoAdvance = false
        compose.runOnUiThread { visibility = MeeshyEdgeRailsVisibility.Hidden }
        compose.waitForIdle()
        compose.mainClock.advanceTimeBy(DURING_SLIDE)
        compose.onNodeWithTag(HOST).performTouchInput { click(Offset(FIRST_DISC_X, FIRST_DISC_Y)) }
        compose.mainClock.advanceTimeBy(DURING_SLIDE)

        assertThat(actions).containsExactly("text")
    }

    @Test
    fun `reduire les animations - le rail est demonte apres 150 ms de fondu`() {
        var visibility by mutableStateOf(MeeshyEdgeRailsVisibility.Shown)
        show(reduceMotion = true) { MeeshyEdgeRails(leading = addRail(), onAction = {}, visibility = visibility) }

        compose.runOnUiThread { visibility = MeeshyEdgeRailsVisibility.Hidden }
        compose.waitForIdle()
        compose.mainClock.advanceTimeBy(AFTER_REDUCED_SLIDE)
        compose.waitForIdle()

        compose.onNodeWithContentDescription("Ce qu'on pose").assertDoesNotExist()
    }

    @Test
    fun `une liste nouvelle remplace l'ancienne en place - le rail ne ressort pas`() {
        var spec by mutableStateOf(addRail())
        show { MeeshyEdgeRails(leading = spec, onAction = {}) }

        compose.runOnUiThread { spec = addRail(items = AddTools.take(2)) }
        compose.waitForIdle()

        compose.onNodeWithContentDescription("Ajouter un texte").assertIsDisplayed()
        compose.onNodeWithContentDescription("Dessiner").assertDoesNotExist()
    }

    // endregion

    // region Les emplacements

    @Test
    fun `un emplacement custom recoit son identifiant et sa presentation, sans que K12 dessine Coller`() {
        val seen = mutableListOf<Pair<String, MeeshyEdgeRailsPresentation>>()
        val spec = MeeshyEdgeRailSpec(
            name = "Avec coller",
            entries = listOf(MeeshyEdgeRailEntry.Custom("paste"), MeeshyEdgeRailEntry.Item(railItem("text", "Ajouter un texte"))),
        )
        show {
            MeeshyEdgeRails(leading = spec, onAction = {}, custom = { id, presentation ->
                SideEffect { seen += id to presentation }
                Text("Coller")
            })
        }

        compose.onNodeWithText("Coller").assertIsDisplayed()
        assertThat(seen.map { it.first }.toSet()).containsExactly("paste")
        assertThat(seen.map { it.second }.toSet()).containsExactly(MeeshyEdgeRailsPresentation.Compact)
    }

    @Test
    fun `l'emplacement custom d'un rail sorti sert son propre toucher - court`() =
        checkSlotTouch(MeeshyEdgeRailsPresentation.Compact, MeeshyEdgeRailsVisibility.Shown, expectsTap = true)

    @Test
    fun `l'emplacement custom d'un rail sorti sert son propre toucher - libelle`() =
        checkSlotTouch(MeeshyEdgeRailsPresentation.Labeled(), MeeshyEdgeRailsVisibility.Shown, expectsTap = true)

    @Test
    fun `grise - l'emplacement custom d'un rail court ne sert aucun toucher`() =
        checkSlotTouch(MeeshyEdgeRailsPresentation.Compact, MeeshyEdgeRailsVisibility.Dimmed, expectsTap = false)

    @Test
    fun `grise - l'emplacement custom d'un rail libelle ne sert aucun toucher`() =
        checkSlotTouch(MeeshyEdgeRailsPresentation.Labeled(), MeeshyEdgeRailsVisibility.Dimmed, expectsTap = false)

    @Test
    fun `range en libelle - l'emplacement custom invisible ne sert aucun toucher`() =
        checkSlotTouch(MeeshyEdgeRailsPresentation.Labeled(), MeeshyEdgeRailsVisibility.Hidden, expectsTap = false)

    private fun checkSlotTouch(
        presentation: MeeshyEdgeRailsPresentation,
        visibility: MeeshyEdgeRailsVisibility,
        expectsTap: Boolean,
    ) {
        val pastes = mutableListOf<String>()
        val spec = MeeshyEdgeRailSpec(
            name = "Avec coller",
            entries = listOf(MeeshyEdgeRailEntry.Custom("paste"), MeeshyEdgeRailEntry.Item(railItem("text", "Ajouter un texte"))),
        )
        show {
            MeeshyEdgeRails(
                leading = spec,
                onAction = {},
                presentation = presentation,
                visibility = visibility,
                custom = { id, _ ->
                    Box(Modifier.size(SLOT_SIDE.dp).clickable { pastes += id })
                },
            )
        }

        val slotY = if (presentation == MeeshyEdgeRailsPresentation.Compact) COMPACT_SLOT_Y else LABELED_SLOT_Y
        compose.onNodeWithTag(HOST).performTouchInput { click(Offset(SLOT_X, slotY)) }
        compose.waitForIdle()

        if (expectsTap) assertThat(pastes).containsExactly("paste") else assertThat(pastes).isEmpty()
    }

    // endregion

    // region Ce que le rail ne recompose pas

    @Test
    fun `un rail ne se recompose pas quand l'autre rail change`() {
        var trailing by mutableStateOf(SceneRail)
        val withSlot = MeeshyEdgeRailSpec(
            name = "Avec coller",
            entries = listOf(MeeshyEdgeRailEntry.Custom("paste"), MeeshyEdgeRailEntry.Item(railItem("text", "Ajouter un texte"))),
        )
        ProbeCounter.compositions = 0
        show { MeeshyEdgeRails(leading = withSlot, trailing = trailing, onAction = {}, custom = CountingSlot) }
        val first = ProbeCounter.compositions

        compose.runOnUiThread { trailing = addRail(items = AddTools.take(3)) }
        compose.waitForIdle()

        assertThat(first).isAtLeast(1)
        assertThat(ProbeCounter.compositions).isEqualTo(first)
    }

    // endregion

    private companion object {
        const val HOST = "host"
        const val HOST_WIDTH = 600
        const val HOST_HEIGHT = 500
        const val DURING_SLIDE = 60L
        const val FIRST_DISC_X = 30f
        const val FIRST_DISC_Y = 125f
        const val AFTER_SLIDE = 400L
        const val AFTER_REDUCED_SLIDE = 200L
        const val SLOT_SIDE = 44

        /** Bord 10 + marge du rail : le centre horizontal de l'emplacement de tête, court (10 + 5 + 22) comme libellé (10 + 10 + 22). */
        const val SLOT_X = 38f

        /** Deux entrées centrées dans 500 : court, 104 de haut (198 + 5 + 22) ; libellé, 112 de haut (194 + 10 + 22). */
        const val COMPACT_SLOT_Y = 225f
        const val LABELED_SLOT_Y = 226f
    }
}
