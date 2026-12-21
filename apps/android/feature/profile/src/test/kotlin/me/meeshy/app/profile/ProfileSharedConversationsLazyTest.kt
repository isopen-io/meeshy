package me.meeshy.app.profile

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.profile.R
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.profile.ProfileSheetUser
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * #25254 — toucher l'onglet Conversations ne compose que les rangées visibles : la passerelle en sert jusqu'à 50
 * (`SHARED_CONVERSATIONS_LIMIT`), et chacune porte un avatar, trois animations et une minuterie d'apparition.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ProfileSharedConversationsLazyTest {

    @get:Rule
    val compose = createComposeRule()

    private val context = RuntimeEnvironment.getApplication()
    private val id = "64b7f0a1c2d3e4f5a6b7c8d9"
    private val bob = MeeshyUser(id = id, username = "bob", displayName = "Bob")
    private val noActions = ProfileActionCallbacks({}, {}, {}, {}, {}, {}, {}, {}, {})
    private val served = 50
    private val rows = List(served) { SharedConversationRow(id = "c$it", title = "Conversation $it", avatarUrl = null, accentHex = "#6366F1") }

    private val sharedRow = SemanticsMatcher("rangée de conversation en commun") { node ->
        node.config.getOrNull(SemanticsProperties.TestTag)?.startsWith(PROFILE_SHARED_ROW_TAG_PREFIX) == true
    }

    private fun openConversationsTab() {
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                UserProfileSheetBody(
                    state = UserProfileSheetUiState(user = ProfileSheetUser(userId = id, username = "bob"), profile = bob),
                    actionsState = ProfileActionsState(),
                    environment = ProfileSheetEnvironment(),
                    isExpanded = false,
                    onClose = {},
                    onRetry = {},
                    actions = noActions,
                    sharedConversations = ProfileSharedConversationsState(userId = id, rows = rows, isLoaded = true),
                )
            }
        }
        compose.onNodeWithText(context.getString(R.string.profile_tab_conversations)).performClick()
        compose.waitForIdle()
    }

    @Test
    fun `l'onglet ne compose que les rangees visibles, pas les cinquante servies`() {
        openConversationsTab()

        val composed = compose.onAllNodes(sharedRow, useUnmergedTree = true).fetchSemanticsNodes().size
        assertThat(composed).isGreaterThan(0)
        assertThat(composed).isLessThan(served / 2)
    }

    @Test
    fun `la derniere rangee reste atteignable en defilant`() {
        openConversationsTab()

        compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasTestTag(PROFILE_SHARED_ROW_TAG_PREFIX + "c${served - 1}"))
        compose.onNode(hasTestTag(PROFILE_SHARED_ROW_TAG_PREFIX + "c${served - 1}"), useUnmergedTree = true).assertExists()
    }
}
