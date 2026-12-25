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

    /** Relue juste avant de garder : l'affichage peut venir d'un cache que l'auteur a contredit depuis. */
    @Test
    fun `a post read again keeps its rendering only while the same work is still allowed`() {
        val keep = post().renderedKeep!!
        assertThat(keep.postId).isEqualTo("p")
        assertThat(keep.isPermittedBy(post())).isTrue()
        assertThat(keep.isPermittedBy(post(allows = false))).isFalse()
        assertThat(keep.isPermittedBy(post(copies = true))).isFalse()
        assertThat(keep.isPermittedBy(post(repostOfId = "r"))).isFalse()

        val bare = post(effects = null, allows = false, repostOf = source()).renderedKeep!!
        assertThat(bare.postId).isEqualTo("p")
        assertThat(bare.isPermittedBy(post(effects = null, allows = false, repostOf = source()))).isTrue()
        assertThat(bare.isPermittedBy(post(effects = null, allows = true, repostOf = source(allows = false)))).isFalse()
        assertThat(bare.isPermittedBy(post())).isFalse()
        assertThat(post(allows = false).renderedKeep).isNull()
    }

    @Test
    fun `a story read again follows what the server serves now, not what was on screen`() {
        val own = RenderedKeepWork.Story(StoryItem(id = "p", allowKeeping = true))
        assertThat(own.postId).isEqualTo("p")
        assertThat(own.isPermittedBy(post())).isTrue()
        assertThat(own.isPermittedBy(post(allows = false))).isFalse()
        assertThat(own.isPermittedBy(post(copies = true))).isFalse()

        val reposted = RenderedKeepWork.Story(StoryItem(id = "p", repostOfId = "r", originalRepostOfId = "r", sourceAllowKeeping = true))
        assertThat(reposted.isPermittedBy(post(effects = null, allows = false, repostOf = source()))).isTrue()
        assertThat(reposted.isPermittedBy(post(repostOf = source(allows = false)))).isFalse()
        assertThat(reposted.isPermittedBy(post(repostOf = source(copies = true)))).isFalse()
        assertThat(reposted.isPermittedBy(post(repostOfId = "r"))).isFalse()
    }

    @Test
    fun `a publication other than the one asked for permits nothing`() {
        assertThat(post().renderedKeep!!.isPermittedBy(post().copy(id = "autre"))).isFalse()
        assertThat(RenderedKeepWork.Story(StoryItem(id = "s", allowKeeping = true)).isPermittedBy(post())).isFalse()
    }
}
