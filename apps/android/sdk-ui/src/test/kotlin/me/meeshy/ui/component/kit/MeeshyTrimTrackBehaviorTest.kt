package me.meeshy.ui.component.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertDoesNotExist
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertExists
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.requestFocus
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import kotlin.math.abs
import kotlin.math.roundToLong
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * K21 — la piste de coupe RENDUE : ce que le lecteur d'écran lit, ce que le doigt et le clavier déclenchent, la paire
 * `onEditingChanged` autour de chaque geste. Miroir des témoins de comportement de `MeeshyTrimTrackTests` (iOS) ; la loi pure
 * et les vecteurs sont dans [MeeshyTrimTrackTest].
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MeeshyTrimTrackBehaviorTest {

    @get:Rule
    val compose = createComposeRule()

    private val ranges = mutableListOf<ClosedFloatingPointRange<Double>>()
    private val seeks = mutableListOf<Double>()
    private val editing = mutableListOf<Pair<MeeshyTrimTrackPart, Boolean>>()

    private fun show(content: @Composable () -> Unit) {
        compose.setContent { MeeshyTheme(darkTheme = true) { content() } }
        compose.waitForIdle()
    }

    @Composable
    private fun Track(
        duration: Double = 48.0,
        initial: ClosedFloatingPointRange<Double> = 18.0..33.0,
        keptText: String? = "Extrait 0:15",
        withHead: Boolean = true,
        canSeek: Boolean = true,
        enabled: Boolean = true,
        selection: MeeshyTrimTrackSelection = MeeshyTrimTrackSelection.Kept,
    ) {
        var range by remember { mutableStateOf(initial) }
        val head = remember { mutableDoubleStateOf(24.0) }
        MeeshyTrimTrack(
            names = NAMES,
            range = range,
            onRangeChange = { range = it; ranges += it },
            duration = duration,
            minimumSpan = 0.4,
            timeText = ::text,
            modifier = Modifier.width(TRACK_WIDTH),
            keptText = keptText,
            playhead = if (withHead) ({ head.doubleValue }) else null,
            onSeek = if (canSeek) ({ head.doubleValue = it; seeks += it }) else null,
            selection = selection,
            enabled = enabled,
            onEditingChanged = { part, isEditing -> editing += part to isEditing },
        ) {
            Box(Modifier.fillMaxSize().background(MeeshyMediaChromeColors.OnMediaMuted))
        }
    }

    /** Une abscisse de la piste (dp) lue en pixels de la racine : la source entière tient entre les deux retraits de 14. */
    private fun xOf(seconds: Double, duration: Double = 48.0): Float = with(compose.density) {
        (14.0 + seconds * (TRACK_WIDTH.value - 28.0) / duration).toFloat().dp.toPx()
    }

    private fun midY(): Float = with(compose.density) { 28.dp.toPx() }

    private fun handleCentre(start: Boolean, range: ClosedFloatingPointRange<Double> = 18.0..33.0): Float = with(compose.density) {
        xOf(if (start) range.start else range.endInclusive) + (if (start) -7f else 7f).dp.toPx()
    }

    // region Le nom, le rôle et la valeur

    @Test
    fun `un groupe nomme porte la duree gardee, puis trois elements reglables dans l'ordre de la piste`() {
        show { Track() }

        compose.onNodeWithContentDescription("Piste de coupe")
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, "15.0 s"))
        listOf("Début" to 0f, "Tête de lecture" to 1f, "Fin" to 2f).forEach { (name, index) ->
            compose.onNodeWithContentDescription(name)
                .assert(SemanticsMatcher.keyIsDefined(SemanticsProperties.ProgressBarRangeInfo))
                .assert(SemanticsMatcher.keyIsDefined(SemanticsActions.SetProgress))
                .assert(SemanticsMatcher.expectValue(SemanticsProperties.TraversalIndex, index))
        }
    }

    @Test
    fun `chaque element annonce sa valeur parlee`() {
        show { Track() }

        compose.onNodeWithContentDescription("Début").assert(SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, "18.0 s"))
        compose.onNodeWithContentDescription("Fin").assert(SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, "33.0 s"))
        compose.onNodeWithContentDescription("Tête de lecture")
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, "24.0 s"))
    }

    @Test
    fun `les poignees portent l'indication de la precision, la tete n'en porte pas`() {
        show { Track() }

        listOf("Début", "Fin").forEach {
            val action = compose.onNodeWithContentDescription(it).fetchSemanticsNode().config[SemanticsActions.OnLongClick]
            assertThat(action.label).isEqualTo(HINT)
        }
        compose.onNodeWithContentDescription("Tête de lecture").assert(SemanticsMatcher.keyNotDefined(SemanticsActions.OnLongClick))
    }

    @Test
    fun `sans onSeek, la tete n'est pas dans l'arbre d'accessibilite`() {
        show { Track(canSeek = false) }

        compose.onNodeWithContentDescription("Tête de lecture").assertDoesNotExist()
        compose.onNodeWithContentDescription("Début").assertExists()
    }

    @Test
    fun `sans playhead, la tete n'est pas dans l'arbre d'accessibilite`() {
        show { Track(withHead = false) }

        compose.onNodeWithContentDescription("Tête de lecture").assertDoesNotExist()
    }

    @Test
    fun `le releve se lit avec keptText et n'existe pas sans lui, il est masque au lecteur d'ecran`() {
        show { Track() }
        compose.onNodeWithText("Extrait 0:15", useUnmergedTree = true).assertExists()
        compose.onNodeWithText("Extrait 0:15").assertDoesNotExist()
    }

    @Test
    fun `sans keptText aucune place n'est gardee au releve`() {
        show { Track(keptText = null) }

        compose.onNodeWithText("Extrait 0:15", useUnmergedTree = true).assertDoesNotExist()
        compose.onNodeWithText("0:18", useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `une source trop courte n'a ni poignees ni cadre, la tete reste`() {
        show { Track(duration = 0.3, initial = 0.0..0.3) }

        compose.onNodeWithContentDescription("Début").assertDoesNotExist()
        compose.onNodeWithContentDescription("Fin").assertDoesNotExist()
        compose.onNodeWithContentDescription("Tête de lecture").assertExists()
    }

    @Test
    fun `desactivee, la piste est annoncee comme telle et ne se regle pas`() {
        show { Track(enabled = false) }

        listOf("Début", "Fin", "Tête de lecture").forEach {
            compose.onNodeWithContentDescription(it)
                .assertIsNotEnabled()
                .assert(SemanticsMatcher.keyNotDefined(SemanticsActions.SetProgress))
        }
        compose.onRoot().performTouchInput { down(Offset(handleCentre(start = true), midY())); moveBy(Offset(80f, 0f)); up() }
        compose.waitForIdle()

        assertThat(ranges).isEmpty()
        assertThat(editing).isEmpty()
        assertThat(seeks).isEmpty()
    }

    // endregion

    // region Cibles et sens

    @Test
    fun `chaque poignee et la tete ont une cible de 48 dp au moins`() {
        show { Track() }

        listOf("Début", "Fin", "Tête de lecture").forEach {
            val bounds = compose.onNodeWithContentDescription(it).getUnclippedBoundsInRoot()
            assertThat(bounds.width.value).isAtLeast(48f)
        }
    }

    @Test
    fun `le temps ne se met pas en miroir en RTL, le debut reste a gauche de la fin`() {
        show { CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) { Track() } }

        val start = compose.onNodeWithContentDescription("Début").getUnclippedBoundsInRoot()
        val end = compose.onNodeWithContentDescription("Fin").getUnclippedBoundsInRoot()
        assertThat(start.left.value).isLessThan(end.left.value)
    }

    // endregion

    // region Le doigt

    @Test
    fun `glisser une poignee la suit entre une paire d'edition, la borne opposee ne bouge pas`() {
        show { Track() }
        val shift = with(compose.density) { 30.dp.toPx() }

        compose.onRoot().performTouchInput {
            down(Offset(handleCentre(start = true), midY()))
            moveBy(Offset(shift, 0f))
            up()
        }
        compose.waitForIdle()

        assertThat(editing).containsExactly(MeeshyTrimTrackPart.Start to true, MeeshyTrimTrackPart.Start to false).inOrder()
        assertThat(ranges).isNotEmpty()
        assertThat(ranges.all { it.endInclusive == 33.0 }).isTrue()
        assertThat(abs(ranges.last().start - (18.0 + 30.0 / ((TRACK_WIDTH.value - 28.0) / 48.0)))).isLessThan(0.01)
    }

    @Test
    fun `une poignee s'arrete au plancher, elle ne traverse pas l'autre`() {
        show { Track() }
        val shift = with(compose.density) { 200.dp.toPx() }

        compose.onRoot().performTouchInput {
            down(Offset(handleCentre(start = true), midY()))
            moveBy(Offset(shift, 0f))
            up()
        }
        compose.waitForIdle()

        assertThat(ranges.last().start).isWithin(1e-9).of(33.0 - 0.4)
        assertThat(ranges.last().endInclusive).isEqualTo(33.0)
    }

    @Test
    fun `un glisse vertical est rendu a l'hote, ni plage ni edition`() {
        show { Track() }

        compose.onRoot().performTouchInput {
            down(Offset(handleCentre(start = true), midY()))
            moveBy(Offset(0f, 60f))
            up()
        }
        compose.waitForIdle()

        assertThat(ranges).isEmpty()
        assertThat(editing).isEmpty()
    }

    @Test
    fun `toucher la piste y pose la tete, bornee a la plage`() {
        show { Track() }

        compose.onRoot().performTouchInput { click(Offset(xOf(29.0), midY())) }
        compose.waitForIdle()
        assertThat(abs(seeks.last() - 29.0)).isLessThan(0.3)

        compose.onRoot().performTouchInput { click(Offset(xOf(44.0), midY())) }
        compose.waitForIdle()
        assertThat(seeks.last()).isEqualTo(33.0)
    }

    @Test
    fun `sans onSeek, toucher la piste ne fait rien`() {
        show { Track(canSeek = false) }

        compose.onRoot().performTouchInput { click(Offset(xOf(29.0), midY())) }
        compose.waitForIdle()

        assertThat(seeks).isEmpty()
    }

    @Test
    fun `glisser la tete la suit par onSeek entre une paire d'edition`() {
        show { Track() }
        val shift = with(compose.density) { 20.dp.toPx() }

        compose.onRoot().performTouchInput {
            down(Offset(xOf(24.0), midY()))
            moveBy(Offset(shift, 0f))
            up()
        }
        compose.waitForIdle()

        assertThat(editing).containsExactly(MeeshyTrimTrackPart.Playhead to true, MeeshyTrimTrackPart.Playhead to false).inOrder()
        assertThat(seeks.last()).isGreaterThan(24.0)
        assertThat(ranges).isEmpty()
    }

    @Test
    fun `la piste qui disparait doigt pose clot l'edition`() {
        var shown by mutableStateOf(true)
        show { if (shown) Track() }

        compose.onRoot().performTouchInput {
            down(Offset(handleCentre(start = false), midY()))
            moveBy(Offset(40f, 0f))
        }
        compose.waitForIdle()
        assertThat(editing).containsExactly(MeeshyTrimTrackPart.End to true)

        shown = false
        compose.waitForIdle()

        assertThat(editing).containsExactly(MeeshyTrimTrackPart.End to true, MeeshyTrimTrackPart.End to false).inOrder()
    }

    // endregion

    // region Lecteur d'écran et clavier

    @Test
    fun `un balayage du lecteur d'ecran regle la poignee d'un pas de 0,1 s, en une paire d'edition`() {
        show { Track() }

        compose.onNodeWithContentDescription("Début").performSemanticsAction(SemanticsActions.SetProgress) { it(19f) }
        compose.waitForIdle()

        assertThat(ranges.last().start).isWithin(1e-9).of(18.1)
        assertThat(editing).containsExactly(MeeshyTrimTrackPart.Start to true, MeeshyTrimTrackPart.Start to false).inOrder()
    }

    @Test
    fun `un balayage sur la tete avance d'une seconde`() {
        show { Track() }

        compose.onNodeWithContentDescription("Tête de lecture").performSemanticsAction(SemanticsActions.SetProgress) { it(30f) }
        compose.waitForIdle()

        assertThat(seeks.last()).isEqualTo(25.0)
        assertThat(editing).containsExactly(MeeshyTrimTrackPart.Playhead to true, MeeshyTrimTrackPart.Playhead to false).inOrder()
    }

    @Test
    fun `une fleche avance d'un pas, Maj d'un centieme, en une paire d'edition`() {
        show { Track() }

        compose.onNodeWithContentDescription("Fin").requestFocus().performKeyInput { pressKey(Key.DirectionRight) }
        compose.waitForIdle()
        assertThat(ranges.last().endInclusive).isWithin(1e-9).of(33.1)
        assertThat(editing).containsExactly(MeeshyTrimTrackPart.End to true, MeeshyTrimTrackPart.End to false).inOrder()

        compose.onNodeWithContentDescription("Fin").performKeyInput {
            keyDown(Key.ShiftLeft)
            pressKey(Key.DirectionLeft)
            keyUp(Key.ShiftLeft)
        }
        compose.waitForIdle()
        assertThat(ranges.last().endInclusive).isWithin(1e-9).of(33.09)
    }

    @Test
    fun `Debut et Fin portent la poignee aux butees`() {
        show { Track() }

        compose.onNodeWithContentDescription("Début").requestFocus().performKeyInput { pressKey(Key.MoveHome) }
        compose.waitForIdle()
        assertThat(ranges.last().start).isEqualTo(0.0)

        compose.onNodeWithContentDescription("Fin").requestFocus().performKeyInput { pressKey(Key.MoveEnd) }
        compose.waitForIdle()
        assertThat(ranges.last().endInclusive).isEqualTo(48.0)
    }

    @Test
    fun `en retrait, la tete se borne a la source et non a la plage`() {
        show { Track(selection = MeeshyTrimTrackSelection.Removed) }

        compose.onNodeWithContentDescription("Tête de lecture").requestFocus().performKeyInput { pressKey(Key.MoveEnd) }
        compose.waitForIdle()

        assertThat(seeks.last()).isEqualTo(48.0)
    }

    // endregion

    private fun text(time: Double, @Suppress("UNUSED_PARAMETER") style: MeeshyTrimTrackTimeStyle): String = when (style) {
        MeeshyTrimTrackTimeStyle.Spoken -> "${(time * 10).roundToLong() / 10.0} s"
        else -> "0:${(time).toInt().toString().padStart(2, '0')}"
    }

    private companion object {
        val TRACK_WIDTH = 320.dp
        val NAMES = MeeshyTrimTrackNames(
            track = "Piste de coupe", start = "Début", end = "Fin", playhead = "Tête de lecture", precisionHint = HINT_TEXT,
        )
        const val HINT = "Maintenir pour régler à la milliseconde"
        const val HINT_TEXT = HINT
    }
}
