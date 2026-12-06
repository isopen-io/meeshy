package me.meeshy.app.stories

import com.google.common.truth.Truth.assertThat
import java.io.File
import org.junit.Test

/**
 * Le voile du lecteur (ThumbHash flouté, puis l'affiche nette) couvre la scène tant que son fond n'a rien peint, comme
 * iOS (`StoryViewerView+Canvas`, `StoryReaderLoadingOverlay`). Une vidéo de fond n'a rien peint avant sa PREMIÈRE
 * IMAGE : avant ce lot, le voile tombait dès l'ouverture de la slide, et l'obturateur transparent d'ExoPlayer laissait
 * voir le NOIR du lecteur à chaque passage vers une story vidéo.
 */
class StoryContentVeilTest {

    private fun slide(imageUrl: String? = null, videoUrl: String? = null) = StorySlideView(
        id = "s1",
        text = "t",
        isTranslated = false,
        imageUrl = imageUrl,
        backgroundVideoUrl = videoUrl,
        accentHex = "1A1A2E",
    )

    @Test
    fun `une video de fond garde le voile jusqu'a sa premiere image`() {
        val video = slide(videoUrl = "https://cdn/v.mp4")
        assertThat(StoryContentVeil.lifted(video, imageResolved = true, videoFirstFrame = false)).isFalse()
        assertThat(StoryContentVeil.lifted(video, imageResolved = false, videoFirstFrame = true)).isTrue()
    }

    @Test
    fun `une image garde le voile jusqu'a sa resolution`() {
        val image = slide(imageUrl = "https://cdn/x.jpg")
        assertThat(StoryContentVeil.lifted(image, imageResolved = false, videoFirstFrame = false)).isFalse()
        assertThat(StoryContentVeil.lifted(image, imageResolved = true, videoFirstFrame = false)).isTrue()
    }

    @Test
    fun `un aplat ou un texte n'a jamais de voile`() {
        assertThat(StoryContentVeil.lifted(slide(), imageResolved = false, videoFirstFrame = false)).isTrue()
    }

    @Test
    fun `sous une video, le voile se tait et l'indicateur de blocage seul dit l'attente`() {
        assertThat(StoryContentVeil.spins(slide(videoUrl = "https://cdn/v.mp4"))).isFalse()
        assertThat(StoryContentVeil.spins(slide(imageUrl = "https://cdn/x.jpg"))).isTrue()
    }

    @Test
    fun `la scene du lecteur lit la premiere image de la video de fond`() {
        val scene = File("src/main/kotlin/me/meeshy/app/stories/StoryViewerReaderScene.kt").readText()
        val canvas = File("src/main/kotlin/me/meeshy/app/stories/StoryViewerCanvas.kt").readText()
        val player = File("src/main/kotlin/me/meeshy/app/stories/StoryScenePlayer.kt").readText()
        assertThat(scene).contains("StoryContentVeil.lifted(")
        assertThat(scene).contains("spinner = StoryContentVeil.spins(slide)")
        assertThat(canvas).contains("onVideoFirstFrame = onVideoFirstFrame")
        assertThat(player).contains("onFirstFrame = onVideoFirstFrame")
    }
}
