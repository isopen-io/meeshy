package me.meeshy.app.navigation

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.contentcard.ContentCard
import me.meeshy.sdk.model.contentcard.ContentCardAuthor
import me.meeshy.sdk.model.contentcard.ContentCardStats
import org.junit.Test

/**
 * Les vues d'une carte ouvrent ses spectateurs sur MA publication quand la passerelle les sert (#21165, iOS
 * `ContentLinkCardViewModel.viewsOpenViewers`) : ma story ou mon humeur, tout contenu pour ADMIN et BIGBOSS, jamais la
 * publication d'un autre ni le post dont la passerelle ne sert que le nombre.
 */
class ContentCardViewersAccessTest {

    private fun card(type: PostType, owner: String = "me") = ContentCard(
        postId = "p1",
        type = type,
        author = ContentCardAuthor(id = "someone", name = "Béa", avatarUrl = null),
        text = "",
        moodEmoji = null,
        media = null,
        stats = ContentCardStats(views = 3, likes = 0, comments = 0, bookmarks = 0, isBookmarkedByMe = false),
        createdAtIso = null,
        ownerId = owner,
    )

    private fun user(id: String = "me", role: String? = "USER") = MeeshyUser(id = id, username = id, role = role)

    @Test
    fun `my story and my mood open their viewers`() {
        assertThat(ContentCardViewersAccess.opens(card(PostType.STORY), user())).isTrue()
        assertThat(ContentCardViewersAccess.opens(card(PostType.STATUS), user())).isTrue()
    }

    @Test
    fun `my post shows only its count`() {
        assertThat(ContentCardViewersAccess.opens(card(PostType.POST), user())).isFalse()
    }

    @Test
    fun `someone else's story is not a command, nor without a reader`() {
        assertThat(ContentCardViewersAccess.opens(card(PostType.STORY, owner = "other"), user())).isFalse()
        assertThat(ContentCardViewersAccess.opens(card(PostType.STORY), null)).isFalse()
    }

    @Test
    fun `an administrator opens the viewers of any content`() {
        assertThat(ContentCardViewersAccess.opens(card(PostType.REEL, owner = "other"), user(role = "ADMIN"))).isTrue()
    }
}
