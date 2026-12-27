package me.meeshy.app.feed

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiPostMedia
import me.meeshy.sdk.model.MeeshyImageVariant
import org.junit.Test

/** #26656 — la carte charge la variante qui couvre sa largeur ; l'original reste l'adresse du plein écran et de l'enregistrement. */
class FeedCardImageTest {

    private fun variant(width: Int) = MeeshyImageVariant(width = width, height = width, url = "u/$width.webp", size = 1)

    private fun photo(width: Int?, vararg variants: Int) = FeedMediaMapper.map(
        listOf(ApiPostMedia(id = "m", mimeType = "image/jpeg", fileUrl = "u/original.jpg", thumbnailUrl = "u/thumb.jpg", width = width, height = width, imageVariants = variants.map(::variant))),
        preferredLanguages = emptyList(),
        mediaBaseUrl = "https://cdn.test",
    ).single()

    @Test
    fun `the smallest variant that covers the card is the one loaded, the original address is kept`() {
        val photo = photo(3000, 640, 1080)

        assertThat(photo.cardUrl(600)).endsWith("/640.webp")
        assertThat(photo.cardUrl(1080)).endsWith("/1080.webp")
        assertThat(photo.url).endsWith("/original.jpg")
    }

    @Test
    fun `a variant address is resolved like the original one`() {
        assertThat(photo(3000, 1080).cardUrl(1080)).startsWith("https://cdn.test/")
    }

    @Test
    fun `a card wider than every variant loads the original`() {
        assertThat(photo(3000, 640, 1080).cardUrl(2560)).endsWith("/original.jpg")
        assertThat(photo(null, 640, 1080).cardUrl(2560)).endsWith("/original.jpg")
    }

    @Test
    fun `without variants or without a known width the original is loaded`() {
        assertThat(photo(3000).cardUrl(1080)).endsWith("/original.jpg")
        assertThat(photo(3000, 640).cardUrl(0)).endsWith("/original.jpg")
    }

    @Test
    fun `a photo reel is covered by the same address as its card`() {
        val photo = photo(3000, 640, 1080)
        val cover = ReelCoverResolver.resolve(listOf(photo)) { null } as ReelCover.Poster

        assertThat(cover.cardUrl(1080)).isEqualTo(photo.cardUrl(1080))
    }
}
