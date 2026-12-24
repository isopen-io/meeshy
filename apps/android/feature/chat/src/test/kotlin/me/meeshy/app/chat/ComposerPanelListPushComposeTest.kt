package me.meeshy.app.chat

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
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
 * Une page du panneau posé, tirée vers le haut (#26178, iOS `MeeshyPanelScrollPull`) : le panneau prend le doigt, la liste ne
 * défile pas, et un dixième de fenêtre lance le plein écran. En plein écran, une croix ferme tout ; le bas ramène à la forme
 * d'avant.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-mdpi")
class ComposerPanelListPushComposeTest {

    @get:Rule
    val compose = createComposeRule()

    private val everything = ComposerAffordances(
        canSendText = true, canSendImages = true, canSendFiles = true, canSendVideos = true,
        canSendAudios = true, canSendLocations = true, canSendLinks = true,
    )

    private val isTab = SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Tab)
    private val scroll = ScrollState(0)

    private fun string(id: Int, vararg args: Any): String = RuntimeEnvironment.getApplication().getString(id, *args)

    private fun open(link: ComposerPanelHostLink?) {
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                CompositionLocalProvider(LocalReduceMotion provides true) {
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
                        ChatComposer(
                            draft = "", draftRevision = 0, canSend = false, isEditing = false,
                            affordances = everything, slowMode = SlowModeState.UNTHROTTLED, replyBanner = null,
                            clipboardContent = null, languageCode = "fr", accentColor = Color.Blue,
                            onDraftChange = {}, onPickLanguage = {}, onSend = {}, onCancelEdit = {},
                            onCancelReply = {}, onRemoveClipboard = {}, onPickFile = { _, _, _ -> },
                            pollPage = { _, _ ->
                                Column(Modifier.fillMaxSize().testTag(LIST).verticalScroll(scroll)) { Spacer(Modifier.height(3000.dp)) }
                            },
                            panelLink = link,
                        )
                    }
                }
            }
        }
        compose.onNodeWithContentDescription(string(R.string.chat_attach_open), substring = true).performClick()
        compose.waitForIdle()
        tab(UiR.string.poll_tile)
    }

    private fun tab(id: Int) {
        compose.onNode(hasContentDescription(string(id)) and isTab).performClick()
        compose.waitForIdle()
    }

    private fun handle() = compose.onNodeWithContentDescription(string(R.string.composer_panel_handle_label))
    private fun top(): Float = handle().getUnclippedBoundsInRoot().top.value
    private fun list() = compose.onNodeWithTag(LIST)
    private fun cross() = compose.onNode(hasContentDescription(string(R.string.composer_panel_handle_close)) and hasClickAction())

    private fun drag(by: Dp, release: Boolean = true, stepMillis: Long = 16) {
        list().performTouchInput {
            down(center)
            repeat(20) { moveBy(Offset(0f, by.toPx() / 20), delayMillis = stepMillis) }
            if (release) up()
        }
        compose.waitForIdle()
    }

    @Test
    fun `un dixième de fenêtre vers le haut lance le plein écran, et la liste ne défile pas`() {
        val link = ComposerPanelHostLink()
        open(link)
        drag((-100).dp, release = false)

        assertThat(link.whole).isTrue()
        assertThat(scroll.value).isEqualTo(0)
        list().performTouchInput {
            moveBy(Offset(0f, -100.dp.toPx()), delayMillis = 16)
            up()
        }
        compose.waitForIdle()
        assertThat(link.whole).isTrue()
        assertThat(scroll.value).isEqualTo(0)
    }

    @Test
    fun `lâchée avant un dixième, la page rend au panneau sa hauteur de départ, même lancée vite`() {
        val link = ComposerPanelHostLink()
        open(link)
        val rest = top()

        drag((-70).dp)
        assertThat(top()).isWithin(0.5f).of(rest)
        drag((-70).dp, stepMillis = 1)
        assertThat(top()).isWithin(0.5f).of(rest)
        assertThat(link.whole).isFalse()
        assertThat(scroll.value).isEqualTo(0)
    }

    @Test
    fun `sous le doigt, le panneau monte avec la page`() {
        open(ComposerPanelHostLink())
        val rest = top()
        drag((-70).dp, release = false)

        assertThat(rest - top()).isGreaterThan(30f)
        assertThat(scroll.value).isEqualTo(0)
        list().performTouchInput { up() }
    }

    @Test
    fun `en plein écran, la liste défile, et le panneau ne bouge pas`() {
        val link = ComposerPanelHostLink()
        open(link)
        drag((-100).dp)
        drag((-200).dp)

        assertThat(link.whole).isTrue()
        assertThat(scroll.value).isGreaterThan(100)
    }

    @Test
    fun `sans doigt, la liste défilée par TalkBack défile, et le panneau reste posé`() {
        val link = ComposerPanelHostLink()
        open(link)
        val rest = top()
        list().performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 200f) }
        compose.waitForIdle()

        assertThat(scroll.value).isGreaterThan(50)
        assertThat(top()).isWithin(0.5f).of(rest)
        assertThat(link.whole).isFalse()
    }

    @Test
    fun `chez un hôte qui garde sa barre, la liste défile comme avant`() {
        open(link = null)
        drag((-100).dp)

        assertThat(scroll.value).isGreaterThan(50)
    }

    @Test
    fun `la croix n'est là qu'en plein écran, sur chaque onglet, et ferme le panneau`() {
        val link = ComposerPanelHostLink()
        open(link)
        cross().assertDoesNotExist()
        drag((-100).dp)

        val bounds = cross().getUnclippedBoundsInRoot()
        assertThat((bounds.bottom - bounds.top).value).isAtLeast(48f)
        assertThat((bounds.right - bounds.left).value).isAtLeast(48f)
        cross().performClick()
        compose.waitForIdle()
        handle().assertDoesNotExist()

        compose.onNodeWithContentDescription(string(R.string.chat_attach_open), substring = true).performClick()
        compose.waitForIdle()
        cross().assertDoesNotExist()
        tab(UiR.string.composer_attach_contact)
        handle().performTouchInput {
            down(center)
            repeat(20) { moveBy(Offset(0f, -40.dp.toPx()), delayMillis = 16) }
            up()
        }
        compose.waitForIdle()
        cross().assertExists()
    }

    private companion object {
        const val LIST = "list"
    }
}
