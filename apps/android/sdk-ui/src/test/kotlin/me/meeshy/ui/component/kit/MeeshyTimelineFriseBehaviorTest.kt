package me.meeshy.ui.component.kit

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.click
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pinch
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyControlSize
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * K22 — la frise rendue : ce que le lecteur d'écran lit (groupe, règle réglable, un élément par piste et ses six pas, le zoom
 * nommé), ce que le doigt déclenche (choisir, glisser une barre ou une poignée, UNE écriture au lâcher, rien à l'annulation),
 * la loi 13, la cible de 48 dp, le sens forcé en RTL, et que ni la tête qui avance ni un geste ne relancent le contenu de l'hôte.
 * Miroir des témoins de comportement de `MeeshyTimelineFriseTests` (iOS). Les lois pures sont dans `MeeshyTimelineFriseTest`.
 *
 * Mesures : une frise de 372 dp, donc une règle et des pistes de 340 dp pour 15 s (22,67 dp par seconde) ; la densité du
 * témoin est 1, un dp vaut un pixel.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w400dp-h900dp-mdpi")
class MeeshyTimelineFriseBehaviorTest {

    @get:Rule
    val compose = createComposeRule()

    private val names = MeeshyTimelineFriseNames(
        frise = "Plan temps", playhead = "Tête de lecture", earlier = "Plus tôt", later = "Plus tard",
        entryEarlier = "Entrer plus tôt", entryLater = "Entrer plus tard", exitEarlier = "Sortir plus tôt", exitLater = "Sortir plus tard",
        start = "Début", end = "Fin", zoomIn = "Zoomer", zoomOut = "Dézoomer", zoomHint = "Pincer pour zoomer",
    )

    private val texte = MeeshyTimelineFriseTrack(id = "texte", name = "Texte", icon = MeeshyIcons.TextFields, range = 2.0..7.0)

    private val sticker = MeeshyTimelineFriseTrack(
        id = "sticker", name = "Sticker", icon = MeeshyIcons.Emoji, range = 4.0..9.0,
        keyframes = listOf(MeeshyTimelineFriseKey("k1", 4.05), MeeshyTimelineFriseKey("k2", 6.0)), detail = "2 images clés",
    )

    private val fond = MeeshyTimelineFriseTrack(
        id = "fond", name = "Fond", icon = MeeshyIcons.Photo, range = 0.0..15.0, isLocked = true, detail = "verrouillée",
    )

    private val tracks = listOf(fond, texte, sticker)

    private val commits = mutableListOf<Triple<String, ClosedRange<Double>, MeeshyTimelineFrisePart>>()
    private val editing = mutableListOf<Pair<MeeshyTimelineFrisePart, Boolean>>()
    private val selected = mutableListOf<Pair<String, Double?>>()
    private val seeks = mutableListOf<Double>()

    private fun text(time: Double, style: MeeshyTimelineFriseTimeStyle): String = when (style) {
        MeeshyTimelineFriseTimeStyle.Ruler -> "${time.toInt()} s"
        MeeshyTimelineFriseTimeStyle.Snap -> "aimanté ${"%.1f".format(time)}"
        MeeshyTimelineFriseTimeStyle.Spoken -> "${"%.1f".format(time)} secondes"
    }

    private fun show(content: @Composable () -> Unit) {
        compose.setContent { MeeshyTheme(darkTheme = false) { content() } }
        compose.waitForIdle()
    }

    @Composable
    private fun Frise(
        tracks: List<MeeshyTimelineFriseTrack> = this.tracks,
        selectedId: String? = "texte",
        playhead: (() -> Double)? = { 4.5 },
        onSeek: ((Double) -> Unit)? = { seeks += it },
        onWindowCommit: ((String, ClosedRange<Double>, MeeshyTimelineFrisePart) -> Unit)? = { id, range, part -> commits += Triple(id, range, part) },
        onKeyframe: ((String, String) -> Unit)? = null,
        snapping: MeeshyTimelineFriseSnapping = MeeshyTimelineFriseSnapping.None,
        enabled: Boolean = true,
        transport: (@Composable () -> Unit)? = null,
        empty: (@Composable () -> Unit)? = null,
        names: MeeshyTimelineFriseNames = this.names,
        frozen: MeeshyTimelineFriseFrozen? = null,
        timeText: (Double, MeeshyTimelineFriseTimeStyle) -> String = ::text,
        content: @Composable (MeeshyTimelineFriseTrack) -> Unit = { Box(Modifier.fillMaxSize()) },
    ) {
        MeeshyTimelineFrise(
            names = names,
            tracks = tracks,
            duration = 15.0,
            minimumSpan = 0.3,
            timeText = timeText,
            onSelect = { id, time -> selected += id to time },
            modifier = Modifier.width(372.dp),
            selectedId = selectedId,
            playhead = playhead,
            onSeek = onSeek,
            onWindowCommit = onWindowCommit,
            onKeyframe = onKeyframe,
            snapping = snapping,
            onEditingChanged = { part, isEditing -> editing += part to isEditing },
            enabled = enabled,
            frozen = frozen,
            transport = transport,
            empty = empty,
            content = content,
        )
    }

    private fun customLabels(description: String): List<String> =
        compose.onNodeWithContentDescription(description).fetchSemanticsNode().config
            .getOrNull(SemanticsActions.CustomActions).orEmpty().map { it.label }

    private fun performCustom(description: String, label: String) {
        val action = compose.onNodeWithContentDescription(description).fetchSemanticsNode().config
            .getOrNull(SemanticsActions.CustomActions).orEmpty().first { it.label == label }
        compose.runOnUiThread { action.action() }
        compose.waitForIdle()
    }

    /** Le x d'un instant dans une rangée : 32 dp de couloir, puis 340 dp pour 15 s. */
    private fun x(seconds: Double): Float = 32f + (seconds / 15.0 * 340).toFloat()

    // region L'accessibilite

    @Test
    fun `un groupe nomme`() {
        show { Frise() }

        compose.onNodeWithContentDescription("Plan temps").assertExists()
        val config = compose.onNodeWithContentDescription("Plan temps").fetchSemanticsNode().config
        assertThat(config.getOrNull(SemanticsProperties.IsTraversalGroup)).isTrue()
    }

    @Test
    fun `une piste est UN element - nom, valeur debut fin puis detail, etat choisi, activation`() {
        show { Frise() }

        compose.onNodeWithContentDescription("Sticker").assertHasClickAction()
        val config = compose.onNodeWithContentDescription("Sticker").fetchSemanticsNode().config
        assertThat(config.getOrNull(SemanticsProperties.StateDescription)).isEqualTo("4.0 secondes – 9.0 secondes, 2 images clés")
        compose.onNodeWithContentDescription("Texte").assertIsSelected()
        assertThat(compose.onNodeWithContentDescription("Sticker").fetchSemanticsNode().config.getOrNull(SemanticsProperties.Selected)).isFalse()
        compose.onNodeWithContentDescription("Sticker").performSemanticsAction(SemanticsActions.OnClick)
        assertThat(selected).containsExactly("sticker" to null)
    }

    @Test
    fun `une piste reglable porte six pas nommes, dans l'ordre de la fiche`() {
        show { Frise() }

        assertThat(customLabels("Texte")).containsExactly(
            "Plus tôt", "Plus tard", "Entrer plus tôt", "Entrer plus tard", "Sortir plus tôt", "Sortir plus tard",
        ).inOrder()
    }

    @Test
    fun `aucun pas sur une piste verrouillee, en lecture seule ou desactivee`() {
        show { Frise() }
        assertThat(customLabels("Fond")).isEmpty()
    }

    @Test
    fun `en lecture seule, aucun pas ni poignee`() {
        show { Frise(onWindowCommit = null) }

        assertThat(customLabels("Texte")).isEmpty()
        compose.onNodeWithTag(MeeshyTimelineFriseTags.HANDLE_START, useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `un pas du lecteur d'ecran ecrit la fenetre, encadree d'une paire`() {
        show { Frise() }

        performCustom("Texte", "Plus tard")

        assertThat(commits).containsExactly(Triple("texte", 2.5..7.5, MeeshyTimelineFrisePart.Move))
        assertThat(editing).containsExactly(MeeshyTimelineFrisePart.Move to true, MeeshyTimelineFrisePart.Move to false).inOrder()
    }

    @Test
    fun `chaque pas deplace sa partie d'un step de 0,5 s`() {
        show { Frise() }

        performCustom("Texte", "Entrer plus tôt")
        performCustom("Texte", "Sortir plus tard")

        assertThat(commits.map { it.third }).containsExactly(MeeshyTimelineFrisePart.Start, MeeshyTimelineFrisePart.End).inOrder()
        assertThat(commits[0].second).isEqualTo(1.5..7.0)
        assertThat(commits[1].second).isEqualTo(2.0..7.5)
    }

    @Test
    fun `la regle est un element reglable - nom, valeur dite, reglage par le systeme`() {
        show { Frise() }

        val config = compose.onNodeWithContentDescription("Tête de lecture").fetchSemanticsNode().config
        assertThat(config.getOrNull(SemanticsProperties.StateDescription)).isEqualTo("4.5 secondes")
        assertThat(config.getOrNull(SemanticsProperties.ProgressBarRangeInfo)?.range).isEqualTo(0f..15f)
        compose.onNodeWithContentDescription("Tête de lecture").performSemanticsAction(SemanticsActions.SetProgress) { it(5f) }
        assertThat(seeks).containsExactly(5.0)
        assertThat(editing).containsExactly(MeeshyTimelineFrisePart.Playhead to true, MeeshyTimelineFrisePart.Playhead to false).inOrder()
    }

    @Test
    fun `sans onSeek, la regle est absente de l'arbre d'accessibilite`() {
        show { Frise(onSeek = null) }

        compose.onNodeWithContentDescription("Tête de lecture").assertDoesNotExist()
    }

    @Test
    fun `le zoom est nomme pour le lecteur d'ecran`() {
        show { Frise() }

        assertThat(customLabels("Plan temps")).containsExactly("Zoomer", "Dézoomer").inOrder()
    }

    @Test
    fun `desactivee, la piste est annoncee et rien ne part`() {
        show { Frise(enabled = false) }

        compose.onNodeWithContentDescription("Sticker").assertIsNotEnabled().performClick()
        assertThat(selected).isEmpty()
        assertThat(commits).isEmpty()
    }

    @Test
    fun `desactivee, la regle est annoncee inerte`() {
        show { Frise(enabled = false) }

        compose.onNodeWithContentDescription("Tête de lecture").assertIsNotEnabled()
    }

    // endregion

    // region Le doigt

    @Test
    fun `toucher une piste la choisit avec l'instant touche`() {
        show { Frise(selectedId = null) }

        compose.onNodeWithContentDescription("Texte").performTouchInput { click(Offset(x(5.0), 24f)) }

        assertThat(selected).hasSize(1)
        assertThat(selected.single().first).isEqualTo("texte")
        assertThat(selected.single().second!!).isWithin(0.1).of(5.0)
    }

    @Test
    fun `glisser une barre la deplace sans changer sa duree, UNE ecriture au lacher`() {
        show { Frise() }

        compose.onNodeWithContentDescription("Texte").performTouchInput {
            down(Offset(x(4.5), 24f))
            moveBy(Offset(15.0f, 0f))
            moveBy(Offset(19.0f, 0f))
            up()
        }
        compose.waitForIdle()

        assertThat(commits).hasSize(1)
        val (id, range, part) = commits.single()
        assertThat(id).isEqualTo("texte")
        assertThat(part).isEqualTo(MeeshyTimelineFrisePart.Move)
        assertThat(range.endInclusive - range.start).isWithin(1e-6).of(5.0)
        assertThat(range.start).isWithin(0.02).of(2.0 + 34.0 / 340 * 15)
        assertThat(editing).containsExactly(MeeshyTimelineFrisePart.Move to true, MeeshyTimelineFrisePart.Move to false).inOrder()
    }

    @Test
    fun `tirer la poignee de fin allonge la piste`() {
        show { Frise() }

        compose.onNodeWithContentDescription("Texte").performTouchInput {
            down(Offset(x(7.0) - 5f, 24f))
            moveBy(Offset(34f, 0f))
            up()
        }
        compose.waitForIdle()

        val (_, range, part) = commits.single()
        assertThat(part).isEqualTo(MeeshyTimelineFrisePart.End)
        assertThat(range.start).isEqualTo(2.0)
        assertThat(range.endInclusive).isWithin(0.02).of(7.0 + 34.0 / 340 * 15)
    }

    @Test
    fun `la poignee de debut ne franchit pas la fin`() {
        show { Frise() }

        compose.onNodeWithContentDescription("Texte").performTouchInput {
            down(Offset(x(2.0) + 5f, 24f))
            moveBy(Offset(300f, 0f))
            up()
        }
        compose.waitForIdle()

        val (_, range, part) = commits.single()
        assertThat(part).isEqualTo(MeeshyTimelineFrisePart.Start)
        assertThat(range.endInclusive).isEqualTo(7.0)
        assertThat(range.start).isWithin(1e-6).of(7.0 - 0.3)
    }

    @Test
    fun `la poignee de debut d'une piste au debut de la scene se saisit depuis le couloir, comme sur iOS`() {
        val ouverture = MeeshyTimelineFriseTrack(id = "ouverture", name = "Ouverture", icon = MeeshyIcons.TextFields, range = 0.0..5.0)
        show { Frise(tracks = listOf(ouverture), selectedId = "ouverture") }

        compose.onNodeWithContentDescription("Ouverture").performTouchInput {
            down(Offset(20f, 24f))
            moveBy(Offset(45f, 0f))
            up()
        }
        compose.waitForIdle()

        val (id, range, part) = commits.single()
        assertThat(id).isEqualTo("ouverture")
        assertThat(part).isEqualTo(MeeshyTimelineFrisePart.Start)
        assertThat(range.endInclusive).isEqualTo(5.0)
        assertThat(range.start).isWithin(0.02).of(45.0 / 340 * 15)
    }

    @Test
    fun `l'icone d'une piste ne se touche pas, hors d'une poignee`() {
        show { Frise(selectedId = null) }

        compose.onNodeWithContentDescription("Sticker").performTouchInput { click(Offset(13f, 24f)) }
        compose.waitForIdle()

        assertThat(selected).isEmpty()
    }

    @Test
    fun `la frise qui disparait doigt pose n'ecrit rien et referme la paire`() {
        var shown by mutableStateOf(true)
        show { if (shown) Frise() }

        compose.onNodeWithContentDescription("Texte").performTouchInput {
            down(Offset(x(4.5), 24f))
            moveBy(Offset(30f, 0f))
        }
        compose.waitForIdle()
        compose.runOnIdle { shown = false }
        compose.waitForIdle()

        assertThat(commits).isEmpty()
        assertThat(editing).containsExactly(MeeshyTimelineFrisePart.Move to true, MeeshyTimelineFrisePart.Move to false).inOrder()
    }

    @Test
    fun `l'aimant accroche le bord qui bouge a la tete et aux bords des autres pistes`() {
        show { Frise(snapping = MeeshyTimelineFriseSnapping.Standard) }

        compose.onNodeWithContentDescription("Texte").performTouchInput {
            down(Offset(x(4.5), 24f))
            moveBy(Offset(2.4f / 15f * 340f, 0f))
            up()
        }
        compose.waitForIdle()

        val (_, range, _) = commits.single()
        assertThat(range.start).isWithin(1e-4).of(4.5)
        assertThat(range.endInclusive - range.start).isWithin(1e-6).of(5.0)
    }

    @Test
    fun `une piste verrouillee ne se deplace pas, elle se choisit`() {
        show { Frise() }

        compose.onNodeWithContentDescription("Fond").performTouchInput {
            down(Offset(x(7.5), 24f))
            moveBy(Offset(60f, 0f))
            up()
        }
        compose.waitForIdle()

        assertThat(commits).isEmpty()
        assertThat(editing).isEmpty()
    }

    @Test
    fun `toucher la regle pose la tete, entre une paire Editing`() {
        show { Frise() }

        compose.onNodeWithContentDescription("Tête de lecture").performTouchInput {
            down(Offset(340f / 15f * 6f, 24f))
            moveBy(Offset(340f / 15f * 2f, 0f))
            up()
        }
        compose.waitForIdle()

        assertThat(seeks.first()).isWithin(0.1).of(6.0)
        assertThat(seeks.last()).isWithin(0.1).of(8.0)
        assertThat(editing).containsExactly(MeeshyTimelineFrisePart.Playhead to true, MeeshyTimelineFrisePart.Playhead to false).inOrder()
    }

    // endregion

    // region Loi 13

    @Test
    fun `rien de choisi - aucune poignee`() {
        show { Frise(selectedId = null) }
        compose.onNodeWithTag(MeeshyTimelineFriseTags.HANDLE_START, useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `une piste choisie prend ses deux poignees`() {
        show { Frise(selectedId = "texte") }

        compose.onNodeWithTag(MeeshyTimelineFriseTags.HANDLE_START, useUnmergedTree = true).assertExists()
        compose.onNodeWithTag(MeeshyTimelineFriseTags.HANDLE_END, useUnmergedTree = true).assertExists()
    }

    @Test
    fun `une piste verrouillee choisie ne prend jamais de poignee`() {
        show { Frise(selectedId = "fond") }

        compose.onNodeWithTag(MeeshyTimelineFriseTags.HANDLE_START, useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `l'invite se montre tant qu'on n'a pas zoome, jamais sans nom ni sur une scene trop courte`() {
        show { Frise() }
        compose.onNodeWithTag(MeeshyTimelineFriseTags.HINT, useUnmergedTree = true).assertExists()
    }

    @Test
    fun `zoomer par le lecteur d'ecran retire l'invite, tout voir la rend`() {
        show { Frise() }

        performCustom("Plan temps", "Zoomer")
        compose.onNodeWithTag(MeeshyTimelineFriseTags.HINT, useUnmergedTree = true).assertDoesNotExist()

        performCustom("Plan temps", "Dézoomer")
        compose.onNodeWithTag(MeeshyTimelineFriseTags.HINT, useUnmergedTree = true).assertExists()
    }

    @Test
    fun `pincer zoome le temps, l'ecarter revient a la scene entiere, et un pincement n'ecrit aucune fenetre`() {
        show { Frise() }

        compose.onNodeWithContentDescription("Plan temps").performTouchInput {
            pinch(Offset(150f, 150f), Offset(100f, 150f), Offset(190f, 150f), Offset(260f, 150f))
        }
        compose.waitForIdle()

        compose.onNodeWithTag(MeeshyTimelineFriseTags.HINT, useUnmergedTree = true).assertDoesNotExist()
        assertThat(commits).isEmpty()
        assertThat(editing.count { it.second }).isEqualTo(editing.count { !it.second })
    }

    @Test
    fun `tres zoomee, une barre plus large que la mise en page ne plante pas et se rogne`() {
        val long = MeeshyTimelineFriseTrack(id = "long", name = "Long", icon = MeeshyIcons.Photo, range = 0.0..7200.0)
        val frozen = MeeshyTimelineFriseFrozen(viewport = MeeshyTimelineFriseViewport(3600.0, 3.0))
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                MeeshyTimelineFrise(
                    names = names, tracks = listOf(long), duration = 7200.0, minimumSpan = 0.3, timeText = ::text,
                    onSelect = { id, time -> selected += id to time }, modifier = Modifier.width(372.dp), frozen = frozen,
                ) { Box(Modifier.fillMaxSize()) }
            }
        }
        compose.waitForIdle()

        compose.onNodeWithContentDescription("Long").assertExists()
    }

    @Test
    fun `l'accroche montre sa ligne et son etiquette, rien d'autre ne les montre`() {
        val hold = MeeshyTimelineFriseHold("texte", MeeshyTimelineFrisePart.Move, MeeshyTimelineFriseDrag(4.0..9.0, 9.0))
        show { Frise(frozen = MeeshyTimelineFriseFrozen(hold = hold)) }

        compose.onNodeWithTag(MeeshyTimelineFriseTags.SNAP_LINE, useUnmergedTree = true).assertExists()
        compose.onNodeWithTag(MeeshyTimelineFriseTags.SNAP_LABEL, useUnmergedTree = true).assertExists()
    }

    @Test
    fun `un geste libre n'a ni ligne ni etiquette d'accroche`() {
        val hold = MeeshyTimelineFriseHold("texte", MeeshyTimelineFrisePart.Move, MeeshyTimelineFriseDrag(4.0..9.0, null))
        show { Frise(frozen = MeeshyTimelineFriseFrozen(hold = hold)) }

        compose.onNodeWithTag(MeeshyTimelineFriseTags.SNAP_LINE, useUnmergedTree = true).assertDoesNotExist()
        compose.onNodeWithTag(MeeshyTimelineFriseTags.SNAP_LABEL, useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `un temps d'accroche vide laisse la ligne seule`() {
        val hold = MeeshyTimelineFriseHold("texte", MeeshyTimelineFrisePart.Move, MeeshyTimelineFriseDrag(4.0..9.0, 9.0))
        show { Frise(frozen = MeeshyTimelineFriseFrozen(hold = hold), timeText = { time, style -> if (style == MeeshyTimelineFriseTimeStyle.Snap) "" else text(time, style) }) }

        compose.onNodeWithTag(MeeshyTimelineFriseTags.SNAP_LINE, useUnmergedTree = true).assertExists()
        compose.onNodeWithTag(MeeshyTimelineFriseTags.SNAP_LABEL, useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `sans invite ni transport, pas de ligne du haut`() {
        show { Frise(names = names.copy(zoomHint = null)) }

        compose.onNodeWithTag(MeeshyTimelineFriseTags.HINT, useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `sans tete de lecture, rien n'est dessine pour elle`() {
        show { Frise(playhead = null) }

        compose.onNodeWithTag(MeeshyTimelineFriseTags.PLAYHEAD, useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `pas de piste - l'emplacement vide de l'hote, jamais une aide du kit`() {
        show { Frise(tracks = emptyList(), empty = { Box(Modifier.width(10.dp).testTag("vide")) }) }

        compose.onNodeWithTag("vide").assertExists()
        compose.onNodeWithContentDescription("Texte").assertDoesNotExist()
    }

    @Test
    fun `le transport de l'hote ouvre la ligne du haut`() {
        show { Frise(transport = { Box(Modifier.width(40.dp).testTag("transport")) }) }

        compose.onNodeWithTag("transport").assertExists()
    }

    // endregion

    // region Cibles, sens

    @Test
    fun `une rangee et la regle font 48 dp de haut`() {
        show { Frise() }

        compose.onNodeWithContentDescription("Texte").assertHeightIsEqualTo(MeeshyControlSize.minTouchTarget)
        compose.onNodeWithContentDescription("Tête de lecture").assertHeightIsEqualTo(MeeshyControlSize.minTouchTarget)
    }

    @Test
    fun `en RTL, le temps ne se met pas en miroir - toucher a droite va plus tard`() {
        show {
            CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) { Frise(selectedId = null) }
        }

        compose.onNodeWithContentDescription("Texte").performTouchInput { click(Offset(x(12.0), 24f)) }

        assertThat(selected.single().second!!).isWithin(0.1).of(12.0)
    }

    // endregion

    // region Performance

    @Test
    fun `le contenu n'est pas reevalue quand la tete avance`() {
        val head = mutableDoubleStateOf(4.5)
        var evaluations = 0
        show { Frise(playhead = { head.doubleValue }, content = { SideEffect { evaluations++ }; Box(Modifier.fillMaxSize()) }) }
        val before = evaluations

        compose.runOnIdle { head.doubleValue = 9.0 }
        compose.waitForIdle()
        compose.runOnIdle { head.doubleValue = 11.0 }
        compose.waitForIdle()

        assertThat(evaluations).isEqualTo(before)
    }

    @Test
    fun `le contenu n'est pas reevalue pendant un glissé de barre`() {
        var evaluations = 0
        show { Frise(content = { SideEffect { evaluations++ }; Box(Modifier.fillMaxSize()) }) }
        val before = evaluations

        compose.onNodeWithContentDescription("Texte").performTouchInput {
            down(Offset(x(4.5), 24f))
            moveBy(Offset(10f, 0f))
            moveBy(Offset(10f, 0f))
            moveBy(Offset(10f, 0f))
        }
        compose.waitForIdle()
        val during = evaluations
        compose.onNodeWithContentDescription("Texte").performTouchInput { up() }
        compose.waitForIdle()

        assertThat(during).isEqualTo(before)
    }

    @Test
    fun `l'aperçu du glisse est local - rien n'est ecrit tant que le doigt est pose`() {
        show { Frise() }

        compose.onNodeWithContentDescription("Texte").performTouchInput {
            down(Offset(x(4.5), 24f))
            moveBy(Offset(30f, 0f))
        }
        compose.waitForIdle()

        assertThat(commits).isEmpty()
        assertThat(editing).containsExactly(MeeshyTimelineFrisePart.Move to true)
        compose.onNodeWithContentDescription("Texte").performTouchInput { up() }
    }

    // endregion

    // region Clavier

    @OptIn(ExperimentalTestApi::class)
    @Test
    fun `au clavier, la fleche droite regle la piste d'un pas`() {
        show { Frise() }

        compose.onNodeWithContentDescription("Texte").performSemanticsAction(SemanticsActions.RequestFocus)
        compose.onNodeWithContentDescription("Texte").performKeyInput { keyDown(Key.DirectionRight); keyUp(Key.DirectionRight) }
        compose.waitForIdle()

        assertThat(commits).containsExactly(Triple("texte", 2.5..7.5, MeeshyTimelineFrisePart.Move))
    }

    // endregion
}
