package me.meeshy.app.reels

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiPostMedia
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.translation.AutomaticTranslationRule
import org.junit.Rule
import org.junit.Test

class ReelBuilderTest {

    @get:Rule
    val automaticTranslation = AutomaticTranslationRule()

    private fun videoPost(
        id: String,
        isBookmarkedByMe: Boolean? = null,
        bookmarkCount: Int? = null,
        type: String? = "REEL",
    ) = ApiPost(
        id = id,
        type = type,
        isBookmarkedByMe = isBookmarkedByMe,
        bookmarkCount = bookmarkCount,
        media = listOf(ApiPostMedia(id = "m-$id", mimeType = "video/mp4", fileUrl = "https://cdn.test/$id.mp4")),
    )

    // MARK: - build: bookmark projection

    @Test
    fun `build carries the viewer's own bookmark state and count`() {
        val reels = ReelBuilder.build(
            listOf(videoPost("r1", isBookmarkedByMe = true, bookmarkCount = 5)),
            mediaBaseUrl = null,
        )

        assertThat(reels.single().isBookmarked).isTrue()
        assertThat(reels.single().bookmarkCount).isEqualTo(5)
    }

    @Test
    fun `build defaults an absent bookmark state to unbookmarked with a zero count`() {
        val reels = ReelBuilder.build(listOf(videoPost("r1")), mediaBaseUrl = null)

        assertThat(reels.single().isBookmarked).isFalse()
        assertThat(reels.single().bookmarkCount).isEqualTo(0)
    }

    // MARK: - build: REEL-only membership

    @Test
    fun `build keeps only posts typed REEL, even when an ordinary POST carries a video`() {
        val reels = ReelBuilder.build(
            listOf(
                videoPost("reel-1", type = "REEL"),
                videoPost("post-with-video", type = "POST"),
            ),
            mediaBaseUrl = null,
        )

        assertThat(reels.map { it.id }).containsExactly("reel-1")
    }

    @Test
    fun `build drops a video post with no type at all`() {
        val reels = ReelBuilder.build(listOf(videoPost("untyped", type = null)), mediaBaseUrl = null)

        assertThat(reels).isEmpty()
    }

    @Test
    fun `build matches the REEL type case-insensitively`() {
        val reels = ReelBuilder.build(listOf(videoPost("r1", type = "reel")), mediaBaseUrl = null)

        assertThat(reels.map { it.id }).containsExactly("r1")
    }

    // MARK: - withSeedFirst

    @Test
    fun `withSeedFirst moves the seed reel to the front`() {
        val reels = ReelBuilder.build(listOf(videoPost("r1"), videoPost("r2"), videoPost("r3")), mediaBaseUrl = null)

        val seeded = ReelBuilder.withSeedFirst(reels, "r3")

        assertThat(seeded.map { it.id }).containsExactly("r3", "r1", "r2").inOrder()
    }

    @Test
    fun `withSeedFirst leaves the list untouched when the seed is already first`() {
        val reels = ReelBuilder.build(listOf(videoPost("r1"), videoPost("r2")), mediaBaseUrl = null)

        val seeded = ReelBuilder.withSeedFirst(reels, "r1")

        assertThat(seeded).isEqualTo(reels)
    }

    @Test
    fun `withSeedFirst leaves the list untouched when the seed is absent`() {
        val reels = ReelBuilder.build(listOf(videoPost("r1"), videoPost("r2")), mediaBaseUrl = null)

        val seeded = ReelBuilder.withSeedFirst(reels, "not-in-thread")

        assertThat(seeded).isEqualTo(reels)
    }

    @Test
    fun `withSeedFirst leaves the list untouched when the seed is blank or null`() {
        val reels = ReelBuilder.build(listOf(videoPost("r1"), videoPost("r2")), mediaBaseUrl = null)

        assertThat(ReelBuilder.withSeedFirst(reels, null)).isEqualTo(reels)
        assertThat(ReelBuilder.withSeedFirst(reels, "")).isEqualTo(reels)
    }

    // MARK: - build: Prisme of the caption, author identity

    private fun captioned() = videoPost("r1").copy(
        content = "Hello everyone",
        originalLanguage = "en",
        translations = mapOf(
            "es" to me.meeshy.sdk.model.ApiPostTranslationEntry(text = "Hola a todos"),
            "fr" to me.meeshy.sdk.model.ApiPostTranslationEntry(text = "Bonjour à tous"),
        ),
        author = me.meeshy.sdk.model.ApiAuthor(id = "u9", username = "amina", displayName = "Amina", avatar = "avatars/u9.jpg"),
    )

    @Test
    fun `the caption is served in the reader's language, descending the prism past an absent first rank`() {
        val reader = me.meeshy.sdk.model.MeeshyUser(id = "me", username = "me", systemLanguage = "de", regionalLanguage = "fr")

        val reel = ReelBuilder.build(listOf(captioned()), mediaBaseUrl = null, preferences = reader).single()

        assertThat(reel.caption).isEqualTo("Bonjour à tous")
    }

    @Test
    fun `a caption already in the reader's language stays the original`() {
        val reader = me.meeshy.sdk.model.MeeshyUser(id = "me", username = "me", systemLanguage = "en")

        val reel = ReelBuilder.build(listOf(captioned()), mediaBaseUrl = null, preferences = reader).single()

        assertThat(reel.caption).isEqualTo("Hello everyone")
    }

    @Test
    fun `the author's id travels with the reel so the header opens the profile`() {
        val reel = ReelBuilder.build(listOf(captioned()), mediaBaseUrl = "https://gate.test").single()

        assertThat(reel.authorId).isEqualTo("u9")
        assertThat(reel.authorAvatarUrl).isNotNull()
    }

    private fun mediaPost(id: String, vararg mimes: String, type: String? = "REEL") = ApiPost(
        id = id,
        type = type,
        media = mimes.mapIndexed { i, m ->
            ApiPostMedia(id = "m$i-$id", mimeType = m, fileUrl = "https://cdn.test/$id-$i")
        },
    )

    @Test
    fun `build admits video, images, audio and image-with-audio reels with their layout`() {
        val reels = ReelBuilder.build(
            listOf(
                mediaPost("v", "video/mp4"),
                mediaPost("i", "image/jpeg", "image/png"),
                mediaPost("a", "audio/mpeg"),
                mediaPost("ia", "image/jpeg", "audio/mpeg"),
            ),
            mediaBaseUrl = null,
        )

        assertThat(reels.map { it.id }).containsExactly("v", "i", "a", "ia").inOrder()
        assertThat(reels[0].layout).isInstanceOf(me.meeshy.sdk.model.ReelMediaLayout.Video::class.java)
        assertThat(reels[1].layout).isInstanceOf(me.meeshy.sdk.model.ReelMediaLayout.Images::class.java)
        assertThat(reels[1].imageUrls).hasSize(2)
        assertThat(reels[1].videoUrl).isNull()
        assertThat(reels[2].audioUrl).isEqualTo("https://cdn.test/a-0")
        assertThat(reels[3].layout).isInstanceOf(me.meeshy.sdk.model.ReelMediaLayout.ImagesWithAudio::class.java)
    }

    private fun servedPhoto(imageVariants: String): ReelPresentation = ReelBuilder.build(
        listOf(
            ApiPost(
                id = "p",
                type = "REEL",
                media = listOf(
                    MeeshyApi.json.decodeFromString<ApiPostMedia>(
                        """{"id":"m0","mimeType":"image/jpeg","fileUrl":"https://cdn.test/original.jpg","width":4000,"height":3000,$imageVariants"order":0}""",
                    ),
                ),
            ),
        ),
        mediaBaseUrl = "https://cdn.test",
    ).single()

    @Test
    fun `a photo of a reel loads the variant that covers the page, and without variants its original`() {
        val sized = servedPhoto(""""imageVariants":[{"width":1080,"height":810,"url":"https://cdn.test/1080.webp","size":120000}],""")
        val original = "https://cdn.test/original.jpg"

        assertThat(sized.imageUrls).containsExactly(original)
        assertThat(sized.photo(original).copy(targetWidthPx = 1080).url).isEqualTo("https://cdn.test/1080.webp")
        assertThat(sized.photo(original).copy(targetWidthPx = 1440).url).isEqualTo(original)
        assertThat(servedPhoto("").photo(original).copy(targetWidthPx = 1080).url).isEqualTo(original)
        assertThat(servedPhoto("\"imageVariants\":null,").photo(original).copy(targetWidthPx = 1080).url).isEqualTo(original)
    }

    @Test
    fun `the neighbour of a photo reel prepares the address its page will show, never its thumbnail nor its original`() {
        val variants = """"imageVariants":[{"width":640,"height":480,"url":"https://cdn.test/640.webp","size":42000},{"width":1080,"height":810,"url":"https://cdn.test/1080.webp","size":120000}],"thumbnailUrl":"https://cdn.test/thumb.jpg","""

        val prepared = servedPhoto(variants).prepTarget(pageWidthPx = 1080)

        assertThat(prepared.photo?.url).isEqualTo("https://cdn.test/1080.webp")
        assertThat(prepared.posterUrl).isNull()
        assertThat(servedPhoto("").prepTarget(pageWidthPx = 1080).photo?.url).isEqualTo("https://cdn.test/original.jpg")
    }

    @Test
    fun `the neighbour of a video reel prepares its poster and its file, and no photo`() {
        val video = mediaPost("v", "video/mp4").let { post ->
            post.copy(media = post.media.orEmpty().map { it.copy(thumbnailUrl = "https://cdn.test/poster.jpg") })
        }

        val prepared = ReelBuilder.build(listOf(video), mediaBaseUrl = null).single().prepTarget(pageWidthPx = 1080)

        assertThat(prepared.videoUrl).isEqualTo("https://cdn.test/v-0")
        assertThat(prepared.posterUrl).isEqualTo("https://cdn.test/poster.jpg")
        assertThat(prepared.photo).isNull()
    }

    @Test
    fun `build drops a non-REEL post whatever its media`() {
        val reels = ReelBuilder.build(listOf(mediaPost("p", "image/jpeg", type = "POST")), mediaBaseUrl = null)

        assertThat(reels).isEmpty()
    }
}

class ReelCommentPresentationTest {

    @get:Rule
    val automaticTranslation = AutomaticTranslationRule(java.util.Locale.JAPANESE)
    private class Prefs(override val systemLanguage: String?) : me.meeshy.sdk.lang.LanguageResolver.ContentLanguagePreferences {
        override val regionalLanguage: String? = null
        override val customDestinationLanguage: String? = null
    }

    private val audioReel = ApiPost(
        id = "r",
        type = "REEL",
        media = listOf(
            ApiPostMedia(
                id = "a",
                mimeType = "audio/mpeg",
                fileUrl = "https://cdn.test/o.mp3",
                transcription = me.meeshy.sdk.model.ApiAttachmentTranscription(language = "en"),
                translations = mapOf("fr" to me.meeshy.sdk.model.ApiAttachmentTranslation(url = "https://cdn.test/fr.mp3")),
            ),
        ),
    )

    @Test
    fun `un reel audio joue la piste du prisme du lecteur`() {
        val reel = ReelBuilder.build(listOf(audioReel), null, Prefs("fr")).single()
        assertThat(reel.audioUrl).isEqualTo("https://cdn.test/fr.mp3")
    }

    @Test
    fun `sans piste dans sa langue le reel joue l'original`() {
        val reel = ReelBuilder.build(listOf(audioReel), null, Prefs("de")).single()
        assertThat(reel.audioUrl).isEqualTo("https://cdn.test/o.mp3")
    }
}
