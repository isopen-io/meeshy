package me.meeshy.app.navigation

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.contentcard.ContentCard
import me.meeshy.sdk.model.contentcard.ContentCardAuthor
import me.meeshy.sdk.model.contentcard.ContentCardStats
import me.meeshy.sdk.model.contentcard.ContentLinkCardState
import me.meeshy.sdk.model.deeplink.ContentLinkTarget
import me.meeshy.sdk.model.scene.SceneContentRef
import me.meeshy.ui.component.contentcard.ContentLinkCards
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #25072, #26805, #26806 — ce qu'une scène lue ouvre passe par les chemins de l'application, et par eux seuls. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AppSceneOpeningsTest {

    private val postId = "66f0c0ffee0000000000beef"
    private val opened = mutableListOf<String>()
    private val counted = mutableListOf<String>()

    private val card = ContentCard(
        postId = postId, type = PostType.REEL, author = ContentCardAuthor(id = "u2", name = "Béa", avatarUrl = null), text = "",
        moodEmoji = null, media = null,
        stats = ContentCardStats(views = 3, likes = 0, comments = 0, bookmarks = 0, isBookmarkedByMe = false),
        createdAtIso = null,
    )

    private val cards = object : ContentLinkCards {
        override fun initial(target: ContentLinkTarget): ContentLinkCardState = ContentLinkCardState.Unavailable(null)
        override fun states(target: ContentLinkTarget): Flow<ContentLinkCardState> = emptyFlow()
        override fun open(card: ContentCard, target: ContentLinkTarget) {
            opened += "card:${card.postId}:$target"
        }
    }

    private val openings = AppSceneOpenings(
        cards = cards,
        openUrl = { opened += "url:$it" },
        openRoute = { opened += "route:$it" },
        recordImpression = { counted += it },
    )

    @Test
    fun `a safe address leaves for the web, a hostile one goes nowhere`() {
        openings.openLink("https://exemple.fr/menu")
        listOf("javascript:alert(1)", "intent://x#Intent;end", "meeshy://profile/u1", "https://admin@exemple.fr", "").forEach(openings::openLink)

        assertThat(opened).containsExactly("url:https://exemple.fr/menu")
    }

    @Test
    fun `a publication takes the way of a message's card`() {
        val ref = SceneContentRef(postId, PostType.REEL)
        openings.openPublication(ref, card)

        assertThat(opened).containsExactly("card:$postId:${ref.target}")
    }

    @Test
    fun `a person opens by identifier, and a crafted identifier can only name a profile`() {
        openings.openProfile("66f0c0ffee0000000000aaaa")
        openings.openProfile("u1/posts?x=1")

        assertThat(opened).containsExactly("route:profile/66f0c0ffee0000000000aaaa", "route:profile/u1%2Fposts%3Fx%3D1").inOrder()
    }

    @Test
    fun `a card that was shown counts an impression and opens nothing`() {
        openings.publicationShown(postId)

        assertThat(counted).containsExactly(postId)
        assertThat(opened).isEmpty()
    }
}
