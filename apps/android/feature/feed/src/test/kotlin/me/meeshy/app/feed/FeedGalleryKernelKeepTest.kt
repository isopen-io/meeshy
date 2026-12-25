package me.meeshy.app.feed

import com.google.common.truth.Truth.assertThat
import me.meeshy.core.kernel.keep.KernelKeepSource
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.ApiAuthor
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiPostMedia
import me.meeshy.sdk.model.ApiRepostOf
import me.meeshy.sdk.model.GalleryAttribution
import me.meeshy.sdk.model.GalleryPage
import me.meeshy.sdk.model.GalleryPageKind
import me.meeshy.sdk.model.StoryEffects
import org.junit.Test

/** #24654 — le verbe du Kernel au plein écran d'une publication, d'une citation et d'un commentaire, sous chaque protection. */
class FeedGalleryKernelKeepTest {
    private class Prefs(
        override val systemLanguage: String? = "fr",
        override val regionalLanguage: String? = null,
        override val customDestinationLanguage: String? = null,
        override val deviceLocale: String? = null,
    ) : LanguageResolver.ContentLanguagePreferences

    private val medias = listOf(
        ApiPostMedia(id = "a", mimeType = "image/jpeg", fileUrl = "/f/a.jpg", originalName = "plage.jpg"),
        ApiPostMedia(id = "b", mimeType = "video/mp4", fileUrl = "/f/b.mp4"),
    )

    private fun build(post: ApiPost, viewer: String = "lecteur") = FeedPostBuilder.build(post, Prefs(), "https://gate.test", currentUserId = viewer)

    private fun post(effects: StoryEffects? = null, media: List<ApiPostMedia> = medias, repostOf: ApiRepostOf? = null) =
        ApiPost(id = "p1", type = "POST", content = "x", author = ApiAuthor(id = "auteur"), media = media, storyEffects = effects, repostOf = repostOf)

    private fun page(id: String?, url: String = "https://gate.test/c.jpg", kind: GalleryPageKind = GalleryPageKind.IMAGE) = GalleryPage(
        id = id ?: "comment", kind = kind, url = url, thumbnailUrl = null, caption = null, alt = null,
        attribution = GalleryAttribution(name = null, avatarUrl = null, createdAtIso = null), postMediaId = id,
    )

    @Test
    fun `a page of a plain publication asks for its own file, resolved and named`() {
        val request = FeedGalleryKernelKeep.request(FeedMediaGallery.ofVisuals(build(post()), 0), page("a"))!!
        assertThat(request.url).isEqualTo("https://gate.test/f/a.jpg")
        assertThat(request.name).isEqualTo("plage.jpg")
        assertThat(request.source).isEqualTo(KernelKeepSource.PUBLICATION)
    }

    @Test
    fun `the scene of another shown as pages offers nothing, its author keeps it`() {
        val scene = post(effects = StoryEffects())
        assertThat(FeedGalleryKernelKeep.request(FeedMediaGallery.ofVisuals(build(scene), 0), page("a"))).isNull()
        assertThat(FeedGalleryKernelKeep.request(FeedMediaGallery.ofVisuals(build(scene, viewer = "auteur"), 0), page("a"))).isNotNull()
        assertThat(build(scene).kernelKeep).isNull()
    }

    @Test
    fun `a quoted scene is closed, a quoted plain post is kept`() {
        fun quoted(effects: StoryEffects?) = build(
            post(media = emptyList(), repostOf = ApiRepostOf(id = "r1", type = "POST", author = ApiAuthor(id = "source"), media = medias, storyEffects = effects)),
        ).repostEmbed!!
        assertThat(quoted(StoryEffects()).kernelKeep).isNull()
        assertThat(quoted(null).kernelKeep!!.whole.map { it.id }).containsExactly("a", "b").inOrder()
    }

    @Test
    fun `an expired source shows nothing, so the menu of its repost keeps nothing`() {
        val gone = ApiRepostOf(id = "r1", type = "POST", author = ApiAuthor(id = "source"), media = medias, expiresAt = "2020-01-01T00:00:00.000Z")
        val card = build(post(media = emptyList(), repostOf = gone))
        assertThat(card.kernelKeep).isNull()
        assertThat(card.repostEmbed!!.kernelKeep).isNull()
    }

    @Test
    fun `a comment media is a plain file, a scene page never leaves`() {
        val gallery = FeedMediaGallery.ofVisuals(build(post(effects = StoryEffects())), 0)
        assertThat(FeedGalleryKernelKeep.request(gallery, page(id = null))!!.mimeType).isEqualTo("image/*")
        assertThat(FeedGalleryKernelKeep.request(gallery, page(id = null, kind = GalleryPageKind.SCENE))).isNull()
        val piece = CommentMediaPreview(id = "m", thumbnailUrl = null, isVideo = true, url = "https://cdn.test/m.mp4", durationMillis = 4000)
        assertThat(FeedGalleryKernelKeep.request(piece)!!.durationMs).isEqualTo(4000L)
        assertThat(FeedGalleryKernelKeep.request(piece.copy(url = null))).isNull()
        assertThat(FeedGalleryKernelKeep.request(piece.copy(url = "file:///tmp/m"))).isNull()
    }
}
