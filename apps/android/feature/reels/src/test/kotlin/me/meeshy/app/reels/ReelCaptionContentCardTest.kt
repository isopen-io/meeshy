package me.meeshy.app.reels

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOf
import me.meeshy.sdk.model.ApiAuthor
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.contentcard.ContentCard
import me.meeshy.sdk.model.contentcard.ContentCardProjection
import me.meeshy.sdk.model.contentcard.ContentLinkCardState
import me.meeshy.sdk.model.deeplink.ContentLinkTarget
import me.meeshy.ui.component.contentcard.ContentLinkCards
import me.meeshy.ui.component.contentcard.LocalContentLinkCards
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * **La légende d'un réel montre la carte de son lien de contenu** (#19363) : le critère de fin de l'issue — « un réel
 * dont la légende porte le lien d'un post montre sa mini-carte, qui ouvre le post ». Le lien s'élit sur la légende
 * d'ORIGINE (une adresse ne se traduit pas) et quitte la légende LUE, traduite par le Prisme.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en-w411dp-h891dp")
class ReelCaptionContentCardTest {

    @get:Rule
    val compose = createComposeRule()

    private val reelId = "66f0c0ffee0000000000c0de"
    private val post = "66f0c0ffee0000000000beef"
    private val url = "https://meeshy.me/post/$post"

    private class FakeCards(private val state: ContentLinkCardState) : ContentLinkCards {
        val requested = mutableListOf<ContentLinkTarget>()
        val opened = mutableListOf<String>()

        override fun initial(target: ContentLinkTarget): ContentLinkCardState {
            requested += target
            return state
        }

        override fun states(target: ContentLinkTarget): Flow<ContentLinkCardState> = flowOf(state)

        override fun open(card: ContentCard, target: ContentLinkTarget) {
            opened += card.postId
        }
    }

    private fun served(postId: String, type: String) = ContentLinkCardState.Card(
        ContentCardProjection.of(
            ApiPost(id = postId, type = type, content = "Au marché", author = ApiAuthor(id = "u2", displayName = "Béa")),
            prefs = null,
            linkType = null,
        ),
    )

    private fun reel(caption: String, original: String) = ReelPresentation(
        id = reelId,
        videoUrl = null,
        posterUrl = null,
        authorId = "u1",
        authorName = "Ana",
        authorAvatarUrl = null,
        caption = caption,
        captionOriginal = original,
        likeCount = 0,
        isLiked = false,
        commentCount = 0,
        repostCount = 0,
        isBookmarked = false,
        bookmarkCount = 0,
    )

    private fun show(reel: ReelPresentation, cards: ContentLinkCards) {
        compose.showWithPresence(presenceStore()) {
            CompositionLocalProvider(LocalContentLinkCards provides cards) {
                ReelInfo(reel = reel, isOwn = false, onOpenAuthor = null)
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `a post linked in a reel caption shows its card, which opens the post`() {
        val cards = FakeCards(served(post, "POST"))

        show(reel(caption = "Read this $url", original = "Lisez ça $url"), cards)

        compose.onNodeWithText("Read this", substring = true).assertExists()
        compose.onNodeWithText(url, substring = true).assertDoesNotExist()
        compose.onNodeWithContentDescription("Post by Béa", substring = true).performClick()
        assertThat(cards.opened).containsExactly(post)
    }

    @Test
    fun `the link is elected on the original caption, an address the translation lost included`() {
        val cards = FakeCards(served(post, "POST"))

        show(reel(caption = "Read this", original = "Lisez ça $url"), cards)

        assertThat(cards.requested).containsExactly(ContentLinkTarget.Content(post, PostType.POST))
    }

    @Test
    fun `a reel never shows its own card`() {
        val cards = FakeCards(served(reelId, "REEL"))

        show(reel(caption = "Mon réel https://meeshy.me/reel/$reelId", original = "Mon réel https://meeshy.me/reel/$reelId"), cards)

        assertThat(cards.requested).isEmpty()
    }
}
