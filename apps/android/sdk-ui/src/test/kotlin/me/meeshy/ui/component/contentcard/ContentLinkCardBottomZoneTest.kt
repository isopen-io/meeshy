package me.meeshy.ui.component.contentcard

import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Box
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertContentDescriptionContains
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeRight
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOf
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.contentcard.ContentCard
import me.meeshy.sdk.model.contentcard.ContentCardAuthor
import me.meeshy.sdk.model.contentcard.ContentCardMedia
import me.meeshy.sdk.model.contentcard.ContentCardStats
import me.meeshy.sdk.model.contentcard.ContentCardTextVersions
import me.meeshy.sdk.model.contentcard.ContentCardVisual
import me.meeshy.sdk.model.contentcard.ContentLinkCardState
import me.meeshy.sdk.model.deeplink.ContentLinkTarget
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * **La carte n'a plus de barre du bas** (#21338, parapluie #21305, retour du porteur du 2026-12-02) : un glissé commencé
 * sur le média part à la bulle, l'appui long reste le menu du message, un toucher franc ouvre le flux. Sous la face, une
 * zone n'existe que si le contenu a un texte : ce texte seul, sans type, ni copier, ni ouvrir, ni drapeau — sa langue se
 * choisit sur les drapeaux du MESSAGE.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ContentLinkCardBottomZoneTest {

    @get:Rule
    val compose = createComposeRule()

    private val postId = "66f0c0ffee0000000000beef"
    private val events = mutableListOf<String>()

    private val photo = ContentCardVisual.Media(
        ContentCardMedia(imageUrl = null, thumbHash = null, isVideo = false, durationSeconds = null, aspectRatio = 4f / 3f, maxHeightDp = 350, extraCount = 0, id = "m1"),
    )

    private fun card(text: String = "Au marché", visual: ContentCardVisual = photo) = ContentCard(
        postId = postId,
        type = PostType.POST,
        author = ContentCardAuthor(id = "u1", name = "Béa", avatarUrl = null),
        text = text,
        moodEmoji = null,
        media = (visual as? ContentCardVisual.Media)?.media,
        stats = ContentCardStats(views = 12, likes = 5, comments = 0, bookmarks = 3, isBookmarkedByMe = false, isLikedByMe = false),
        createdAtIso = null,
        visual = visual,
        ownerId = "u1",
        textVersions = if (text.isEmpty()) {
            ContentCardTextVersions.None
        } else {
            ContentCardTextVersions(originalLanguage = "fr", original = text, translations = mapOf("en" to "At the market"), servedLanguage = "fr")
        },
    )

    private fun showInBubble(shown: ContentCard = card(), language: String? = null) {
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                Box(Modifier.draggable(rememberDraggableState { events += "bubble-swipe" }, Orientation.Horizontal)) {
                    ContentLinkCardView(
                        card = shown,
                        onOpen = { events += "open" },
                        onLongPress = { events += "message-menu" },
                        textLanguage = language,
                    )
                }
            }
        }
    }

    private fun face() = compose.onNodeWithContentDescription("Post by Béa", substring = true)

    @Test
    fun `a swipe started on the media reaches the bubble and never opens the content`() {
        showInBubble()

        face().performTouchInput { swipeLeft() }
        face().performTouchInput { swipeRight() }

        assertThat(events).contains("bubble-swipe")
        assertThat(events).doesNotContain("open")
    }

    @Test
    fun `a clean touch on the media opens the content`() {
        showInBubble()

        face().performClick()

        assertThat(events).containsExactly("open")
    }

    @Test
    fun `a long press on the media reaches the message menu and never opens`() {
        showInBubble()

        face().performTouchInput { longClick() }

        assertThat(events).containsExactly("message-menu")
    }

    @Test
    fun `the text zone carries the served text only and never navigates`() {
        showInBubble()

        compose.onNodeWithTag(TextZoneTag).assertTextEquals("Au marché").performClick()

        assertThat(events).doesNotContain("open")
        compose.onNodeWithText("Post").assertDoesNotExist()
        compose.onNodeWithContentDescription("Copy link").assertDoesNotExist()
        compose.onNodeWithContentDescription("Open").assertDoesNotExist()
    }

    @Test
    fun `the description follows the language chosen on the message flags`() {
        showInBubble(language = "en")

        compose.onNodeWithTag(TextZoneTag).assertTextEquals("At the market")
        face().assertContentDescriptionContains("At the market", substring = true)
    }

    @Test
    fun `a content without text has no bottom zone at all`() {
        showInBubble(card(text = ""))

        compose.onNodeWithTag(TextZoneTag).assertDoesNotExist()
    }

    @Test
    fun `a text without media lives in the bottom zone, never on the Imager face`() {
        showInBubble(card(visual = ContentCardVisual.None))

        compose.onNodeWithTag(TextZoneTag).assertTextEquals("Au marché")
        compose.onAllNodesWithText("Au marché", useUnmergedTree = true).assertCountEquals(1)
    }

    private class Cards(private val card: ContentCard) : ContentLinkCards {
        val sent = mutableListOf<String>()
        override fun initial(target: ContentLinkTarget): ContentLinkCardState = ContentLinkCardState.Card(card)
        override fun states(target: ContentLinkTarget): Flow<ContentLinkCardState> = flowOf(ContentLinkCardState.Card(card))
        override fun open(card: ContentCard, target: ContentLinkTarget) = Unit
        override fun send(card: ContentCard) {
            sent += card.postId
        }
    }

    @Test
    fun `send hands the content to the host's send sheet, and the description follows the message`() {
        val cards = Cards(card())
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                ContentLinkCard(target = ContentLinkTarget.Content(postId, PostType.POST), cards = cards, textLanguage = "en")
            }
        }

        compose.onNodeWithContentDescription("Forward").performClick()

        assertThat(cards.sent).containsExactly(postId)
        compose.onNodeWithTag(TextZoneTag).assertTextEquals("At the market")
    }
}
