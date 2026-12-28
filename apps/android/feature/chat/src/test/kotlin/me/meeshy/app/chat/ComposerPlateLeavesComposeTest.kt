package me.meeshy.app.chat

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.chat.R
import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.composer.SlowModeState
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** Le panneau d'ajout et son fond s'en vont à la même image quand le clavier les remplace (#26168). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp")
class ComposerPlateLeavesComposeTest {

    @get:Rule
    val compose = createComposeRule()

    private val everything = ComposerAffordances(
        canSendText = true, canSendImages = true, canSendFiles = true, canSendVideos = true,
        canSendAudios = true, canSendLocations = true, canSendLinks = true,
    )

    private fun string(id: Int): String = RuntimeEnvironment.getApplication().getString(id)

    @Composable
    private fun Composer() {
        MeeshyTheme(darkTheme = false) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
                ChatComposer(
                    draft = "zzz", draftRevision = 0, canSend = true, isEditing = false,
                    affordances = everything, slowMode = SlowModeState.UNTHROTTLED, replyBanner = null,
                    clipboardContent = null, languageCode = "fr", accentColor = Color.Blue,
                    onDraftChange = {}, onPickLanguage = {}, onSend = {}, onCancelEdit = {},
                    onCancelReply = {}, onRemoveClipboard = {}, onPickFile = { _, _, _ -> },
                    pollPage = { _, onSent -> PollComposeProbe(onSent) }, panelLink = ComposerPanelHostLink(),
                )
            }
        }
    }

    private fun shows(matcher: SemanticsMatcher) = compose.onAllNodes(matcher, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun `le champ touche, le panneau et son fond disparaissent a la meme image`() {
        compose.setContent { Composer() }
        compose.onNodeWithContentDescription(string(R.string.chat_attach_open), substring = true).performClick()
        compose.waitForIdle()
        val panel = SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Tab)
        val plate = SemanticsMatcher.expectValue(SemanticsProperties.TestTag, COMPOSER_PLATE_TAG)
        assertThat(shows(panel)).isTrue()
        assertThat(shows(plate)).isTrue()

        compose.mainClock.autoAdvance = false
        compose.onNodeWithTag(COMPOSER_FIELD_TAG).performClick()
        repeat(30) {
            compose.mainClock.advanceTimeByFrame()
            assertThat(shows(plate)).isEqualTo(shows(panel))
        }
        assertThat(shows(panel)).isFalse()
    }
}
