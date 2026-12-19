package me.meeshy.app.navigation

import com.google.common.truth.Truth.assertThat
import io.mockk.mockk
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import me.meeshy.sdk.linkcard.ContentCardService
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.contentcard.ContentCard
import me.meeshy.sdk.model.contentcard.ContentCardAuthor
import me.meeshy.sdk.model.contentcard.ContentCardStats
import org.junit.Test

/** L'hôte des cartes de l'application ne montre le nombre de vues qu'à l'auteur du contenu lié (#24747). */
class ContentCardViewsShownToAuthorTest {

    private val card = ContentCard(
        postId = "p1",
        type = PostType.REEL,
        author = ContentCardAuthor(id = "owner", name = "Béa", avatarUrl = null),
        text = "",
        moodEmoji = null,
        media = null,
        stats = ContentCardStats(views = 3, likes = 1, comments = 0, bookmarks = 0, isBookmarkedByMe = false),
        createdAtIso = null,
        ownerId = "owner",
    )

    private fun cards(viewer: MeeshyUser?) = AppContentLinkCards(
        service = mockk<ContentCardService>(relaxed = true),
        appNavigator = null,
        scope = CoroutineScope(Dispatchers.Unconfined),
        viewer = { viewer },
    )

    @Test
    fun `the author of the linked content sees its view count`() {
        assertThat(cards(MeeshyUser(id = "owner", username = "bea")).showsViews(card)).isTrue()
    }

    @Test
    fun `anyone else, an administrator included, does not`() {
        assertThat(cards(MeeshyUser(id = "other", username = "x")).showsViews(card)).isFalse()
        assertThat(cards(MeeshyUser(id = "boss", username = "b", role = "BIGBOSS")).showsViews(card)).isFalse()
        assertThat(cards(null).showsViews(card)).isFalse()
    }
}
