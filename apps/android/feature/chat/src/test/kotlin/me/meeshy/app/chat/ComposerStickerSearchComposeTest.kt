package me.meeshy.app.chat

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import me.meeshy.feature.chat.R
import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.composer.SlowModeState
import me.meeshy.ui.R as UiR
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.composer.ComposerStickerPage
import me.meeshy.ui.component.composer.LocalComposerPanelPageSearch
import me.meeshy.ui.component.composer.LocalComposerStickerPage
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** Le champ du panneau écrit dans la page Stickers (#26246). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-mdpi")
class ComposerStickerSearchComposeTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val everything = ComposerAffordances(
        canSendText = true, canSendImages = true, canSendFiles = true, canSendVideos = true,
        canSendAudios = true, canSendLocations = true, canSendLinks = true,
    )

    private fun string(id: Int): String = RuntimeEnvironment.getApplication().getString(id)
    private fun field() = compose.onNodeWithContentDescription(string(UiR.string.sticker_sheet_search_prompt))

    @Test
    fun `agrandi, le texte du champ arrive à la page`() {
        val page: ComposerStickerPage = { _, _ ->
            val search = LocalComposerPanelPageSearch.current
            if (search != null) Text("PAGE:${search.text()}")
        }
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                CompositionLocalProvider(LocalReduceMotion provides true, LocalComposerStickerPage provides page) {
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
                        ChatComposer(
                            draft = "", draftRevision = 0, canSend = false, isEditing = false,
                            affordances = everything, slowMode = SlowModeState.UNTHROTTLED, replyBanner = null,
                            clipboardContent = null, languageCode = "fr", accentColor = Color.Blue,
                            onDraftChange = {}, onPickLanguage = {}, onSend = {}, onCancelEdit = {},
                            onCancelReply = {}, onRemoveClipboard = {}, onPickFile = { _, _, _ -> },
                            onSendSticker = {},
                            panelLink = ComposerPanelHostLink(),
                        )
                    }
                }
            }
        }
        compose.onNodeWithContentDescription(string(R.string.chat_attach_open), substring = true).performClick()
        compose.waitForIdle()
        compose.onNode(
            hasContentDescription(string(UiR.string.composer_drawer_tab_stickers)) and
                SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Tab),
        ).performScrollTo().performClick()
        compose.waitForIdle()
        field().assertDoesNotExist()

        compose.onNodeWithContentDescription(string(R.string.composer_panel_handle_label)).performTouchInput {
            down(center)
            repeat(10) { moveBy(Offset(0f, -(150.dp.toPx() / 10)), delayMillis = 16) }
            up()
        }
        compose.waitForIdle()
        field().assertIsDisplayed().performTextInput("chat")
        compose.waitForIdle()
        compose.onNodeWithText("PAGE:chat").assertIsDisplayed()
    }
}
