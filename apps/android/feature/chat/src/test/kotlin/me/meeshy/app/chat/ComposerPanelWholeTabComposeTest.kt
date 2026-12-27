package me.meeshy.app.chat

import androidx.activity.OnBackPressedDispatcher
import androidx.activity.OnBackPressedDispatcherOwner
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContract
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
import androidx.core.app.ActivityOptionsCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.chat.R
import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.composer.SlowModeState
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
 * refaire sa page ; vers le bas, elle rend la barre, puis ferme. Sur la Galerie seule, l'arrivée tout en haut passe
 * le relais à la photothèque du système.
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
            pollPage = { _, onSent -> PollComposeProbe(onSent) }, panelLink = link,
        )
    }

    /** L'écran, son sélecteur photo et son cycle de vie sous la main du témoin. */
    private inner class PhotoHost : ActivityResultRegistryOwner, LifecycleOwner {
        val launched = mutableListOf<Any?>()
        val link = ComposerPanelHostLink()
        override val lifecycle = LifecycleRegistry.createUnsafe(this).apply { currentState = Lifecycle.State.RESUMED }
        override val activityResultRegistry = object : ActivityResultRegistry() {
            override fun <I, O> onLaunch(requestCode: Int, contract: ActivityResultContract<I, O>, input: I, options: ActivityOptionsCompat?) {
                launched += input
            }
        }

        fun show(content: @Composable () -> Unit = { Composer(link) }) {
            compose.setContent {
                CompositionLocalProvider(LocalActivityResultRegistryOwner provides this, LocalLifecycleOwner provides this) {
                    Screen { content() }
                }
            }
            compose.onNodeWithContentDescription(string(R.string.chat_attach_open), substring = true).performClick()
            compose.waitForIdle()
        }

        fun goes(state: Lifecycle.State) {
            compose.runOnUiThread { lifecycle.currentState = state }
            compose.waitForIdle()
        }
    }

    private fun spokenSize(): String = handle().fetchSemanticsNode().config[SemanticsProperties.StateDescription]

    private fun gallerySize(id: Int): String = "${string(UiR.string.composer_drawer_tab_gallery)}, ${string(id)}"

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
        compose.onNodeWithText(string(R.string.poll_compose_question)).assertIsDisplayed()
        compose.onNode(hasContentDescription(string(UiR.string.poll_tile)) and isTab).assertIsNotDisplayed()
        compose.onNodeWithText("Bonjour").assertIsNotDisplayed()
    }

    @Test
    fun `redescendre rend la barre et le même onglet, puis le bas de la course referme`() {
        val link = ComposerPanelHostLink()
        compose.setContent { Screen { Composer(link) } }
        openPollTab()
        drag((-800).dp)
        drag(400.dp)

        assertThat(link.whole).isFalse()
        compose.onNodeWithText("Bonjour").assertIsDisplayed()
        compose.onNodeWithText(string(R.string.poll_compose_question)).assertIsDisplayed()

        drag(500.dp)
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

    private fun showWithBack(link: ComposerPanelHostLink): OnBackPressedDispatcher {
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
        return dispatcher
    }

    private fun back(dispatcher: OnBackPressedDispatcher) {
        compose.runOnUiThread { dispatcher.onBackPressed() }
        compose.waitForIdle()
    }

    @Test
    fun `depuis toute la fenêtre, le retour système rend la hauteur d'avant, puis ferme`() {
        val link = ComposerPanelHostLink()
        val dispatcher = showWithBack(link)
        drag((-150).dp)
        val before = handleTop()
        drag((-800).dp)
        assertThat(link.whole).isTrue()
        back(dispatcher)

        assertThat(link.whole).isFalse()
        assertThat(handleTop().value).isWithin(0.5f).of(before.value)
        back(dispatcher)
        handle().assertDoesNotExist()
    }

    @Test
    fun `à 61 pour cent, le retour système ferme le panneau d'un seul appui`() {
        val dispatcher = showWithBack(ComposerPanelHostLink())
        val screen = compose.onNodeWithTag("screen").getUnclippedBoundsInRoot().bottom
        drag(-(screen * 0.61f - (screen - handleTop())) - 18.dp)
        assertThat((screen - handleTop()) / screen).isWithin(0.03f).of(0.61f)
        back(dispatcher)

        handle().assertDoesNotExist()
    }

    @Test
    fun `sur la Galerie, monter tout en haut ouvre une fois la photothèque, et le panneau revient caché d'où le geste est parti`() {
        val host = PhotoHost()
        host.show()
        drag((-150).dp)
        val start = handleTop()
        assertThat(host.launched).isEmpty()
        drag((-800).dp)

        assertThat(host.launched).hasSize(1)
        assertThat(host.launched.single()).isInstanceOf(PickVisualMediaRequest::class.java)
        assertThat(spokenSize()).isEqualTo(gallerySize(R.string.composer_panel_size_whole))

        host.goes(Lifecycle.State.CREATED)
        assertThat(handleTop().value).isWithin(0.5f).of(start.value)
        host.goes(Lifecycle.State.RESUMED)
        assertThat(handleTop().value).isWithin(0.5f).of(start.value)
        assertThat(host.launched).hasSize(1)

        drag((-100).dp)
        drag(50.dp)
        assertThat(host.launched).hasSize(1)
    }

    @Test
    fun `la photothèque s'ouvre dans les 300 ms du geste qui lance la montée, et l'animation va au bout`() {
        val host = PhotoHost()
        host.show()
        val screen = compose.onNodeWithTag("screen").getUnclippedBoundsInRoot().bottom
        handle().performTouchInput {
            down(center)
            moveBy(Offset(0f, -40.dp.toPx()), delayMillis = 16)
        }
        compose.waitForIdle()
        assertThat(host.launched).isEmpty()

        compose.mainClock.autoAdvance = false
        val climb = screen * 0.8f - (screen - handleTop())
        handle().performTouchInput {
            moveBy(Offset(0f, -climb.toPx()), delayMillis = 16)
            up()
        }
        var waited = 0
        while (host.launched.isEmpty() && waited < 3_000) {
            compose.mainClock.advanceTimeByFrame()
            waited += 16
        }
        compose.mainClock.autoAdvance = true
        compose.waitForIdle()

        assertThat(waited).isAtMost(300)
        assertThat(handleTop().value).isWithin(8f).of(0f)
        assertThat(host.launched).hasSize(1)
    }

    @Test
    fun `une photothèque qui n'a pas caché l'écran rend la hauteur de départ au retour`() {
        val host = PhotoHost()
        host.show()
        val start = handleTop()
        drag((-800).dp)
        host.goes(Lifecycle.State.STARTED)
        assertThat(spokenSize()).isEqualTo(gallerySize(R.string.composer_panel_size_whole))
        host.goes(Lifecycle.State.RESUMED)

        assertThat(handleTop().value).isWithin(0.5f).of(start.value)
    }

    @Test
    fun `un cran intermédiaire de la Galerie n'ouvre rien, et TalkBack annonce la photothèque au dernier`() {
        val host = PhotoHost()
        host.show()
        val grow = string(R.string.composer_panel_handle_grow, string(UiR.string.composer_drawer_tab_gallery))
        val library = string(R.string.composer_panel_handle_open_library)

        assertThat(handleActions()).contains(grow)
        act(grow)
        act(grow)
        assertThat(host.launched).isEmpty()
        assertThat(handleActions()).contains(library)
        assertThat(handleActions()).doesNotContain(grow)
        act(library)
        assertThat(host.launched).hasSize(1)
    }

    @Test
    fun `un autre onglet monte tout en haut sans ouvrir la photothèque, même au retour dans l'écran`() {
        val host = PhotoHost()
        host.show()
        compose.onNode(hasContentDescription(string(UiR.string.poll_tile)) and isTab).performClick()
        compose.waitForIdle()
        drag((-800).dp)
        host.goes(Lifecycle.State.CREATED)
        host.goes(Lifecycle.State.RESUMED)

        assertThat(host.launched).isEmpty()
        assertThat(host.link.whole).isTrue()
    }

    @Test
    fun `TalkBack agrandit et réduit l'onglet qu'il nomme, et la poignée n'y parle pas de photothèque`() {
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
                        kernel = { _, _ ->
                            DisposableEffect(Unit) { mounts += 1; onDispose { } }
                            var typed by remember { mutableStateOf("") }
                            Column { BasicTextField(typed, { typed = it }, Modifier.testTag("kernel-field")) }
                        },
                        cover = size::cover,
                        handle = { _, title, search, filters -> ComposerPanelHandle(size, title, onClose = {}, search = search, filters = filters) },
                    )
                }) { Text("barre") }
            }
        }
        compose.onNodeWithTag("kernel-field").performTextInput("1234")
        repeat(3) { act(string(R.string.composer_panel_handle_grow, string(UiR.string.composer_drawer_tab_kernel))) }

        assertThat(size.cover()).isEqualTo(1f)
        compose.onNodeWithText("barre").assertIsNotDisplayed()
        compose.onNodeWithTag("kernel-field").assertTextContains("1234")

        repeat(3) { act(string(R.string.composer_panel_handle_shrink, string(UiR.string.composer_drawer_tab_kernel))) }
        compose.onNodeWithText("barre").assertIsDisplayed()
        compose.onNodeWithTag("kernel-field").assertTextContains("1234")
        assertThat(mounts).isEqualTo(1)
    }
}
