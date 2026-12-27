package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #22821 (miroir de `KeepingPermissionChoiceTests`, iOS) — qui verrait la coche, fermée depuis que seul le lien se garde (#26059). */
class PublicationKeepingPermissionTest {
    private fun post(effects: StoryEffects? = StoryEffects(), repostOf: ApiRepostOf? = null, repostOfId: String? = null, copies: Boolean = false) =
        ApiPost(id = "p", author = ApiAuthor(id = "auteur"), storyEffects = effects, repostOf = repostOf, repostOfId = repostOfId, copiesEphemeralSource = copies)

    @Test
    fun `nobody sees the check while only the link is kept`() {
        assertThat(PublicationKeepingPermission.isOffered(post(), "auteur")).isFalse()
        assertThat(PublicationKeepingPermission.isOffered(StoryItem(id = "s"), isOwnStory = true)).isFalse()
    }

    @Test
    fun `the check is the author's, on a composed work of their own`() {
        fun offered(post: ApiPost, viewer: String?) = PublicationKeepingPermission.isOffered(post, viewer, isServed = true)
        assertThat(offered(post(), "auteur")).isTrue()
        assertThat(offered(post(), "lecteur")).isFalse()
        assertThat(offered(post(), null)).isFalse()
        assertThat(offered(post(effects = null), "auteur")).isFalse()
        assertThat(offered(post(repostOf = ApiRepostOf(id = "r", type = "POST")), "auteur")).isFalse()
        assertThat(offered(post(repostOfId = "r"), "auteur")).isFalse()
        assertThat(offered(post(copies = true), "auteur")).isFalse()
    }

    @Test
    fun `an absent permission is a refusal`() {
        assertThat(ApiPost(id = "p").allowKeeping).isFalse()
        assertThat(ApiRepostOf(id = "r").allowKeeping).isFalse()
    }

    @Test
    fun `the check of a story is its author's, never a repost's`() {
        fun offered(story: StoryItem, own: Boolean) = PublicationKeepingPermission.isOffered(story, own, isServed = true)
        assertThat(offered(StoryItem(id = "s"), own = true)).isTrue()
        assertThat(offered(StoryItem(id = "s"), own = false)).isFalse()
        assertThat(offered(StoryItem(id = "s", repostOfId = "r"), own = true)).isFalse()
        assertThat(offered(StoryItem(id = "s", copiesAnotherOnesWork = true), own = true)).isFalse()
    }
}
