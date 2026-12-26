package me.meeshy.ui.component.bubble

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import com.google.common.truth.Truth.assertThat
import java.util.Locale
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageSender
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** « Généré par IA » (#24282) au-dessus du texte, dans la bulle comme dans la rangée plate, et dite au lecteur d'écran. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AgentGeneratedLabelTest {

    @get:Rule
    val compose = createComposeRule()

    private val label = "AI-generated"
    private val text = "Les horaires de la ligne 4"

    private val french = object : LanguageResolver.ContentLanguagePreferences {
        override val systemLanguage: String? = "fr"
        override val regionalLanguage: String? = null
        override val customDestinationLanguage: String? = null
    }

    private fun built(source: String?, deletedAt: String? = null, senderId: String = "agent") = BubbleContentBuilder.build(
        ApiMessage(
            id = "m1",
            conversationId = "c1",
            senderId = senderId,
            content = text,
            originalLanguage = "fr",
            messageSource = source,
            createdAt = "2026-12-20T09:41:00Z",
            deletedAt = deletedAt,
            sender = ApiMessageSender(id = senderId, username = "meeshy", displayName = "Meeshy", type = "user"),
        ),
        currentUserId = "me",
        preferences = french,
    )

    private fun showBubble(content: BubbleContent) {
        compose.setContent { MeeshyTheme { MessageBubble(content = content) } }
        compose.waitForIdle()
    }

    private fun showRow(content: BubbleContent) {
        compose.setContent { MeeshyTheme { FocalFlatRow(content = content, accentColor = Color.Blue) } }
        compose.waitForIdle()
    }

    private fun assertLabelSitsAboveTheText() {
        val mark = compose.onNodeWithText(label, useUnmergedTree = true).getBoundsInRoot()
        val body = compose.onNodeWithText(text, useUnmergedTree = true).getBoundsInRoot()
        assertThat(mark.bottom.value).isAtMost(body.top.value)
    }

    private fun assertNoLabel() = compose.onAllNodesWithText(label, useUnmergedTree = true).assertCountEquals(0)

    @Test
    fun `a bubble of the agent carries the label above its text`() {
        showBubble(built("agent"))
        assertLabelSitsAboveTheText()
    }

    @Test
    fun `a flat row of the agent carries the label above its text`() {
        showRow(built("agent"))
        assertLabelSitsAboveTheText()
    }

    @Test
    fun `a bubble of a person carries nothing`() {
        showBubble(built("user"))
        assertNoLabel()
    }

    @Test
    fun `a flat row of a person carries nothing`() {
        showRow(built("user"))
        assertNoLabel()
    }

    @Test
    fun `a deleted message of the agent has nothing left to label`() {
        val deleted = built("agent", deletedAt = "2026-12-20T10:00:00Z")
        assertThat(BubbleTopBadges.of(deleted).agentGenerated).isFalse()
        showRow(deleted)
        assertNoLabel()
    }

    @Test
    fun `the label counts when a row decides to redraw`() {
        assertThat(built("agent")).isNotEqualTo(built("user"))
    }

    private fun spoken(content: BubbleContent) = MessageBubbleAccessibilityLabel.compose(
        content,
        BubbleAccessibilityStrings(
            unknownSender = "inconnu", deleted = "supprimé", replyToAuthor = "%s", replyToExcerpt = "%1\$s %2\$s",
            replyToYou = "vous", images = "%d", videos = "%d", audios = "%d", location = "lieu", file = "%s",
            contactCard = "%s", contactCardAccount = "%s", viewOnceSealed = "v", viewOnce = "v", blurred = "f",
            edited = "e", pinned = "p", ephemeral = "é", reactions = "%s",
            delivery = BubbleDeliveryA11yStrings("a", "b", "envoyé", "d", "e", "f", "g"),
            sources = BubbleSourceA11yStrings(agent = "Généré par IA"),
        ),
        Locale.FRANCE,
    )

    @Test
    fun `the screen reader says it after the sender and before the text`() {
        assertThat(spoken(built("agent"))).startsWith("Meeshy, Généré par IA, $text")
        assertThat(spoken(built("user"))).doesNotContain("Généré par IA")
    }

    @Test
    fun `the screen reader says it on a message sent under my own name too`() {
        assertThat(spoken(built("agent", senderId = "me"))).startsWith("Généré par IA, $text")
    }

    @Test
    fun `the screen reader says nothing of the origin of a deleted message`() {
        assertThat(spoken(built("agent", deletedAt = "2026-12-20T10:00:00Z"))).isEqualTo("Meeshy, supprimé")
    }
}
