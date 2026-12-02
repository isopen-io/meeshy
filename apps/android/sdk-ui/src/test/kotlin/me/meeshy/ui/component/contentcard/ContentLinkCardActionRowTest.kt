package me.meeshy.ui.component.contentcard

import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Box
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ClipboardManager
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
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
 * **La carte ne s'ouvre que par un toucher franc ou par « Ouvrir »** (#21175) : un glissé commencé sur le média part à la
 * bulle, l'appui long reste le menu du message, le texte ne navigue plus, et la rangée d'action porte « Copier le lien »
 * et « Ouvrir », deux cibles nommées que TalkBack retrouve aussi en actions de la carte.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ContentLinkCardActionRowTest {

    @get:Rule
    val compose = createComposeRule()

    private val postId = "66f0c0ffee0000000000beef"
    private val url = "https://meeshy.me/post/$postId"
    private val events = mutableListOf<String>()

    private val photo = ContentCardVisual.Media(
        ContentCardMedia(imageUrl = null, thumbHash = null, isVideo = false, durationSeconds = null, aspectRatio = 4f / 3f, maxHeightDp = 220, extraCount = 0, id = "m1"),
    )

    private val card = ContentCard(
        postId = postId,
        type = PostType.POST,
        author = ContentCardAuthor(id = "u1", name = "Béa", avatarUrl = null),
        text = "Au marché",
        moodEmoji = null,
        media = photo.media,
        stats = ContentCardStats(views = 12, likes = 5, comments = 0, bookmarks = 3, isBookmarkedByMe = false, isLikedByMe = false),
        createdAtIso = null,
        visual = photo,
        ownerId = "u1",
    )

    private fun showInBubble() {
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                Box(Modifier.draggable(rememberDraggableState { events += "bubble-swipe" }, Orientation.Horizontal)) {
                    ContentLinkCardView(
                        card = card,
                        onOpen = { events += "open" },
                        onLongPress = { events += "message-menu" },
                        onCopyLink = { events += "copy" },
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
    fun `the text under the media no longer navigates`() {
        showInBubble()

        compose.onNodeWithTag(CaptionTag).performClick()

        assertThat(events).doesNotContain("open")
    }

    @Test
    fun `open opens the content and copy copies, each on its own 44 dp target`() {
        showInBubble()

        compose.onNodeWithTag(OpenTag).performClick()
        compose.onNodeWithTag(CopyLinkTag).performClick()

        assertThat(events).containsExactly("open", "copy").inOrder()
        compose.onNodeWithContentDescription("Open").assertExistsWithTarget()
        compose.onNodeWithContentDescription("Copy link").assertExistsWithTarget()
    }

    @Test
    fun `TalkBack reaches copy and open as named actions of the card`() {
        showInBubble()

        val labels = face().fetchSemanticsNode().config[SemanticsActions.CustomActions].map { it.label }

        assertThat(labels).containsAtLeast("Copy link", "Open").inOrder()
    }

    private class Cards(private val card: ContentCard, private val address: String?) : ContentLinkCards {
        val copied = mutableListOf<String>()
        override fun initial(target: ContentLinkTarget): ContentLinkCardState = ContentLinkCardState.Card(card)
        override fun states(target: ContentLinkTarget): Flow<ContentLinkCardState> = flowOf(ContentLinkCardState.Card(card))
        override fun open(card: ContentCard, target: ContentLinkTarget) = Unit
        override fun publicUrl(card: ContentCard): String? = address
        override fun linkCopied(card: ContentCard) {
            copied += card.postId
        }
    }

    @Test
    fun `copy writes the public address of the content to the clipboard and says it`() {
        val cards = Cards(card, url)
        lateinit var clipboard: ClipboardManager
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                clipboard = LocalClipboardManager.current
                ContentLinkCard(target = ContentLinkTarget.Content(postId, PostType.POST), cards = cards)
            }
        }

        compose.onNodeWithTag(CopyLinkTag).performClick()

        assertThat(clipboard.getText()?.text).isEqualTo(url)
        assertThat(cards.copied).containsExactly(postId)
    }

    @Test
    fun `without a public address the copy button is not offered`() {
        val cards = Cards(card, address = null)
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                ContentLinkCard(target = ContentLinkTarget.Content(postId, PostType.POST), cards = cards)
            }
        }

        compose.onNodeWithTag(CopyLinkTag).assertDoesNotExist()
        compose.onNodeWithTag(OpenTag).assertExists()
    }

    private fun androidx.compose.ui.test.SemanticsNodeInteraction.assertExistsWithTarget() {
        val size = fetchSemanticsNode().size
        val density = compose.density.density
        assertThat(size.width / density).isAtLeast(44f)
        assertThat(size.height / density).isAtLeast(44f)
    }
}
