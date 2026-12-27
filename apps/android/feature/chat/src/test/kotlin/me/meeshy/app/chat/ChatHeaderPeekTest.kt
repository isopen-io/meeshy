package me.meeshy.app.chat

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.click
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.longClick
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableStateFlow
import me.meeshy.sdk.model.avatar.AvatarContext
import me.meeshy.sdk.model.presence.ConversationPeekSubject
import me.meeshy.sdk.model.presence.ConversationPeekers
import me.meeshy.sdk.model.presence.PeekMember
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.LocalConversationPeekers
import me.meeshy.ui.component.avatar.AvatarPeekBadgeTestTag
import me.meeshy.ui.component.avatar.AvatarPeekBadgeTouchTestTag
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** 👀 dans l'en-tête de la conversation ouverte (#26295) : sur l'avatar, et une ligne sous le nom. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ChatHeaderPeekTest {

    @get:Rule
    val compose = createComposeRule()

    private val peekers = MutableStateFlow(ConversationPeekers())
    private val subject = ConversationPeekSubject(
        conversationId = "c1",
        name = "Équipe",
        members = listOf(PeekMember("u1", "Awa"), PeekMember("u2", "Kofi")),
    )
    private var profiles = 0
    private var opened = 0

    private fun peek(vararg users: String) {
        peekers.value = ConversationPeekers(if (users.isEmpty()) emptyMap() else mapOf("c1" to users.toSet()))
        compose.waitForIdle()
    }

    private fun show(context: AvatarContext = AvatarContext.ConversationHeaderCollapsed) {
        compose.setContent {
            CompositionLocalProvider(LocalConversationPeekers provides peekers, LocalReduceMotion provides true) {
                MeeshyTheme {
                    Column {
                        ChatHeaderAvatar(
                            name = "Awa",
                            door = ChatHeaderAvatarDoor.PROFILE,
                            accentColor = MeeshyPalette.Indigo500,
                            imageUrl = null,
                            presence = null,
                            isUser = true,
                            onOpenProfile = { profiles++ },
                            onOpenDetails = {},
                            onToggle = {},
                            context = context,
                            peek = ChatHeaderPeek(subject) { opened++ },
                        )
                        ChatHeaderPeekLine(subject, MeeshyPalette.Indigo500)
                    }
                }
            }
        }
    }

    private fun badges() = compose.onAllNodesWithTag(AvatarPeekBadgeTestTag, useUnmergedTree = true)
    private fun zone() = compose.onNodeWithTag(AvatarPeekBadgeTouchTestTag, useUnmergedTree = true)

    @Test
    fun `replie, le regard suit qui epie`() {
        show()
        badges().assertCountEquals(0)
        peek("u1")
        badges().assertCountEquals(1)
        peek()
        badges().assertCountEquals(0)
    }

    @Test
    fun `deplie aussi`() {
        show(AvatarContext.ConversationHeaderExpanded)
        peek("u1")
        badges().assertCountEquals(1)
    }

    @Test
    fun `la ligne sous le nom dit qui, puis combien, puis rien`() {
        show()
        compose.onAllNodesWithTag(CHAT_HEADER_PEEK_LINE_TEST_TAG).assertCountEquals(0)
        val line = { compose.onNodeWithTag(CHAT_HEADER_PEEK_LINE_TEST_TAG) }
        peek("u1")
        line().assertTextEquals("Awa is peeking at the conversation")
        peek("u1", "u2")
        line().assertTextEquals("Awa and Kofi are peeking at the conversation")
        peek("u1", "u2", "u3", "u4")
        line().assertTextEquals("4 people are peeking")
        peek()
        compose.onAllNodesWithTag(CHAT_HEADER_PEEK_LINE_TEST_TAG).assertCountEquals(0)
    }

    @Test
    fun `toucher le regard ouvre qui epie, le visage garde son profil`() {
        show()
        peek("u1")

        zone().performTouchInput { click(percentOffset(0.6f, 0.4f)) }
        assertThat(opened).isEqualTo(1)
        assertThat(profiles).isEqualTo(0)

        compose.onNodeWithContentDescription("View Awa's profile").performClick()
        assertThat(opened).isEqualTo(1)
        assertThat(profiles).isEqualTo(1)
    }

    @Test
    fun `l'appui long sur le regard reste le menu de l'avatar`() {
        show()
        peek("u1")

        zone().performTouchInput { longClick(percentOffset(0.45f, 0.55f)) }
        compose.waitForIdle()

        assertThat(opened).isEqualTo(0)
        compose.onNodeWithText("Conversation").assertExists()
    }

    @Test
    fun `TalkBack lit le regard comme un bouton a part`() {
        show()
        peek("u1")

        val zone = compose.onNodeWithTag(AvatarPeekBadgeTouchTestTag)
        val config = zone.fetchSemanticsNode().config
        assertThat(config[SemanticsProperties.Role]).isEqualTo(Role.Button)
        assertThat(config[SemanticsProperties.ContentDescription]).containsExactly("Awa is peeking at the conversation")
        zone.performSemanticsAction(SemanticsActions.OnClick)
        assertThat(opened).isEqualTo(1)
    }
}
