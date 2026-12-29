package me.meeshy.sdk.model.story

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.FeedMedia
import me.meeshy.sdk.model.FeedMediaType
import me.meeshy.sdk.model.MeeshyImageVariant
import me.meeshy.sdk.model.StoryBackgroundTransform
import me.meeshy.sdk.model.StoryEffects
import me.meeshy.sdk.model.StoryItem
import me.meeshy.sdk.model.StoryMediaCrop
import me.meeshy.sdk.model.StoryMediaObject
import me.meeshy.sdk.model.StorySticker
import org.junit.Test

/** #26656 — une story choisit UNE adresse par image, la même pour tous ceux qui la lisent. */
class StoryScreenImagesTest {

    private fun variant(width: Int) = MeeshyImageVariant(width, width * 16 / 9, "https://c/a-$width.webp", 1)

    private fun photo(width: Int = 2250, height: Int = 4000, widths: List<Int> = listOf(640, 1080)) = FeedMedia(
        id = "a", type = FeedMediaType.IMAGE, url = ORIGINAL, width = width, height = height, imageVariants = widths.map(::variant),
    )

    private fun story(piece: FeedMedia = photo(), effects: StoryEffects? = null) = StoryItem(id = "s", media = listOf(piece), storyEffects = effects)

    private fun background(scale: Double = 1.0, mediaURL: String? = null, crop: StoryMediaCrop? = null) =
        StoryMediaObject(id = "o", postMediaId = "a", mediaURL = mediaURL, scale = scale, crop = crop, isBackground = true)

    private fun addressOf(story: StoryItem, screen: Int = 1080) = story.sizedForScreen(screen).media.single().url

    @Test
    fun `une photo de galerie prend la variante qui couvre l ecran`() {
        assertThat(addressOf(story(), screen = 1080)).isEqualTo("https://c/a-1080.webp")
        assertThat(addressOf(story(), screen = 640)).isEqualTo("https://c/a-640.webp")
    }

    @Test
    fun `une image a la taille de l ecran garde son original`() {
        assertThat(addressOf(story(photo(1080, 1920, listOf(640))))).isEqualTo(ORIGINAL)
    }

    @Test
    fun `un ecran plus large que les variantes ou inconnu garde l original`() {
        assertThat(addressOf(story(), screen = 1440)).isEqualTo(ORIGINAL)
        assertThat(addressOf(story(), screen = 0)).isEqualTo(ORIGINAL)
    }

    @Test
    fun `une photo couchee qui remplit la scene demande sa pleine largeur`() {
        val landscape = photo(width = 4000, height = 2250)
        assertThat(addressOf(story(landscape), screen = 1080)).isEqualTo(ORIGINAL)
        val fitted = StoryEffects(backgroundTransform = StoryBackgroundTransform(videoFitMode = "fit"))
        assertThat(addressOf(story(landscape, fitted), screen = 1080)).isEqualTo("https://c/a-1080.webp")
    }

    @Test
    fun `un fond agrandi ou recadre garde l original`() {
        assertThat(addressOf(story(effects = StoryEffects(mediaObjects = listOf(background(scale = 1.5)))))).isEqualTo(ORIGINAL)
        val cropped = background(crop = StoryMediaCrop(0.25, 0.25, 0.5, 0.5))
        assertThat(addressOf(story(effects = StoryEffects(mediaObjects = listOf(cropped))))).isEqualTo(ORIGINAL)
    }

    @Test
    fun `l objet qui porte la meme adresse suit la piece`() {
        val sized = story(effects = StoryEffects(mediaObjects = listOf(background(mediaURL = ORIGINAL)))).sizedForScreen(1080)
        assertThat(sized.storyEffects?.mediaObjects?.single()?.mediaURL).isEqualTo("https://c/a-1080.webp")
        assertThat(sized.preloadMedia().map { it.url }).containsExactly("https://c/a-1080.webp")
    }

    @Test
    fun `une piece adressee autrement ou portee par un sticker garde son original`() {
        val elsewhere = StoryEffects(mediaObjects = listOf(background(mediaURL = "https://c/autre.jpg")))
        assertThat(addressOf(story(effects = elsewhere))).isEqualTo(ORIGINAL)
        val sticker = StoryEffects(stickerObjects = listOf(StorySticker(id = "st", postMediaId = "a")))
        assertThat(addressOf(story(effects = sticker))).isEqualTo(ORIGINAL)
    }

    @Test
    fun `un media pose prend la variante de son cadre`() {
        val placed = StoryEffects(mediaObjects = listOf(background().copy(isBackground = false)))
        assertThat(addressOf(story(effects = placed), screen = 720)).isEqualTo("https://c/a-640.webp")
    }

    @Test
    fun `une video et une source sans mesure ne changent pas`() {
        assertThat(addressOf(story(photo().copy(type = FeedMediaType.VIDEO)))).isEqualTo(ORIGINAL)
        assertThat(addressOf(story(photo().copy(width = null)))).isEqualTo(ORIGINAL)
    }

    private companion object {
        const val ORIGINAL = "https://c/a.jpg"
    }
}
