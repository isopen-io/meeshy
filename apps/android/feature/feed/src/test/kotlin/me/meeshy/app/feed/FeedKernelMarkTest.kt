package me.meeshy.app.feed

import com.google.common.truth.Truth.assertThat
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

/** #26059 — au menu et au plein écran, une publication se garde par son lien ; un média de commentaire n'offre rien. */
class FeedKernelMarkTest {
    private class Prefs(
        override val systemLanguage: String? = "fr",
        override val regionalLanguage: String? = null,
        override val customDestinationLanguage: String? = null,
        override val deviceLocale: String? = null,
    ) : LanguageResolver.ContentLanguagePreferences

    private val medias = listOf(ApiPostMedia(id = "a", mimeType = "image/jpeg", fileUrl = "/f/a.jpg"), ApiPostMedia(id = "b", mimeType = "video/mp4", fileUrl = "/f/b.mp4"))

    private fun build(post: ApiPost) = FeedPostBuilder.build(post, Prefs(), "https://gate.test", currentUserId = "lecteur")

    private fun post(effects: StoryEffects? = null, media: List<ApiPostMedia> = medias, repostOf: ApiRepostOf? = null) =
        ApiPost(id = "p1", type = "POST", content = "Bonjour", author = ApiAuthor(id = "auteur", username = "awa"), media = media, storyEffects = effects, repostOf = repostOf)

    private fun page(id: String?, url: String = "https://gate.test/c.jpg") = GalleryPage(
        id = id ?: "comment", kind = GalleryPageKind.IMAGE, url = url, thumbnailUrl = null, caption = null, alt = null,
        attribution = GalleryAttribution(name = null, avatarUrl = null, createdAtIso = null), postMediaId = id,
    )

    @Test
    fun `a text, a photo and the scene of another are kept the same way, by their link`() {
        listOf(post(media = emptyList()), post(), post(effects = StoryEffects())).forEach { kept ->
            val mark = build(kept).kernelMark!!
            assertThat(mark.id to mark.type).isEqualTo("p1" to "POST")
            assertThat(mark.name to mark.excerpt).isEqualTo("awa" to "Bonjour")
        }
    }

    @Test
    fun `every page of a publication keeps the publication, a comment media keeps nothing`() {
        val gallery = FeedMediaGallery.ofVisuals(build(post()), 1)
        assertThat(gallery.kernelMarkOf(page("a"))!!.id).isEqualTo("p1")
        assertThat(gallery.kernelMarkOf(page("b"))!!.id).isEqualTo("p1")
        assertThat(gallery.kernelMarkOf(page(id = null, url = "https://gate.test/f/a.jpg"))!!.id).isEqualTo("p1")
        assertThat(gallery.kernelMarkOf(page(id = null))).isNull()
    }

    @Test
    fun `the gallery of a quoted post keeps the quoted post, an expired one keeps nothing`() {
        val quoted = ApiRepostOf(id = "r1", type = "POST", content = "Cité", author = ApiAuthor(id = "source", username = "ben"), media = medias)
        val embed = build(post(media = emptyList(), repostOf = quoted)).repostEmbed!!
        assertThat(FeedMediaGallery.ofQuotedVisuals(embed, 0).kernelMarkOf(page("a"))!!.id).isEqualTo("r1")
        val gone = build(post(media = emptyList(), repostOf = quoted.copy(expiresAt = "2020-01-01T00:00:00.000Z")))
        assertThat(gone.repostEmbed!!.kernelMark).isNull()
        assertThat(gone.kernelMark!!.id).isEqualTo("p1")
    }
}
