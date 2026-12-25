package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #22821 (miroir de `KeepingPermission*Tests`, iOS) — qui voit la coche, et quand le RENDU d'une œuvre se garde chez un autre. */
class PublicationKeepingPermissionTest {
    private fun post(effects: StoryEffects? = StoryEffects(), allows: Boolean = true, repostOf: ApiRepostOf? = null, repostOfId: String? = null, copies: Boolean = false, media: List<ApiPostMedia>? = null) =
        ApiPost(id = "p", author = ApiAuthor(id = "auteur"), storyEffects = effects, allowKeeping = allows, repostOf = repostOf, repostOfId = repostOfId, copiesEphemeralSource = copies, media = media)

    private fun source(allows: Boolean = true, effects: StoryEffects? = StoryEffects(), original: String? = null, copies: Boolean = false) =
        ApiRepostOf(id = "r", type = "POST", author = ApiAuthor(id = "source"), storyEffects = effects, allowKeeping = allows, originalRepostOfId = original, copiesEphemeralSource = copies)

    @Test
    fun `the check is the author's, on a composed work of their own`() {
        assertThat(PublicationKeepingPermission.isOffered(post(), "auteur")).isTrue()
        assertThat(PublicationKeepingPermission.isOffered(post(), "lecteur")).isFalse()
        assertThat(PublicationKeepingPermission.isOffered(post(), null)).isFalse()
        assertThat(PublicationKeepingPermission.isOffered(post(effects = null), "auteur")).isFalse()
        assertThat(PublicationKeepingPermission.isOffered(post(repostOf = source()), "auteur")).isFalse()
        assertThat(PublicationKeepingPermission.isOffered(post(repostOfId = "r"), "auteur")).isFalse()
        assertThat(PublicationKeepingPermission.isOffered(post(copies = true), "auteur")).isFalse()
    }

    @Test
    fun `an absent permission is a refusal`() {
        assertThat(ApiPost(id = "p").allowKeeping).isFalse()
        assertThat(ApiRepostOf(id = "r").allowKeeping).isFalse()
        assertThat(post(allows = false).renderedKeepWork).isNull()
    }

    @Test
    fun `the work is the publication itself, or the source of a bare repost under the source's permission`() {
        assertThat(post().renderedKeepWork?.id).isEqualTo("p")
        assertThat(post(effects = null).renderedKeepWork).isNull()

        val bare = post(effects = null, allows = false, repostOf = source()).renderedKeepWork!!
        assertThat(bare.id).isEqualTo("r")
        assertThat(bare.author?.id).isEqualTo("source")
        assertThat(bare.repostOf).isNull()

        assertThat(post(effects = null, allows = true, repostOf = source(allows = false)).renderedKeepWork).isNull()
        assertThat(post(effects = StoryEffects(), repostOf = source()).renderedKeepWork).isNull()
        assertThat(post(effects = null, repostOf = source(), media = listOf(ApiPostMedia(id = "m"))).renderedKeepWork).isNull()
        assertThat(post(effects = null, repostOf = source(original = "o")).renderedKeepWork).isNull()
        assertThat(post(effects = null, repostOf = source(copies = true)).renderedKeepWork).isNull()
        assertThat(post(copies = true).renderedKeepWork).isNull()
        assertThat(post(repostOfId = "r").renderedKeepWork).isNull()
    }

    @Test
    fun `a story follows its own permission, a reposted one follows its source's`() {
        assertThat(PublicationKeepingPermission.allowsRendered(StoryItem(id = "s"))).isFalse()
        assertThat(PublicationKeepingPermission.allowsRendered(StoryItem(id = "s", allowKeeping = true))).isTrue()
        assertThat(PublicationKeepingPermission.allowsRendered(StoryItem(id = "s", allowKeeping = true, copiesAnotherOnesWork = true))).isFalse()
        assertThat(PublicationKeepingPermission.allowsRendered(StoryItem(id = "s", allowKeeping = true, originalRepostOfId = "o"))).isFalse()

        val reposted = StoryItem(id = "s", repostOfId = "r", originalRepostOfId = "r", allowKeeping = true)
        assertThat(PublicationKeepingPermission.allowsRendered(reposted)).isFalse()
        assertThat(PublicationKeepingPermission.allowsRendered(reposted.copy(sourceAllowKeeping = true))).isTrue()
        assertThat(PublicationKeepingPermission.allowsRendered(reposted.copy(sourceAllowKeeping = true, originalRepostOfId = "o"))).isFalse()
    }

    @Test
    fun `the check of a story is its author's, never a repost's`() {
        assertThat(PublicationKeepingPermission.isOffered(StoryItem(id = "s"), isOwnStory = true)).isTrue()
        assertThat(PublicationKeepingPermission.isOffered(StoryItem(id = "s"), isOwnStory = false)).isFalse()
        assertThat(PublicationKeepingPermission.isOffered(StoryItem(id = "s", repostOfId = "r"), isOwnStory = true)).isFalse()
        assertThat(PublicationKeepingPermission.isOffered(StoryItem(id = "s", copiesAnotherOnesWork = true), isOwnStory = true)).isFalse()
    }
}
