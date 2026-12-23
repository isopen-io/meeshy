package me.meeshy.app.chat.share

import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.assertCountEquals
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.share.ShareActionPresentation
import me.meeshy.sdk.model.share.ShareTool
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * **La vue d'envoi mène hors de Meeshy par UN bouton plein « Partager », en tête** (#21338, iOS #21306) : il n'est plus
 * une puce grise parmi les copies, et ces dernières restent dessous.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ShareOutButtonTest {

    @get:Rule
    val compose = createComposeRule()

    @Test
    fun `share leads out of Meeshy from a full button above the copies`() {
        val used = mutableListOf<ShareTool>()
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                ShareActionsZone(
                    presentation = ShareActionPresentation(
                        publications = emptyList(),
                        studio = false,
                        tools = listOf(ShareTool.SHARE_OUT, ShareTool.COPY_LINK),
                        withheld = null,
                    ),
                    snapshot = ShareActionsZoneSnapshot(),
                    accentColor = MeeshyPalette.Indigo500,
                    actions = ShareActionsZoneActions(onTogglePublication = {}, onStudio = {}, onTool = { used += it }),
                )
            }
        }

        compose.onNodeWithText("Share").assertExists()
        compose.onAllNodesWithTag(ShareToolChipTestTag).assertCountEquals(1)
        val button = compose.onNodeWithTag(ShareOutButtonTestTag).fetchSemanticsNode().boundsInRoot
        val copy = compose.onNodeWithTag(ShareToolChipTestTag).fetchSemanticsNode().boundsInRoot
        assertThat(button.bottom).isAtMost(copy.top)

        compose.onNodeWithTag(ShareOutButtonTestTag).performClick()
        assertThat(used).containsExactly(ShareTool.SHARE_OUT)
    }

    @Test
    fun `the Kernel is offered even when nothing else is, and only when the host keeps`() {
        var kept = 0
        val keep = mutableStateOf<(() -> Unit)?>({ kept++ })
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                ShareActionsZone(
                    presentation = ShareActionPresentation(publications = emptyList(), studio = false, tools = emptyList(), withheld = null),
                    snapshot = ShareActionsZoneSnapshot(),
                    accentColor = MeeshyPalette.Indigo500,
                    actions = ShareActionsZoneActions({}, {}, {}, onKeepInKernel = keep.value),
                )
            }
        }

        compose.onNodeWithTag(ShareKernelChipTestTag).performClick()
        assertThat(kept).isEqualTo(1)

        keep.value = null
        compose.onNodeWithTag(ShareKernelChipTestTag).assertDoesNotExist()
    }
}
