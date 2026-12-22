package me.meeshy.ui.component.contentcard

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.flowOf
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.contentcard.ContentCard
import me.meeshy.sdk.model.contentcard.ContentCardAuthor
import me.meeshy.sdk.model.contentcard.ContentCardMedia
import me.meeshy.sdk.model.contentcard.ContentCardStats
import me.meeshy.sdk.model.contentcard.ContentCardVisual
import me.meeshy.sdk.model.contentcard.ContentLinkCardState
import me.meeshy.sdk.model.deeplink.ContentLinkTarget
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyIconSize
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * **La face de la carte** (#21165, planche `docs/product/planche-carte-publication-en-conversation.html` § 1, § 7) :
 * l'auteur posé en haut ouvre son profil, ♥ et 🔖 sont des bascules dont TalkBack dit l'état, 👁 n'est une commande que
 * sur MA publication, plus de compteur de commentaires, et quatre arrêts TalkBack au plus.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ContentLinkCardFaceOverlayTest {

    @get:Rule
    val compose = createComposeRule()

    private val postId = "66f0c0ffee0000000000beef"

    private fun card(
        visual: ContentCardVisual = ContentCardVisual.None,
        liked: Boolean = false,
        viewed: Boolean? = null,
        comments: Int = 0,
    ) = ContentCard(
        postId = postId,
        type = PostType.POST,
        author = ContentCardAuthor(id = "u1", name = "Béa", avatarUrl = null),
        text = "Au marché",
        moodEmoji = null,
        media = (visual as? ContentCardVisual.Media)?.media,
        stats = ContentCardStats(views = 12, likes = 5, comments = comments, bookmarks = 3, isBookmarkedByMe = false, isLikedByMe = liked, isViewedByMe = viewed),
        createdAtIso = null,
        visual = visual,
        ownerId = "u1",
    )

    private val photo = ContentCardVisual.Media(
        ContentCardMedia(imageUrl = null, thumbHash = null, isVideo = false, durationSeconds = null, aspectRatio = 4f / 3f, maxHeightDp = 350, extraCount = 0, id = "m1"),
    )

    private val events = mutableListOf<String>()

    private fun show(
        card: ContentCard,
        viewers: Boolean = false,
        engagement: ContentLinkCardEngagement = ContentLinkCardEngagement.of(card),
        author: Boolean = true,
    ) {
        compose.setContent {
            MeeshyTheme(darkTheme = true) {
                ContentLinkCardView(
                    card = card,
                    onOpen = { events += "open" },
                    accentHex = "#FACC15",
                    engagement = engagement,
                    onOpenProfile = { events += "profile" },
                    onOpenViewers = if (viewers) ({ events += "viewers" }) else null,
                    onToggleLike = { events += "like" },
                    onToggleBookmark = { events += "bookmark" },
                    onSend = { events += "send" },
                    showsViews = author,
                )
            }
        }
    }

    @Test
    fun `the like is a toggle that TalkBack hears with its count, and touching it never opens the card`() {
        show(card())

        compose.onNodeWithContentDescription("Like").assertIsOff().performClick()

        assertThat(events).containsExactly("like")
    }

    @Test
    fun `my like is on, and the favorite is a toggle of its own`() {
        show(card(liked = true))

        compose.onNodeWithContentDescription("Like").assertIsOn()
        compose.onNodeWithContentDescription("Favorite").assertIsOff().performClick()
        assertThat(events).containsExactly("bookmark")
    }

    @Test
    fun `the author opens the profile, not the card`() {
        show(card(photo))

        compose.onNodeWithTag(AuthorTag, useUnmergedTree = true).performClick()

        assertThat(events).containsExactly("profile")
    }

    @Test
    fun `views are not a command on my publication without viewers - a touch opens the card`() {
        show(card(photo))

        compose.onNodeWithTag(ViewsTag, useUnmergedTree = true).performClick()

        assertThat(events).containsExactly("open")
    }

    @Test
    fun `someone else's publication shows and says no view count, and keeps its other counters`() {
        show(card(photo, viewed = true), author = false)

        compose.onAllNodes(androidx.compose.ui.test.hasTestTag(ViewsTag), useUnmergedTree = true).assertCountEquals(0)
        compose.onNodeWithContentDescription("Post by Béa. Au marché. Seen").assertExists()
        compose.onAllNodesWithContentDescription("views", substring = true, ignoreCase = true).assertCountEquals(0)
        compose.onNodeWithContentDescription("Like").assertExists()
        compose.onNodeWithContentDescription("Favorite").assertExists()
    }

    @Test
    fun `viewers stay closed to a reader who is not the author, even with a viewers sheet`() {
        show(card(photo), viewers = true, author = false)

        val actions = compose.onNodeWithContentDescription("Post by Béa", substring = true)
            .fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsActions.CustomActions]
        assertThat(actions.map { it.label }).containsExactly("View profile", "Forward").inOrder()
    }

    @Test
    fun `views of my publication open its viewers, and TalkBack reaches them by an action of the card`() {
        show(card(photo), viewers = true)

        compose.onNodeWithTag(ViewsTag, useUnmergedTree = true).performClick()
        assertThat(events).containsExactly("viewers")
        val actions = compose.onNodeWithContentDescription("Post by Béa", substring = true)
            .fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsActions.CustomActions]
        assertThat(actions.map { it.label }).containsExactly("View profile", "Forward", "Views").inOrder()
    }

    @Test
    fun `the card says it once, with my view, and no longer counts comments`() {
        show(card(photo, viewed = true, comments = 7))

        compose.onNodeWithContentDescription("Post by Béa. Au marché. 12 views, Seen").assertExists()
        compose.onAllNodesWithContentDescription("comment", substring = true, ignoreCase = true).assertCountEquals(0)
    }

    @Test
    fun `a card has four TalkBack stops - the card, like, send and favorite - and no bar under it`() {
        show(card(photo), viewers = true)

        assertThat(compose.onAllNodes(hasClickAction()).fetchSemanticsNodes()).hasSize(4)
    }

    @Test
    fun `send sits between the like and the favorite, on a 48 dp target, and never opens the card`() {
        show(card(photo))

        val like = compose.onNodeWithContentDescription("Like").fetchSemanticsNode().boundsInRoot
        val send = compose.onNodeWithContentDescription("Forward").fetchSemanticsNode()
        val favorite = compose.onNodeWithContentDescription("Favorite").fetchSemanticsNode().boundsInRoot
        assertThat(send.boundsInRoot.left).isGreaterThan(like.right - 1f)
        assertThat(send.boundsInRoot.right).isLessThan(favorite.left + 1f)
        val density = compose.density.density
        assertThat(send.size.width / density).isAtLeast(48f)
        assertThat(send.size.height / density).isAtLeast(48f)

        compose.onNodeWithContentDescription("Forward").performClick()
        assertThat(events).containsExactly("send")
    }

    @Test
    fun `the stats row is small - 14 dp glyphs and caption-size figures - and every command keeps a 48 dp target`() {
        assertThat(FaceLayout.statGlyph).isEqualTo(MeeshyIconSize.sm)
        assertThat(FaceLayout.ringGlyph).isEqualTo(MeeshyIconSize.lg)
        assertThat(FaceLayout.countSize).isEqualTo(MeeshyFontSize.caption)

        show(card(photo), viewers = true)

        val density = compose.density.density
        val targets = listOf("Like", "Forward", "Favorite").map { compose.onNodeWithContentDescription(it).fetchSemanticsNode().size } +
            compose.onNodeWithTag(ViewsTag, useUnmergedTree = true).fetchSemanticsNode().size
        targets.forEach { size ->
            assertThat(size.width / density).isAtLeast(48f)
            assertThat(size.height / density).isAtLeast(48f)
        }
    }

    @Test
    fun `a text without media keeps its Imager face, its text below it, and still opens on a touch`() {
        show(card())

        compose.onNodeWithContentDescription("Post by Béa", substring = true).performClick()

        assertThat(events).containsExactly("open")
    }

    @Test
    fun `the text set on the Imager face is sized by its length and cut at a word`() {
        assertThat(ContentLinkCardImagerText.body("Bonjour").size).isEqualTo(26)
        assertThat(ContentLinkCardImagerText.body("a".repeat(41)).size).isEqualTo(20)
        assertThat(ContentLinkCardImagerText.body("a".repeat(91)).size).isEqualTo(16)
        val long = ContentLinkCardImagerText.body(("mot ".repeat(50)).trim())
        assertThat(long.text).endsWith("mot…")
        assertThat(long.text.length).isAtMost(ContentLinkCardImagerText.EXCERPT_LIMIT + 1)
    }

    @Test
    fun `the conversation accent reaches the ring as an opaque hex`() {
        assertThat(Color(0x80FACC15).toOpaqueHex()).isEqualTo("#FACC15")
        assertThat(ImagerRgba.parse("rgba(236, 72, 153, 0.28)")).isEqualTo(Color(236, 72, 153).copy(alpha = 0.28f))
        assertThat(ImagerRgba.parse(null)).isNull()
    }

    private class LiveCards(private val card: ContentCard) : ContentLinkCards {
        val memory = ContentLinkCardGestures()
        val sent = mutableListOf<Boolean>()

        override fun initial(target: ContentLinkTarget): ContentLinkCardState = ContentLinkCardState.Card(card)
        override fun states(target: ContentLinkTarget): Flow<ContentLinkCardState> = flowOf(ContentLinkCardState.Card(card))
        override fun open(card: ContentCard, target: ContentLinkTarget) = Unit
        override val gestures: StateFlow<ContentLinkCardGestureMemory> get() = memory.memory
        override fun toggleLike(card: ContentCard) {
            sent += memory.toggleLike(card).isLiked
        }
    }

    @Test
    fun `a like on one card shows on every card of the same post, at once`() {
        val cards = LiveCards(card(photo))
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                CompositionLocalProvider(LocalContentLinkCards provides cards) {
                    Column {
                        ContentLinkCard(target = ContentLinkTarget.Content(postId, PostType.POST), cards = cards)
                        ContentLinkCard(target = ContentLinkTarget.Content(postId, null), cards = cards)
                    }
                }
            }
        }

        compose.onAllNodesWithContentDescription("Like")[0].performClick()

        compose.onAllNodesWithContentDescription("Like")[1].assertIsOn()
        assertThat(cards.sent).containsExactly(true)
    }
}
