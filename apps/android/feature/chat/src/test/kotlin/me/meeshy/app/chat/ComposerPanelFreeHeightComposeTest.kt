package me.meeshy.app.chat

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import me.meeshy.feature.chat.R
import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.composer.SlowModeState
import me.meeshy.ui.R as UiR
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * Le panneau d'ajout garde la hauteur où le doigt s'arrête (#26155) : ni cran, ni élan, ni rebond ; ce qui l'entoure cède
 * avec la hauteur, point pour point, et rien ne se refait une fois le doigt immobile.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp")
class ComposerPanelFreeHeightComposeTest {

    @get:Rule
    val compose = createComposeRule()

    private val everything = ComposerAffordances(
        canSendText = true, canSendImages = true, canSendFiles = true, canSendVideos = true,
        canSendAudios = true, canSendLocations = true, canSendLinks = true,
    )

    private fun string(id: Int, vararg args: Any): String = RuntimeEnvironment.getApplication().getString(id, *args)

    @Composable
    private fun Screen(still: Boolean = false, content: @Composable () -> Unit) {
        MeeshyTheme(darkTheme = false) {
            CompositionLocalProvider(LocalReduceMotion provides still) {
                Box(Modifier.fillMaxSize().testTag("screen"), contentAlignment = Alignment.BottomCenter) { content() }
            }
        }
    }

    @Composable
    private fun Composer(link: ComposerPanelHostLink?) {
        ChatComposer(
            draft = "Bonjour", draftRevision = 0, canSend = true, isEditing = false,
            affordances = everything, slowMode = SlowModeState.UNTHROTTLED, replyBanner = null,
            clipboardContent = null, languageCode = "fr", accentColor = Color.Blue,
            onDraftChange = {}, onPickLanguage = {}, onSend = {}, onCancelEdit = {},
            onCancelReply = {}, onRemoveClipboard = {}, onPickFile = { _, _, _ -> },
            pollPage = { _, onSent -> PollComposeProbe(onSent) }, panelLink = link,
        )
    }

    private val isTab = SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Tab)

    private fun handle() = compose.onNodeWithContentDescription(string(R.string.composer_panel_handle_label))

    private fun openPollTab() {
        compose.onNodeWithContentDescription(string(R.string.chat_attach_open), substring = true).performClick()
        compose.waitForIdle()
        compose.onNode(hasContentDescription(string(UiR.string.poll_tile)) and isTab).performClick()
        compose.waitForIdle()
    }

    private fun panelHeight(): Dp = screen().bottom - handleTop()

    private fun screen() = compose.onNodeWithTag("screen").getUnclippedBoundsInRoot()

    private fun handleTop(): Dp = handle().getUnclippedBoundsInRoot().top

    private fun press() = handle().performTouchInput { down(center) }

    private fun move(by: Dp, millis: Long = 16) {
        handle().performTouchInput { moveBy(Offset(0f, by.toPx()), delayMillis = millis) }
        compose.waitForIdle()
    }

    private fun lift() {
        handle().performTouchInput { up() }
        compose.waitForIdle()
    }

    /** Porte le haut du panneau à [ratio] de l'écran, sans lever le doigt. */
    private fun carryTo(ratio: Float) {
        press()
        move((-40).dp)
        move(-(screen().bottom * ratio - panelHeight()))
    }

    @Test
    fun `le panneau reste exactement où le doigt s'arrête, à toute hauteur`() {
        compose.setContent { Screen { Composer(ComposerPanelHostLink()) } }
        openPollTab()
        listOf(0.61f, 0.37f, 0.74f, 0.52f).forEach { ratio ->
            carryTo(ratio)
            val carried = handleTop()
            assertThat(panelHeight() / screen().bottom).isWithin(0.01f).of(ratio)
            lift()
            assertThat(handleTop().value).isWithin(0.5f).of(carried.value)
        }
    }

    @Test
    fun `un lancé s'arrête où le doigt s'est levé, sans élan`() {
        compose.setContent { Screen { Composer(ComposerPanelHostLink()) } }
        openPollTab()
        press()
        repeat(6) { move((-12).dp, millis = 4) }
        val carried = handleTop()
        lift()

        assertThat(handleTop().value).isWithin(0.5f).of(carried.value)
    }

    @Test
    fun `relâcher sous la moitié de la hauteur du clavier ferme, au-dessus la hauteur reste`() {
        compose.setContent { Screen { Composer(ComposerPanelHostLink()) } }
        openPollTab()
        val compact = panelHeight()
        carryTo((compact * 0.6f) / screen().bottom)
        lift()
        assertThat((panelHeight() / compact)).isWithin(0.08f).of(0.6f)

        carryTo((compact * 0.4f) / screen().bottom)
        lift()
        handle().assertDoesNotExist()
    }

    @Test
    fun `chaque pas du doigt porte le panneau d'autant, sans à-coup`() {
        compose.setContent { Screen { Composer(ComposerPanelHostLink()) } }
        openPollTab()
        press()
        move((-40).dp)
        listOf(-15f, 15f).forEach { step ->
            repeat(14) {
                val before = panelHeight().value
                move(step.dp)
                assertThat(panelHeight().value - before).isWithin(1f).of(-step)
            }
        }
        lift()
    }

    @Test
    fun `changer d'onglet garde la hauteur choisie`() {
        compose.setContent { Screen { Composer(ComposerPanelHostLink()) } }
        openPollTab()
        carryTo(0.61f)
        lift()
        val chosen = handleTop()
        compose.onNode(hasContentDescription(string(UiR.string.composer_drawer_tab_meeshy)) and isTab).performClick()
        compose.waitForIdle()

        assertThat(handleTop().value).isWithin(0.5f).of(chosen.value)
    }

    @Test
    fun `la rangée d'onglets s'efface peu à peu avec la hauteur, et revient de même`() {
        compose.setContent { Screen { Composer(ComposerPanelHostLink()) } }
        openPollTab()
        fun row() = compose.onNode(hasContentDescription(string(UiR.string.poll_tile)) and isTab)
        // Retirée tout à fait, la rangée n'est plus posée : elle ne tient aucune place.
        fun rowRoom(): Float = (screen().bottom - row().getUnclippedBoundsInRoot().top).value.takeUnless(Float::isNaN) ?: 0f
        val whole = rowRoom()
        fun frames(): List<Float> = buildList {
            compose.mainClock.autoAdvance = false
            repeat(90) {
                compose.mainClock.advanceTimeByFrame()
                add(rowRoom())
            }
            compose.mainClock.autoAdvance = true
        }
        press()
        move((-40).dp)
        compose.mainClock.autoAdvance = false
        handle().performTouchInput { moveBy(Offset(0f, -(screen().bottom * 0.8f - panelHeight()).toPx()), delayMillis = 16) }
        val up = frames()
        lift()
        press()
        move(20.dp)
        compose.mainClock.autoAdvance = false
        handle().performTouchInput { moveBy(Offset(0f, 100.dp.toPx()), delayMillis = 16) }
        val down = frames()
        lift()

        assertThat(up.last()).isLessThan(whole / 2)
        assertThat(down.first()).isLessThan(whole * 0.9f)
        listOf(up, down.reversed()).forEach { rooms ->
            assertThat(rooms.first()).isWithin(1f).of(whole)
            assertWithMessage("les images de l'animation : $rooms").that(rooms.count { it > 1f && it < whole - 1f }).isAtLeast(3)
        }
    }

    @Test
    fun `le geste ne refait ni la barre ni la page, et rien ne se refait une fois le doigt immobile`() {
        var bars = 0
        var barMeasures = 0
        var pages = 0
        var pageMeasures = 0
        val size = ComposerPanelSizeState()
        compose.setContent {
            Screen {
                ComposerPanelStack(size = size, resting = 324.dp, offersWhole = true, panel = {
                    Column {
                        ComposerPanelHandle(size, "Sondage", onClose = {})
                        SideEffect { pages += 1 }
                        Box(Modifier.weight(1f).layout { m, c -> pageMeasures += 1; m.measure(c).let { p -> layout(p.width, p.height) { p.place(0, 0) } } })
                    }
                }) {
                    SideEffect { bars += 1 }
                    Box(Modifier.fillMaxWidth().height(60.dp).layout { m, c -> barMeasures += 1; m.measure(c).let { p -> layout(p.width, p.height) { p.place(0, 0) } } })
                }
            }
        }
        compose.waitForIdle()
        press()
        move((-40).dp)
        val before = listOf(bars, barMeasures, pages)
        repeat(20) { move((-12).dp) }
        assertThat(listOf(bars, barMeasures, pages)).isEqualTo(before)

        val still = pageMeasures
        repeat(10) { move(0.dp) }
        compose.mainClock.advanceTimeBy(2_000)
        assertThat(pageMeasures).isEqualTo(still)
        lift()
        val settled = pageMeasures
        assertThat(settled - still).isAtMost(1)
        compose.mainClock.advanceTimeBy(2_000)
        assertThat(pageMeasures).isEqualTo(settled)
        assertThat(listOf(bars, barMeasures)).isEqualTo(before.take(2))
    }

    @Test
    fun `la hauteur choisie survit à une fenêtre plus courte, ramenée dans ses bornes`() {
        val size = ComposerPanelSizeState()
        var window by mutableStateOf(891.dp)
        compose.setContent {
            Screen {
                Box(Modifier.height(window), contentAlignment = Alignment.BottomCenter) {
                    ComposerPanelStack(size = size, resting = 324.dp, offersWhole = true, panel = {
                        ComposerPanelHandle(size, "Sondage", onClose = {})
                    }) { Box(Modifier.fillMaxWidth().height(60.dp)) }
                }
            }
        }
        carryTo(0.61f)
        lift()
        val chosen = handleTop()
        window = 400.dp
        compose.waitForIdle()
        assertThat(size.cover()).isEqualTo(1f)
        window = 891.dp
        compose.waitForIdle()
        assertThat(handleTop().value).isWithin(0.5f).of(chosen.value)
    }

    @Test
    fun `lancée, la montée va jusqu'au bout sous un doigt posé, qui n'agit plus avant le prochain toucher`() {
        val link = ComposerPanelHostLink()
        compose.setContent { Screen { Composer(link) } }
        openPollTab()
        carryTo(0.86f)
        assertThat(link.whole).isTrue()
        move(300.dp)
        assertThat(handleTop().value).isWithin(0.5f).of(0f)
        lift()
        assertThat(handleTop().value).isWithin(0.5f).of(0f)
    }

    @Test
    fun `depuis toute la fenêtre, un dixième vers le bas rend la hauteur d'avant, moins revient en haut`() {
        val link = ComposerPanelHostLink()
        compose.setContent { Screen { Composer(link) } }
        openPollTab()
        carryTo(0.6f)
        lift()
        val before = handleTop()
        carryTo(0.9f)
        lift()
        assertThat(link.whole).isTrue()

        press()
        move(20.dp)
        move(40.dp)
        lift()
        assertThat(handleTop().value).isWithin(0.5f).of(0f)

        press()
        move(20.dp)
        move(90.dp)
        assertThat(handleTop().value).isWithin(0.5f).of(before.value)
        lift()
        assertThat(handleTop().value).isWithin(0.5f).of(before.value)
        compose.onNodeWithText("Bonjour").assertIsDisplayed()
    }

    @Test
    fun `une page déjà tout en haut, tirée vers le bas, fait descendre le panneau du même pas`() {
        compose.setContent { Screen { Composer(ComposerPanelHostLink()) } }
        openPollTab()
        carryTo(0.6f)
        lift()
        val page = compose.onNodeWithContentDescription(string(R.string.poll_compose_options))
        val start = handleTop()
        page.performTouchInput { down(center); moveBy(Offset(0f, 30.dp.toPx()), delayMillis = 16) }
        repeat(8) {
            page.performTouchInput { moveBy(Offset(0f, 10.dp.toPx()), delayMillis = 16) }
            compose.waitForIdle()
        }
        val low = handleTop()
        assertThat((low - start).value).isAtLeast(60f)
        page.performTouchInput { moveBy(Offset(0f, 10.dp.toPx()), delayMillis = 16) }
        compose.waitForIdle()
        assertThat((handleTop() - low).value).isWithin(1f).of(10f)
        page.performTouchInput { up() }
        compose.waitForIdle()
        assertThat((handleTop() - low).value).isWithin(1f).of(10f)
    }

    @Test
    fun `la puce de la Galerie prend la place de son nom, se tire comme la poignée et reste un bouton`() {
        compose.setContent { Screen { Composer(ComposerPanelHostLink()) } }
        compose.onNodeWithContentDescription(string(R.string.chat_attach_open), substring = true).performClick()
        compose.waitForIdle()
        val chip = compose.onNode(
            hasContentDescription(string(UiR.string.composer_attach_camera_tile)) and
                hasAnyAncestor(hasContentDescription(string(UiR.string.composer_add_panel_label))),
        )
        chip.assertIsDisplayed().assertHasClickAction()
        val start = handleTop()
        chip.performTouchInput {
            down(center)
            repeat(10) { moveBy(Offset(0f, -10.dp.toPx()), delayMillis = 16) }
            advanceEventTime(300)
            up()
        }
        compose.waitForIdle()

        assertThat((start - handleTop()).value).isGreaterThan(70f)
        chip.assertIsDisplayed()
    }
}
