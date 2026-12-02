package me.meeshy.ui.component.kit

import androidx.activity.ComponentActivity
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertLeftPositionInRootIsEqualTo
import androidx.compose.ui.test.assertTopPositionInRootIsEqualTo
import androidx.compose.ui.test.assertWidthIsEqualTo
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.accessibility.AccessibilityAnnouncer
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * K25 rendu : les cibles n'existent que pendant un glisser, une par rappel passé, nommées au repos et au chaud, posées
 * par les emplacements de l'hôte ou par défaut, sans rien capter ni prendre le focus, sans miroir en RTL, sans recomposer
 * l'hôte à cible égale. Miroir de `MeeshyDragTargetsTests` (iOS), partie rendu.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w390dp-h844dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class MeeshyDragTargetsBehaviorTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val labels = MeeshyDragTargetsLabels(
        duplicate = DUPLICATE, duplicateHot = DUPLICATE_HOT, remove = REMOVE, removeHot = REMOVE_HOT,
    )

    private fun render(
        state: MeeshyDragTargetsState,
        direction: LayoutDirection = LayoutDirection.Ltr,
        reduceMotion: Boolean = false,
        topSlot: Rect? = null,
        bottomSlot: Rect? = null,
        onDuplicate: (() -> Unit)? = {},
        onRemove: (() -> Unit)? = {},
        announcer: AccessibilityAnnouncer? = null,
        host: @Composable () -> Unit = {},
    ) {
        compose.setContent {
            MeeshyTheme(darkTheme = true) {
                CompositionLocalProvider(LocalLayoutDirection provides direction, LocalReduceMotion provides reduceMotion) {
                    Box(Modifier.size(WIDTH_DP.dp, HEIGHT_DP.dp)) {
                        host()
                        if (announcer == null) {
                            MeeshyDragTargets(
                                state = state,
                                labels = labels,
                                modifier = Modifier.fillMaxSize(),
                                topSlot = topSlot,
                                bottomSlot = bottomSlot,
                                onDuplicate = onDuplicate,
                                onRemove = onRemove,
                            )
                        } else {
                            MeeshyDragTargetsHost(
                                state = state, labels = labels, modifier = Modifier.fillMaxSize(), topSlot = topSlot,
                                bottomSlot = bottomSlot, tone = null, haptic = MeeshyDragTargetsHaptic.Medium,
                                duplicateGlyph = {}, removeGlyph = {}, onDuplicate = onDuplicate, onRemove = onRemove,
                                announcer = announcer,
                            )
                        }
                    }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun open(state: MeeshyDragTargetsState) {
        compose.runOnUiThread { state.begin() }
        compose.waitForIdle()
    }

    private fun spy(): MeeshyDragTargetsState = MeeshyDragTargetsState(playHaptic = {})

    private val density get() = compose.density.density

    private fun pixels(dp: Float): Float = dp * density

    private fun centerOf(name: String): Offset = compose.onNodeWithContentDescription(name).fetchSemanticsNode().boundsInWindow.center

    private fun exists(name: String): Boolean = compose.onAllNodes(SemanticsMatcher.expectValue(SemanticsProperties.ContentDescription, listOf(name)))
        .fetchSemanticsNodes().isNotEmpty()

    @Test
    fun `hors glisser, rien dans l'arbre`() {
        render(spy())
        assertThat(exists(DUPLICATE)).isFalse()
        assertThat(exists(REMOVE)).isFalse()
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.Role)).assertCountEquals(0)
    }

    @Test
    fun `pendant un glisser, deux disques nommes au repos, la duplication puis la poubelle`() {
        val state = spy()
        render(state)
        open(state)
        compose.onNodeWithContentDescription(DUPLICATE).assertWidthIsEqualTo(DISC_DP.dp).assertHeightIsEqualTo(DISC_DP.dp)
        compose.onNodeWithContentDescription(REMOVE).assertWidthIsEqualTo(DISC_DP.dp).assertHeightIsEqualTo(DISC_DP.dp)
    }

    @Test
    fun `une cible par rappel passe, aucune sans rappel`() {
        val onlyRemove = spy()
        render(onlyRemove, onDuplicate = null)
        open(onlyRemove)
        assertThat(exists(DUPLICATE)).isFalse()
        assertThat(exists(REMOVE)).isTrue()
    }

    @Test
    fun `sans aucun rappel, aucune cible`() {
        val state = spy()
        render(state, onDuplicate = null, onRemove = null)
        open(state)
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.Role)).assertCountEquals(0)
    }

    @Test
    fun `par defaut la duplication est a 16 dp du bord sur, la poubelle au bas a 16 dp au moins, centrees`() {
        val state = spy()
        render(state)
        open(state)
        compose.onNodeWithContentDescription(DUPLICATE)
            .assertLeftPositionInRootIsEqualTo(((WIDTH_DP - DISC_DP) / 2f).dp)
            .assertTopPositionInRootIsEqualTo(MARGIN_DP.dp)
        compose.onNodeWithContentDescription(REMOVE).assertLeftPositionInRootIsEqualTo(((WIDTH_DP - DISC_DP) / 2f).dp)
        val bottom = compose.onNodeWithContentDescription(REMOVE).fetchSemanticsNode().boundsInRoot.bottom
        assertThat(bottom).isAtMost(pixels((HEIGHT_DP - MARGIN_DP).toFloat()) + 1f)
        assertThat(bottom).isGreaterThan(pixels((HEIGHT_DP - MARGIN_DP - DISC_DP).toFloat()))
    }

    @Test
    fun `les emplacements de l'hote posent la duplication sur le bord haut de la fente et la poubelle en son centre`() {
        val state = spy()
        render(
            state,
            topSlot = Rect(pixels(20f), pixels(84f), pixels(370f), pixels(128f)),
            bottomSlot = Rect(pixels(20f), pixels(752f), pixels(370f), pixels(816f)),
        )
        open(state)
        compose.onNodeWithContentDescription(DUPLICATE)
            .assertLeftPositionInRootIsEqualTo(((WIDTH_DP - DISC_DP) / 2f).dp)
            .assertTopPositionInRootIsEqualTo(84.dp)
        compose.onNodeWithContentDescription(REMOVE).assertTopPositionInRootIsEqualTo((784 - DISC_DP / 2f).dp)
    }

    @Test
    fun `survoler la poubelle donne le nom chaud, la duplication garde le sien`() {
        val state = spy()
        render(state)
        open(state)
        val remove = centerOf(REMOVE)
        compose.runOnUiThread { state.move(remove) }
        compose.waitForIdle()
        assertThat(state.hovered).isEqualTo(MeeshyDragTarget.Remove)
        assertThat(exists(REMOVE_HOT)).isTrue()
        assertThat(exists(REMOVE)).isFalse()
        assertThat(exists(DUPLICATE)).isTrue()
    }

    @Test
    fun `survoler la duplication donne son nom chaud`() {
        val state = spy()
        render(state)
        open(state)
        val duplicate = centerOf(DUPLICATE)
        compose.runOnUiThread { state.move(duplicate) }
        compose.waitForIdle()
        assertThat(state.hovered).isEqualTo(MeeshyDragTarget.Duplicate)
        assertThat(exists(DUPLICATE_HOT)).isTrue()
    }

    @Test
    fun `les cibles sont des images nommees, jamais un bouton ni un arret de tabulation`() {
        val state = spy()
        render(state)
        open(state)
        listOf(DUPLICATE, REMOVE).forEach { name ->
            compose.onNodeWithContentDescription(name)
                .assert(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Image))
                .assert(SemanticsMatcher.keyNotDefined(SemanticsActions.OnClick))
                .assert(SemanticsMatcher.keyNotDefined(SemanticsProperties.Focused))
                .assert(SemanticsMatcher.keyNotDefined(SemanticsActions.RequestFocus))
        }
    }

    @Test
    fun `aucun toucher n'est capte, ce qui est dessous le recoit`() {
        var taps = 0
        val state = spy()
        render(state) { Box(Modifier.fillMaxSize().testTag("dessous").clickable { taps += 1 }) }
        open(state)
        compose.onNodeWithTag("dessous").performClick()
        assertThat(taps).isEqualTo(1)
    }

    @Test
    fun `pas de miroir en RTL, les disques sont centres, au meme endroit qu'en LTR`() {
        val state = spy()
        render(state, direction = LayoutDirection.Rtl)
        open(state)
        compose.onNodeWithContentDescription(DUPLICATE).assertLeftPositionInRootIsEqualTo(((WIDTH_DP - DISC_DP) / 2f).dp)
        compose.onNodeWithContentDescription(REMOVE).assertLeftPositionInRootIsEqualTo(((WIDTH_DP - DISC_DP) / 2f).dp)
    }

    @Test
    fun `lacher sur la poubelle appelle le rappel et retire les cibles`() {
        var removed = 0
        val state = spy()
        render(state, onRemove = { removed += 1 })
        open(state)
        val remove = centerOf(REMOVE)
        compose.runOnUiThread { state.move(remove) }
        compose.waitForIdle()
        var returned: MeeshyDragTarget? = null
        compose.runOnUiThread { returned = state.end() }
        compose.waitForIdle()
        assertThat(returned).isEqualTo(MeeshyDragTarget.Remove)
        assertThat(removed).isEqualTo(1)
        assertThat(exists(REMOVE)).isFalse()
        assertThat(exists(REMOVE_HOT)).isFalse()
    }

    @Test
    fun `la sortie dure le temps d'un fondu, puis plus rien dans l'arbre`() {
        val state = spy()
        render(state)
        open(state)
        compose.mainClock.autoAdvance = false
        compose.runOnUiThread { state.cancel() }
        compose.mainClock.advanceTimeBy(MeeshyDragTargetsRecipe.EXIT_MILLIS / 3L)
        assertThat(exists(DUPLICATE)).isTrue()
        compose.mainClock.advanceTimeBy(MeeshyDragTargetsRecipe.EXIT_MILLIS * 3L)
        compose.mainClock.autoAdvance = true
        compose.waitForIdle()
        assertThat(exists(DUPLICATE)).isFalse()
    }

    @Test
    fun `cent mouvements a cible egale ne recomposent pas l'hote`() {
        var composed = 0
        val state = spy()
        render(state) { Probe(state) { composed += 1 } }
        open(state)
        val remove = centerOf(REMOVE)
        compose.runOnUiThread { state.move(remove) }
        compose.waitForIdle()
        val before = composed
        compose.runOnUiThread {
            repeat(100) { index -> state.move(Offset(remove.x + index % 4, remove.y + index % 3)) }
        }
        compose.waitForIdle()
        assertThat(composed).isEqualTo(before)
    }

    @Test
    fun `un second glisser reouvre les cibles et remesure leurs centres`() {
        var removed = 0
        val state = spy()
        render(state, onRemove = { removed += 1 })
        open(state)
        compose.runOnUiThread { state.cancel() }
        compose.waitForIdle()
        open(state)
        val remove = centerOf(REMOVE)
        compose.runOnUiThread { state.move(remove) }
        compose.waitForIdle()
        compose.runOnUiThread { state.end() }
        assertThat(removed).isEqualTo(1)
    }

    @Test
    fun `l'entree dans une cible s'annonce une fois avec son nom chaud, la sortie et les mouvements egaux se taisent`() {
        val said = mutableListOf<String>()
        val announcer = AccessibilityAnnouncer(isScreenReaderActive = { true }, sink = { text, _ -> said += text })
        val state = spy()
        render(state, announcer = announcer)
        open(state)
        val remove = centerOf(REMOVE)
        val duplicate = centerOf(DUPLICATE)
        compose.runOnUiThread { repeat(10) { index -> state.move(Offset(remove.x + index % 3, remove.y)) } }
        compose.waitForIdle()
        compose.runOnUiThread { state.move(Offset(remove.x, (remove.y + duplicate.y) / 2f)) }
        compose.waitForIdle()
        compose.runOnUiThread { state.move(duplicate) }
        compose.waitForIdle()
        assertThat(said).containsExactly(REMOVE_HOT, DUPLICATE_HOT).inOrder()
    }

    @Test
    fun `la sortie est un fondu, le disque garde son etat chaud et sa taille jusqu'au bout`() {
        val state = spy()
        render(state)
        open(state)
        val remove = centerOf(REMOVE)
        compose.runOnUiThread { state.move(remove) }
        compose.waitForIdle()
        val restWidth = compose.onNodeWithContentDescription(DUPLICATE).fetchSemanticsNode().boundsInRoot.width
        compose.mainClock.autoAdvance = false
        compose.runOnUiThread { state.end() }
        compose.mainClock.advanceTimeBy(MeeshyDragTargetsRecipe.EXIT_MILLIS / 2L)
        assertThat(exists(REMOVE_HOT)).isTrue()
        assertThat(exists(REMOVE)).isFalse()
        val exiting = compose.onNodeWithContentDescription(DUPLICATE).fetchSemanticsNode().boundsInRoot.width
        assertThat(exiting).isWithin(1f).of(restWidth)
        compose.mainClock.advanceTimeBy(MeeshyDragTargetsRecipe.EXIT_MILLIS * 3L)
        compose.mainClock.autoAdvance = true
        compose.waitForIdle()
        assertThat(exists(REMOVE_HOT)).isFalse()
    }

    @Composable
    private fun Probe(state: MeeshyDragTargetsState, onComposed: () -> Unit) {
        val hovered = state.hovered
        SideEffect {
            onComposed()
            hovered.hashCode()
        }
    }

    private companion object {
        const val DUPLICATE = "Déposer ici pour dupliquer"
        const val DUPLICATE_HOT = "Lâcher pour dupliquer"
        const val REMOVE = "Déposer ici pour retirer"
        const val REMOVE_HOT = "Lâcher pour retirer"
        const val WIDTH_DP = 390
        const val HEIGHT_DP = 844
        const val DISC_DP = 60
        const val MARGIN_DP = 16
    }
}
