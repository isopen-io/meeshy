package me.meeshy.app.chat

import androidx.activity.OnBackPressedDispatcher
import androidx.activity.OnBackPressedDispatcherOwner
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.chat.R
import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.composer.SlowModeState
import me.meeshy.sdk.model.composer.ComposerPanelDetent
import me.meeshy.ui.R as UiR
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.composer.ComposerAttachmentOffer
import me.meeshy.ui.component.composer.ComposerAttachmentTray
import me.meeshy.ui.component.composer.ComposerDrawerTab
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * La poignée du panneau d'ajout agrandit l'onglet OUVERT (#26142) : jusqu'à toute la fenêtre, sans changer d'onglet, sans
 * refaire sa page et sans ouvrir les photos du téléphone ; vers le bas, elle rend la hauteur précédente, puis ferme.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp")
class ComposerPanelWholeTabComposeTest {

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
            onPollRequest = {}, panelLink = link,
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

    private fun drag(by: Dp) {
        handle().performTouchInput {
            down(center)
            repeat(20) { moveBy(Offset(0f, by.toPx() / 20), delayMillis = 16) }
            advanceEventTime(300)
            up()
        }
        compose.waitForIdle()
    }

    private fun handleTop(): Dp = handle().getUnclippedBoundsInRoot().top

    private fun handleActions(): List<String> =
        handle().fetchSemanticsNode().config.getOrNull(SemanticsActions.CustomActions).orEmpty().map { it.label }

    private fun act(label: String) {
        val action = handle().fetchSemanticsNode().config[SemanticsActions.CustomActions].single { it.label == label }
        compose.runOnUiThread { action.action() }
        compose.waitForIdle()
    }

    private fun shownTabs(): Int = compose.onAllNodes(isTab).fetchSemanticsNodes().size

    @Test
    fun `tirée jusqu'en haut, la poignée donne toute la fenêtre à l'onglet ouvert`() {
        val link = ComposerPanelHostLink()
        compose.setContent { Screen { Composer(link) } }
        openPollTab()
        drag((-800).dp)

        assertThat(link.whole).isTrue()
        assertThat(link.moving).isFalse()
        assertThat(handleTop().value).isWithin(8f).of(0f)
        compose.onNodeWithText(string(UiR.string.composer_drawer_door_poll)).assertIsDisplayed()
        assertThat(shownTabs()).isEqualTo(0)
        compose.onNodeWithText("Bonjour").assertIsNotDisplayed()
    }

    @Test
    fun `redescendre rend la barre et le même onglet, puis le bas de la course referme`() {
        val link = ComposerPanelHostLink()
        compose.setContent { Screen { Composer(link) } }
        openPollTab()
        val rest = handleTop()
        drag((-800).dp)
        drag(800.dp)

        assertThat(link.whole).isFalse()
        assertThat(handleTop().value).isWithin(1f).of(rest.value)
        compose.onNodeWithText("Bonjour").assertIsDisplayed()
        compose.onNodeWithText(string(UiR.string.composer_drawer_door_poll)).assertIsDisplayed()

        drag(90.dp)
        handle().assertDoesNotExist()
    }

    @Test
    fun `le panneau suit le doigt pendant le geste`() {
        compose.setContent { Screen { Composer(ComposerPanelHostLink()) } }
        openPollTab()
        val rest = handleTop()
        handle().performTouchInput {
            down(center)
            repeat(10) { moveBy(Offset(0f, -10.dp.toPx()), delayMillis = 16) }
        }
        compose.waitForIdle()
        val carried = rest - handleTop()
        handle().performTouchInput { moveBy(Offset(0f, -30.dp.toPx()), delayMillis = 16) }
        compose.waitForIdle()

        assertThat(carried.value).isGreaterThan(70f)
        assertThat((rest - handleTop() - carried).value).isWithin(1f).of(30f)
        handle().performTouchInput { up() }
    }

    @Test
    fun `un lancé court monte d'un cran, un seul`() {
        compose.setContent { Screen { Composer(ComposerPanelHostLink()) } }
        openPollTab()
        handle().performTouchInput {
            down(center)
            repeat(6) { moveBy(Offset(0f, -10.dp.toPx()), delayMillis = 8) }
            up()
        }
        compose.waitForIdle()

        assertThat(handle().fetchSemanticsNode().config[SemanticsProperties.StateDescription])
            .isEqualTo("${string(UiR.string.poll_tile)}, ${string(R.string.composer_panel_size_medium)}")
    }

    @Test
    fun `le retour système réduit l'onglet entier avant de quitter l'écran`() {
        val link = ComposerPanelHostLink()
        val dispatcher = OnBackPressedDispatcher()
        val owner = object : OnBackPressedDispatcherOwner {
            override val lifecycle get() = lifecycleOwner.lifecycle
            override val onBackPressedDispatcher = dispatcher
            lateinit var lifecycleOwner: LifecycleOwner
        }
        compose.setContent {
            owner.lifecycleOwner = LocalLifecycleOwner.current
            CompositionLocalProvider(LocalOnBackPressedDispatcherOwner provides owner) { Screen { Composer(link) } }
        }
        openPollTab()
        drag((-800).dp)
        assertThat(link.whole).isTrue()
        compose.runOnUiThread { dispatcher.onBackPressed() }
        compose.waitForIdle()

        assertThat(link.whole).isFalse()
        handle().assertIsDisplayed()
    }

    @Test
    fun `TalkBack agrandit et réduit l'onglet qu'il nomme, et la poignée ne parle plus de photothèque`() {
        val link = ComposerPanelHostLink()
        compose.setContent { Screen(still = true) { Composer(link) } }
        openPollTab()
        val poll = string(UiR.string.poll_tile)
        val grow = string(R.string.composer_panel_handle_grow, poll)
        val shrink = string(R.string.composer_panel_handle_shrink, poll)
        val close = string(R.string.composer_panel_handle_close)

        assertThat(handleActions()).containsExactly(grow, close)
        act(grow)
        assertThat(handleActions()).containsExactly(grow, shrink, close)
        act(grow)
        act(grow)
        assertThat(handleActions()).containsExactly(shrink, close)
        assertThat(link.whole).isTrue()
        assertThat(handle().fetchSemanticsNode().config[SemanticsProperties.StateDescription])
            .isEqualTo("$poll, ${string(R.string.composer_panel_size_whole)}")
        act(shrink)
        assertThat(link.whole).isFalse()
        act(close)
        handle().assertDoesNotExist()
    }

    @Test
    fun `un hôte qui ne cède pas la fenêtre garde sa barre à toute hauteur`() {
        compose.setContent { Screen { Composer(link = null) } }
        openPollTab()
        drag((-800).dp)

        compose.onNodeWithText("Bonjour").assertIsDisplayed()
        assertThat(shownTabs()).isGreaterThan(0)
    }

    @Test
    fun `l'onglet Kernel servi grandit et se réduit sans perdre sa saisie ni se remonter`() {
        var mounts = 0
        lateinit var size: ComposerPanelSizeState
        compose.setContent {
            Screen(still = true) {
                size = rememberComposerPanelSize()
                ComposerPanelStack(size = size, resting = 324.dp, offersWhole = true, panel = {
                    ComposerAttachmentTray(
                        tabs = listOf(ComposerDrawerTab.Kernel, ComposerDrawerTab.Contact),
                        offer = ComposerAttachmentOffer(contact = true, kernel = true),
                        onDoor = {},
                        kernel = {
                            DisposableEffect(Unit) { mounts += 1; onDispose { } }
                            var typed by remember { mutableStateOf("") }
                            Column { BasicTextField(typed, { typed = it }, Modifier.testTag("kernel-field")) }
                        },
                        isWhole = size.detent == ComposerPanelDetent.WHOLE,
                        handle = { title -> ComposerPanelHandle(size, title, onClose = {}) },
                    )
                }) { Text("barre") }
            }
        }
        compose.onNodeWithTag("kernel-field").performTextInput("1234")
        repeat(3) { act(string(R.string.composer_panel_handle_grow, string(UiR.string.composer_drawer_tab_kernel))) }

        assertThat(size.detent).isEqualTo(ComposerPanelDetent.WHOLE)
        compose.onNodeWithText("barre").assertIsNotDisplayed()
        compose.onNodeWithTag("kernel-field").assertTextContains("1234")

        repeat(3) { act(string(R.string.composer_panel_handle_shrink, string(UiR.string.composer_drawer_tab_kernel))) }
        compose.onNodeWithText("barre").assertIsDisplayed()
        compose.onNodeWithTag("kernel-field").assertTextContains("1234")
        assertThat(mounts).isEqualTo(1)
    }
}
