package me.meeshy.app.conversations

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Le « + » de l'en-tête Chats, à l'iso d'iOS (#21857) : un toucher ouvre la nouvelle conversation, l'appui long
 * ouvre le menu « Créer un lien de partage », et TalkBack atteint ce menu par une action personnalisée.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class NewConversationHeaderButtonTest {

    @get:Rule
    val compose = createComposeRule()

    private val calls = mutableListOf<String>()

    private fun host() {
        compose.setContent {
            MeeshyTheme {
                NewConversationHeaderButton(
                    onNewConversation = { calls += "new" },
                    onCreateShareLink = { calls += "link" },
                )
            }
        }
    }

    @Test
    fun `one tap opens the new conversation directly, never the link`() {
        host()

        compose.onNodeWithContentDescription("New conversation").performClick()

        assertThat(calls).containsExactly("new")
    }

    @Test
    fun `a long press opens the menu whose single entry creates a share link`() {
        host()

        compose.onNodeWithContentDescription("New conversation").performTouchInput { longClick() }
        compose.onNodeWithText("Create a share link").performClick()

        assertThat(calls).containsExactly("link")
    }

    @Test
    fun `TalkBack reaches the share link through a custom action of the plus button`() {
        host()

        val action = compose
            .onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsActions.CustomActions), useUnmergedTree = true)
            .fetchSemanticsNodes()
            .flatMap { it.config[SemanticsActions.CustomActions] }
            .single { it.label == "Create a share link" }
        compose.runOnIdle { action.action() }

        assertThat(calls).containsExactly("link")
    }
}
