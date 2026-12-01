package me.meeshy.ui.component.kit

import androidx.activity.ComponentActivity
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.SoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.click
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * K17 : le dock rendu. Ce que le lecteur d'écran lit, ce que le doigt et le retour matériel déclenchent, ce que le dock
 * laisse passer au contenu de l'hôte, la barre qui ne bouge pas quand le panneau remplace le clavier, et qu'elle ne se
 * recompose pas quand seul le contenu du panneau change. Miroir des témoins de comportement de `MeeshyKeyboardDockTests`
 * (iOS). Densité 1 et fenêtre de 1000 × 900 : les pixels sont des dp, l'égalité « au pixel » s'écrit sans tolérance.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w1000dp-h900dp-mdpi")
class MeeshyKeyboardDockBehaviorTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    /** Un clavier que le test pilote : la hauteur et la hauteur où il va, en dp. */
    private class FakeKeyboard : MeeshyKeyboardInsets {
        var ime by mutableFloatStateOf(0f)
        var goal by mutableFloatStateOf(0f)

        override fun bottom(density: Density): Float = ime

        override fun target(density: Density): Float = goal
    }

    private class FakeController : SoftwareKeyboardController {
        var shown = 0
        var hidden = 0

        override fun show() {
            shown += 1
        }

        override fun hide() {
            hidden += 1
        }
    }

    private val keyboard = FakeKeyboard()
    private val controller = FakeController()
    private var input by mutableStateOf<MeeshyKeyboardDockInput>(MeeshyKeyboardDockInput.Keyboard)
    private val heard = mutableListOf<String>()
    private val changes = mutableListOf<MeeshyKeyboardDockInput>()
    private var confirms = 0

    private fun tools(enabled: Boolean = true) = listOf(
        MeeshyKeyboardDockItem("font", "Police et effet", MeeshyIcons.TextFields, isEnabled = enabled, hint = "Ouvre les polices"),
        MeeshyKeyboardDockItem("color", "Couleur et contour", MeeshyIcons.Palette),
        MeeshyKeyboardDockItem("align", "Alignement", MeeshyIcons.AlignLeft),
        MeeshyKeyboardDockItem("mention", "Mentionner", MeeshyIcons.Check, opensPanel = false),
    )

    private fun confirm(enabled: Boolean = true) = MeeshyKeyboardDockConfirm(
        title = "OK", label = "Valider le texte", action = { confirms += 1 }, hint = "Termine l'écriture", isEnabled = enabled,
    )

    private fun show(
        width: Int = FRAME_WIDTH,
        direction: LayoutDirection = LayoutDirection.Ltr,
        content: @Composable () -> Unit,
    ) {
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                CompositionLocalProvider(LocalLayoutDirection provides direction, LocalSoftwareKeyboardController provides controller) {
                    Box(Modifier.size(width.dp, FRAME_HEIGHT.dp).testTag(FRAME)) { content() }
                }
            }
        }
        compose.waitForIdle()
    }

    @Composable
    private fun Dock(
        items: List<MeeshyKeyboardDockItem> = tools(),
        isActive: Boolean = true,
        state: MeeshyKeyboardDockState = remember { MeeshyKeyboardDockState() },
        confirmation: MeeshyKeyboardDockConfirm = confirm(),
        onKeyboardDismissed: () -> Unit = {},
        onPlaceChange: ((MeeshyKeyboardDockPlace) -> Unit)? = null,
        glyph: (@Composable (String, androidx.compose.ui.unit.Dp) -> Unit)? = null,
        above: (@Composable () -> Unit)? = null,
        panel: @Composable androidx.compose.foundation.layout.ColumnScope.(String) -> Unit = { id -> Text("Contenu $id") },
    ) {
        MeeshyKeyboardDock(
            label = BAR,
            items = items,
            input = input,
            onInputChange = {
                changes += it
                input = it
            },
            confirm = confirmation,
            state = state,
            isActive = isActive,
            keyboard = keyboard,
            windowHeight = FRAME_HEIGHT.dp,
            onItem = { heard += it },
            onKeyboardDismissed = onKeyboardDismissed,
            onPlaceChange = onPlaceChange,
            glyph = glyph,
            above = above,
            panel = panel,
        )
    }

    private fun raise(height: Float) {
        compose.runOnUiThread {
            keyboard.ime = height
            keyboard.goal = height
        }
        compose.waitForIdle()
    }

    private fun lower() = raise(0f)

    // region Le nom, le role et la valeur

    @Test
    fun `la barre est un groupe nomme, chaque outil porte son nom et aucune legende n'est peinte`() {
        show { Dock() }

        compose.onNodeWithContentDescription(BAR).assertExists()
        listOf("Police et effet", "Couleur et contour", "Alignement", "Mentionner").forEach {
            compose.onNodeWithContentDescription(it)
                .assert(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Button))
                .assertHasClickAction()
        }
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.Text), useUnmergedTree = true).assertCountEquals(1)
    }

    @Test
    fun `OK dit son nom, pas son titre, et porte son indice`() {
        show { Dock() }

        compose.onNodeWithContentDescription("Valider le texte")
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Button))
            .assert(SemanticsMatcher("l'indice de OK") { it.config.getOrNull(SemanticsActions.OnClick)?.label == "Termine l'écriture" })
    }

    @Test
    fun `un outil a panneau est annonce developpe ou reduit, une action simple ne l'est pas`() {
        show { Dock() }

        compose.onNodeWithContentDescription("Police et effet").assert(SemanticsMatcher.keyIsDefined(SemanticsActions.Expand))
        compose.onNodeWithContentDescription("Mentionner").assert(SemanticsMatcher.keyNotDefined(SemanticsActions.Expand))

        compose.onNodeWithContentDescription("Police et effet").performClick()
        compose.waitForIdle()

        compose.onNodeWithContentDescription("Police et effet").assert(SemanticsMatcher.keyIsDefined(SemanticsActions.Collapse))
    }

    @Test
    fun `l'ouverture d'un panneau annonce son nom, le retour au clavier ne dit rien`() {
        show { Dock() }
        compose.onAllNodes(SemanticsMatcher.expectValue(SemanticsProperties.PaneTitle, "Couleur et contour")).assertCountEquals(0)

        compose.onNodeWithContentDescription("Couleur et contour").performClick()
        compose.waitForIdle()

        compose.onAllNodes(SemanticsMatcher.expectValue(SemanticsProperties.PaneTitle, "Couleur et contour")).assertCountEquals(1)
        compose.onNodeWithContentDescription("Couleur et contour").performClick()
        compose.waitForIdle()
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.PaneTitle)).assertCountEquals(0)
    }

    @Test
    fun `l'ordre de lecture - les outils du debut a la fin, puis OK`() {
        show { Dock() }

        val left = listOf("Police et effet", "Couleur et contour", "Alignement", "Mentionner", "Valider le texte").map {
            compose.onNodeWithContentDescription(it).fetchSemanticsNode().boundsInRoot.left
        }
        assertThat(left).isInStrictOrder()
    }

    @Test
    fun `en RTL, les outils partent du bord de debut et OK se pose au bord de fin`() {
        show(direction = LayoutDirection.Rtl) { Dock() }

        val font = compose.onNodeWithContentDescription("Police et effet").fetchSemanticsNode().boundsInRoot.left
        val ok = compose.onNodeWithContentDescription("Valider le texte").fetchSemanticsNode().boundsInRoot.left
        assertThat(font).isGreaterThan(ok)
    }

    // endregion

    // region Les gestes

    @Test
    fun `un outil a panneau - l'hote entend l'outil une fois et l'entree elue, et la bascule referme`() {
        show { Dock() }

        compose.onNodeWithContentDescription("Police et effet").performClick()
        compose.onNodeWithContentDescription("Couleur et contour").performClick()
        compose.onNodeWithContentDescription("Couleur et contour").performClick()

        assertThat(heard).containsExactly("font", "color", "color").inOrder()
        assertThat(changes).containsExactly(
            MeeshyKeyboardDockInput.Panel("font"), MeeshyKeyboardDockInput.Panel("color"), MeeshyKeyboardDockInput.Keyboard,
        ).inOrder()
    }

    @Test
    fun `une action simple ne change pas l'entree`() {
        show { Dock() }

        compose.onNodeWithContentDescription("Mentionner").performClick()

        assertThat(heard).containsExactly("mention")
        assertThat(changes).isEmpty()
    }

    @Test
    fun `un outil desactive - ni action ni changement d'entree, annonce desactive`() {
        show { Dock(items = tools(enabled = false)) }

        compose.onNodeWithContentDescription("Police et effet").assertIsNotEnabled().performClick()

        assertThat(heard).isEmpty()
        assertThat(changes).isEmpty()
    }

    @Test
    fun `OK part une fois, rien s'il est desactive`() {
        show { Dock() }
        compose.onNodeWithContentDescription("Valider le texte").performClick()
        assertThat(confirms).isEqualTo(1)
    }

    @Test
    fun `OK desactive ne part pas`() {
        show { Dock(confirmation = confirm(enabled = false)) }

        compose.onNodeWithContentDescription("Valider le texte").assertIsNotEnabled().performClick()

        assertThat(confirms).isEqualTo(0)
    }

    @Test
    fun `le retour materiel rend le clavier quand un panneau est ouvert`() {
        show { Dock() }
        compose.onNodeWithContentDescription("Alignement").performClick()
        compose.waitForIdle()

        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()

        assertThat(input).isEqualTo(MeeshyKeyboardDockInput.Keyboard)
    }

    @Test
    fun `sans panneau, le retour materiel va a l'hote`() {
        var fallbacks = 0
        compose.activity.onBackPressedDispatcher.addCallback(
            object : androidx.activity.OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    fallbacks += 1
                }
            },
        )
        show { Dock() }

        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()

        assertThat(fallbacks).isEqualTo(1)
        assertThat(changes).isEmpty()
    }

    @Test
    fun `un toucher hors de la capsule traverse vers l'hote, un toucher dans le panneau ne traverse pas`() {
        var hostTouches = 0
        show {
            Box(Modifier.fillMaxSize().testTag(HOST).clickable { hostTouches += 1 })
            Dock()
        }

        compose.onNodeWithTag(HOST).performTouchInput { click(androidx.compose.ui.geometry.Offset(width / 2f, 40f)) }
        assertThat(hostTouches).isEqualTo(1)

        compose.onNodeWithContentDescription("Alignement").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag(HOST).performTouchInput { click(androidx.compose.ui.geometry.Offset(width / 2f, height - 20f)) }
        assertThat(hostTouches).isEqualTo(1)
    }

    // endregion

    // region Le clavier et le panneau

    @Test
    fun `le panneau a la hauteur du clavier retenu et la barre garde sa position a la bascule, au pixel`() {
        show { Dock() }
        raise(291f)
        val onKeyboard = compose.onNodeWithContentDescription(BAR).fetchSemanticsNode().boundsInRoot

        compose.onNodeWithContentDescription("Couleur et contour").performClick()
        lower()

        val onPanel = compose.onNodeWithContentDescription(BAR).fetchSemanticsNode().boundsInRoot
        assertThat(onPanel).isEqualTo(onKeyboard)
        compose.onNode(SemanticsMatcher.expectValue(SemanticsProperties.PaneTitle, "Couleur et contour")).assertHeightIsEqualTo(291.dp)
    }

    @Test
    fun `le panneau sans clavier mesure prend le repli, borne a 45 pour cent de la fenetre`() {
        show { Dock() }

        compose.onNodeWithContentDescription("Alignement").performClick()
        compose.waitForIdle()

        compose.onNode(SemanticsMatcher.expectValue(SemanticsProperties.PaneTitle, "Alignement")).assertHeightIsEqualTo(291.dp)
    }

    @Test
    fun `le panneau est la seule surface dessous la barre, et son contenu change sans que la barre bouge`() {
        show { Dock() }
        raise(291f)
        compose.onNodeWithContentDescription("Police et effet").performClick()
        lower()
        val before = compose.onNodeWithContentDescription(BAR).fetchSemanticsNode().boundsInRoot

        compose.onNodeWithContentDescription("Couleur et contour").performClick()
        compose.waitForIdle()

        assertThat(compose.onNodeWithContentDescription(BAR).fetchSemanticsNode().boundsInRoot).isEqualTo(before)
    }

    @Test
    fun `ouvrir un panneau range le clavier, le rendre le leve, et rien a la premiere composition`() {
        show { Dock() }
        assertThat(controller.shown to controller.hidden).isEqualTo(0 to 0)

        compose.onNodeWithContentDescription("Police et effet").performClick()
        compose.waitForIdle()
        assertThat(controller.hidden).isEqualTo(1)

        compose.onNodeWithContentDescription("Police et effet").performClick()
        compose.waitForIdle()
        assertThat(controller.shown).isEqualTo(1)
    }

    @Test
    fun `le clavier qui remonte de lui-meme, champ touche, rend le clavier a l'entree`() {
        show { Dock() }
        compose.onNodeWithContentDescription("Couleur et contour").performClick()
        compose.waitForIdle()
        changes.clear()

        raise(291f)

        assertThat(changes).containsExactly(MeeshyKeyboardDockInput.Keyboard)
        assertThat(input).isEqualTo(MeeshyKeyboardDockInput.Keyboard)
    }

    @Test
    fun `le rangement par le systeme se dit clavier leve, jamais a l'ouverture d'un panneau`() {
        var dismissed = 0
        show { Dock(onKeyboardDismissed = { dismissed += 1 }) }
        raise(291f)

        compose.onNodeWithContentDescription("Police et effet").performClick()
        compose.waitForIdle()
        lower()
        assertThat(dismissed).isEqualTo(0)

        compose.onNodeWithContentDescription("Police et effet").performClick()
        compose.waitForIdle()
        raise(291f)
        lower()
        assertThat(dismissed).isEqualTo(1)
    }

    @Test
    fun `la place est publiee une fois par mouvement, avec la reserve du dock`() {
        val places = mutableListOf<MeeshyKeyboardDockPlace>()
        show { Dock(onPlaceChange = { places += it }) }
        val initial = places.size

        raise(291f)
        raise(291f)

        val moved = places.drop(initial)
        assertThat(moved).hasSize(moved.distinct().size)
        assertThat(moved.last()).isEqualTo(
            MeeshyKeyboardDockPlace(reserve = 291f + 6f + 52f + 14f, keyboard = 291f, durationMs = 250, isFloating = false),
        )
    }

    @Test
    fun `le dock qui se retire publie une place nulle, une seule fois`() {
        val places = mutableListOf<MeeshyKeyboardDockPlace>()
        var active by mutableStateOf(true)
        show { Dock(isActive = active, onPlaceChange = { places += it }) }
        raise(291f)
        assertThat(places.last().reserve).isEqualTo(291f + 6f + 52f + 14f)

        compose.runOnUiThread { active = false }
        compose.waitForIdle()
        val count = places.size
        lower()

        assertThat(places.last()).isEqualTo(
            MeeshyKeyboardDockPlace(reserve = 0f, keyboard = 291f, durationMs = 250, isFloating = false),
        )
        assertThat(places).hasSize(count)
    }

    @Test
    fun `l'hote lit la reserve dans l'etat, sans clavier elle couvre la barre posee au bas`() {
        val state = MeeshyKeyboardDockState()
        show { Dock(state = state) }
        val density = Density(1f)

        assertThat(state.reserve(density)).isEqualTo(12f + 52f + 14f)

        raise(291f)

        assertThat(state.reserve(density)).isEqualTo(291f + 6f + 52f + 14f)
    }

    // endregion

    // region La loi 13

    @Test
    fun `inactif, rien n'est monte et rien ne reste d'accroche`() {
        val state = MeeshyKeyboardDockState()
        show { Dock(isActive = false, state = state) }
        raise(291f)

        compose.onAllNodesWithContentDescription(BAR).assertCountEquals(0)
        compose.onAllNodesWithContentDescription("Valider le texte").assertCountEquals(0)
        assertThat(state.reserve(Density(1f))).isEqualTo(0f)
        assertThat(controller.hidden to controller.shown).isEqualTo(0 to 0)
    }

    @Test
    fun `un panneau dont l'outil a disparu rend le clavier`() {
        input = MeeshyKeyboardDockInput.Panel("gone")
        show { Dock() }

        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.PaneTitle)).assertCountEquals(0)
    }

    @Test
    fun `la bande se pose au-dessus de la barre a 4 dp, sans bande ni ecart`() {
        show { Dock(above = { Box(Modifier.size(100.dp, 30.dp).testTag(BAND)) }) }
        val band = compose.onNodeWithTag(BAND).fetchSemanticsNode().boundsInRoot
        val bar = compose.onNodeWithContentDescription(BAR).fetchSemanticsNode().boundsInRoot
        assertThat(bar.top - band.bottom).isEqualTo(4f)
    }

    @Test
    fun `sans bande, aucun noeud de bande`() {
        show { Dock() }

        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.TestTag)).assertCountEquals(1)
    }

    @Test
    fun `au plus cinq outils`() {
        val seven = (0 until 7).map { MeeshyKeyboardDockItem("i$it", "Outil $it", MeeshyIcons.Check) }
        show { Dock(items = seven) }

        (0 until 5).forEach { compose.onNodeWithContentDescription("Outil $it").assertExists() }
        compose.onAllNodesWithContentDescription("Outil 5").assertCountEquals(0)
        compose.onAllNodesWithContentDescription("Outil 6").assertCountEquals(0)
    }

    // endregion

    // region L'ajustement

    @Test
    fun `OK en coche quand la rangee ne tient plus, son nom toujours dit`() {
        val five = (0 until 5).map { MeeshyKeyboardDockItem("i$it", "Outil $it", MeeshyIcons.Check) }

        show(width = 262) { Dock(items = five) }

        compose.onNodeWithContentDescription("Valider le texte").assertExists()
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.Text), useUnmergedTree = true).assertCountEquals(0)
    }

    @Test
    fun `OK garde son titre quand la rangee tient`() {
        show(width = 320) {
            Dock(items = (0 until 5).map { MeeshyKeyboardDockItem("i$it", "Outil $it", MeeshyIcons.Check) })
        }

        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.Text), useUnmergedTree = true).assertCountEquals(1)
    }

    @Test
    fun `sans outil, la capsule epouse OK au bord de fin`() {
        show { Dock(items = emptyList()) }

        val bar = compose.onNodeWithContentDescription(BAR).fetchSemanticsNode().boundsInRoot
        val ok = compose.onNodeWithContentDescription("Valider le texte").fetchSemanticsNode().boundsInRoot
        assertThat(bar.right - ok.right).isAtMost(MeeshyKeyboardDockRecipe.barPadding + 2f)
    }

    @Test
    fun `sur grand ecran, la barre est bornee a 480 et centree`() {
        show(width = 820) { Dock() }

        val bar = compose.onNodeWithContentDescription(BAR).fetchSemanticsNode().boundsInRoot
        assertThat(bar.width).isEqualTo(480f)
        assertThat(bar.left).isEqualTo((820f - 480f) / 2f)
    }

    @Test
    fun `la barre fait 52 de haut, a 8 des bords, et son bas est a 6 du haut du clavier`() {
        show { Dock() }
        raise(291f)

        val frame = compose.onNodeWithTag(FRAME).fetchSemanticsNode().boundsInRoot
        val bar = compose.onNodeWithContentDescription(BAR).fetchSemanticsNode().boundsInRoot
        assertThat(bar.height).isEqualTo(52f)
        assertThat(bar.left - frame.left).isEqualTo(8f)
        assertThat(frame.bottom - bar.bottom).isEqualTo(291f + 6f)
    }

    // endregion

    // region La performance

    @Test
    fun `la barre n'est pas recomposee quand le contenu du panneau ou le clavier changent, elle l'est quand l'outil ouvert change`() {
        var barPasses by mutableIntStateOf(0)
        var inner by mutableStateOf("a")
        show {
            Dock(
                glyph = { _, _ -> SideEffect { barPasses += 1 } },
                panel = { Text("Panneau $inner") },
            )
        }
        raise(291f)
        compose.onNodeWithContentDescription("Police et effet").performClick()
        lower()
        val opened = barPasses

        compose.runOnUiThread { inner = "b" }
        compose.waitForIdle()

        assertThat(barPasses).isEqualTo(opened)
        compose.onNodeWithContentDescription("Couleur et contour").performClick()
        compose.waitForIdle()
        assertThat(barPasses).isGreaterThan(opened)
    }

    // endregion

    private companion object {
        const val FRAME = "frame"
        const val HOST = "host"
        const val BAND = "band"
        const val BAR = "Barre du texte"
        const val FRAME_WIDTH = 390
        const val FRAME_HEIGHT = 844
    }
}
