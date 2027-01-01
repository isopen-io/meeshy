package me.meeshy.app.feed

import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.PublicationVisibilityModeration.Reason
import me.meeshy.sdk.model.StoryVisibility
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #26973, #26974 — « Vues » et « Visibilité… » au menu « ⋯ » d'une publication d'autrui. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w360dp-h800dp-xhdpi")
class PublicationModerationMenuTest {

    @get:Rule
    val compose = createComposeRule()

    private val changes = mutableListOf<PublicationVisibilityChange>()
    private var withdrawn = 0

    private fun host(role: String?, written: Map<String, StoryVisibility> = emptyMap(), accepts: Boolean = true) = PublicationModerationHost(
        viewerId = "me",
        viewerRole = role,
        written = written,
        viewersSheet = { id, _ -> Text("views of $id") },
        change = { changes += it; accepts },
    )

    private fun menu(host: PublicationModerationHost?, isOwn: Boolean = false, visibility: String? = "PUBLIC") {
        compose.setContent {
            MeeshyTheme {
                CompositionLocalProvider(LocalPublicationModeration provides host) {
                    PostOptionsButton(
                        isOwn = isOwn, isBookmarked = false, hasText = false, onShare = {}, onCopyLink = null, onCopyText = null,
                        onRepost = null, onQuote = null, onBookmarkToggle = null, onPin = null, onReport = {}, onDelete = {},
                        moderated = ModeratedPublication("p1", visibility), onWithdrawn = { withdrawn++ },
                    )
                }
            }
        }
        compose.onNodeWithContentDescription("Post options").performClick()
        compose.waitForIdle()
    }

    /** Par l'action sémantique : sous Robolectric, la feuille glisse encore quand le doigt viserait le bouton. */
    private fun press(label: String) {
        val click = compose.onNodeWithText(label).fetchSemanticsNode().config[SemanticsActions.OnClick].action
        compose.runOnUiThread { click?.invoke() }
    }

    private fun pick(level: String) {
        compose.onNodeWithText("Visibility…").performClick()
        compose.waitForIdle()
        press(level)
        compose.waitForIdle()
    }

    private fun absent(vararg labels: String) = labels.forEach { compose.onAllNodesWithText(it).assertCountEquals(0) }

    @Test
    fun `a moderator opens the views of someone else's post`() {
        menu(host("MODERATOR"))

        compose.onNodeWithText("Views").performClick()

        compose.onNodeWithText("views of p1").assertExists()
    }

    @Test
    fun `an ordinary reader, and a host that cannot moderate, see neither entry`() {
        menu(host("USER"))
        absent("Views", "Visibility…")
    }

    @Test
    fun `my own publication has neither entry`() {
        menu(host("BIGBOSS"), isOwn = true)
        absent("Views", "Visibility…")
    }

    @Test
    fun `a private publication keeps its views and loses visibility`() {
        menu(host("ADMIN"), visibility = "PRIVATE")
        compose.onNodeWithText("Views").assertExists()
        absent("Visibility…")
    }

    @Test
    fun `the level just written decides what is still offered`() {
        menu(host("ADMIN", written = mapOf("p1" to StoryVisibility.BLOOD)))
        compose.onNodeWithText("Visibility…").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Private").assertExists()
        absent("Friends", "Blood")
    }

    @Test
    fun `a moderator cannot accept without a reason, then sends it trimmed`() {
        menu(host("MODERATOR"))
        pick("Close")

        compose.onNodeWithText("The author will read this reason.").assertExists()
        compose.onNodeWithText("Accept").assertIsNotEnabled()
        compose.onNodeWithText("Reason (required, 3 characters minimum)").performTextInput(" spam ")
        compose.onNodeWithText("Accept").assertIsEnabled()
        press("Accept")
        compose.waitForIdle()

        assertThat(changes).containsExactly(PublicationVisibilityChange("p1", StoryVisibility.CLOSE, Reason.Accepted("spam")))
        assertThat(withdrawn).isEqualTo(0)
    }

    @Test
    fun `an admin accepts without a reason and is told the author will be notified`() {
        menu(host("ADMIN"))
        pick("Close")

        compose.onNodeWithText("Reason (optional, 3 characters minimum)").assertExists()
        compose.onNodeWithText("The author will be notified. The reason is optional.").assertExists()
        compose.onNodeWithText("Accept").assertIsEnabled()
        press("Accept")
        compose.waitForIdle()

        assertThat(changes.single().reason).isEqualTo(Reason.Accepted(null, notifiesAuthor = true))
    }

    @Test
    fun `a bigboss accepts without a reason and is told what it changes`() {
        menu(host("BIGBOSS"))
        pick("Private")

        compose.onNodeWithText("With a reason, the author is notified. Without one, they are not.").assertExists()
        compose.onNodeWithText("Accept").assertIsEnabled()
        press("Accept")
        compose.waitForIdle()

        assertThat(changes.single().reason).isEqualTo(Reason.Accepted(null))
        assertThat(withdrawn).isEqualTo(1)
    }

    @Test
    fun `two characters block even a rank whose reason is optional`() {
        menu(host("ADMIN"))
        pick("Private")

        compose.onNodeWithText("Reason (optional, 3 characters minimum)").performTextInput("ab")

        compose.onNodeWithText("Accept").assertIsNotEnabled()
    }

    @Test
    fun `cancel sends nothing`() {
        menu(host("BIGBOSS"))
        pick("Private")

        press("Cancel")
        compose.waitForIdle()

        assertThat(changes).isEmpty()
    }

    @Test
    fun `a refusal does not leave the publication`() {
        menu(host("BIGBOSS", accepts = false))
        pick("Private")
        press("Accept")
        compose.waitForIdle()

        assertThat(changes).hasSize(1)
        assertThat(withdrawn).isEqualTo(0)
    }

    @Test
    fun `what the moderation made private leaves every list, my own posts stay`() {
        val host = host("MODERATOR", written = mapOf("a" to StoryVisibility.PRIVATE, "b" to StoryVisibility.CLOSE, "c" to StoryVisibility.PRIVATE))
        val posts = listOf("a" to "other", "b" to "other", "c" to "me", "d" to "other").map { (id, author) -> feedPostPresentation().copy(id = id, authorId = author) }

        assertThat(posts.withoutWithdrawn(host).map { it.id }).containsExactly("b", "c", "d").inOrder()
        assertThat(posts.withoutWithdrawn(null)).isSameInstanceAs(posts)
    }

    @Test
    fun `the confirmation says the author is notified exactly when they are`() {
        val said = Reason.Accepted("spam")
        assertThat(publicationVisibilityMessage(said, applied = true)).isNotEqualTo(publicationVisibilityMessage(Reason.Accepted(null), applied = true))
        assertThat(publicationVisibilityMessage(said, applied = true)).isEqualTo(publicationVisibilityMessage(Reason.Accepted(null, notifiesAuthor = true), applied = true))
        assertThat(publicationVisibilityMessage(said, applied = false)).isEqualTo(publicationVisibilityMessage(Reason.Accepted(null), applied = false))
    }
}
