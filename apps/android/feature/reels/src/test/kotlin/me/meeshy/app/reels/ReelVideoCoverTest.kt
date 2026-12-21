package me.meeshy.app.reels

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiPostMedia
import me.meeshy.sdk.model.ReelPosterPhase
import org.junit.Test

/**
 * Ce qui tient la page vidéo d'un réel avant, pendant et après sa première image (iOS `ReelImageBackdrop`
 * sous `ReelPoster`, `ReelsPlayerView+Video.swift`) : jamais un écran noir, jamais un flash gris.
 */
class ReelVideoCoverTest {

    private fun videoReel(thumbHash: String? = null, thumbnailUrl: String? = null) = ReelBuilder.build(
        listOf(
            ApiPost(
                id = "r1",
                type = "REEL",
                media = listOf(
                    ApiPostMedia(
                        id = "m1",
                        mimeType = "video/mp4",
                        fileUrl = "https://cdn.test/r1.mp4",
                        thumbnailUrl = thumbnailUrl,
                        thumbHash = thumbHash,
                    ),
                ),
            ),
        ),
        mediaBaseUrl = null,
    ).single()

    @Test
    fun `le ThumbHash de la video voyage jusqu'au reel`() {
        assertThat(videoReel(thumbHash = "1QcSHQRnh493V4dIh4eXh1h4kJUI").posterThumbHash)
            .isEqualTo("1QcSHQRnh493V4dIh4eXh1h4kJUI")
    }

    @Test
    fun `le fond d'une video est son ThumbHash, instantane et sans flou`() {
        val reel = videoReel(thumbHash = "1QcSHQRnh493V4dIh4eXh1h4kJUI", thumbnailUrl = "https://cdn.test/r1.jpg")

        assertThat(reel.videoBackdrop).isEqualTo(ReelVideoBackdrop.ThumbHash("1QcSHQRnh493V4dIh4eXh1h4kJUI"))
    }

    @Test
    fun `sans ThumbHash le fond est le poster floute`() {
        assertThat(videoReel(thumbnailUrl = "https://cdn.test/r1.jpg").videoBackdrop)
            .isEqualTo(ReelVideoBackdrop.BlurredPoster("https://cdn.test/r1.jpg"))
    }

    @Test
    fun `sans ThumbHash ni poster il n'y a pas de fond`() {
        assertThat(videoReel().videoBackdrop).isEqualTo(ReelVideoBackdrop.None)
    }

    @Test
    fun `le poster puis la video, la premiere image efface le poster`() {
        val cover = ReelVideoCover()

        assertThat(cover.onPosterLoaded().phase(hasPoster = true)).isEqualTo(ReelPosterPhase.POSTER)
        assertThat(cover.onPosterLoaded().onFirstFrame().phase(hasPoster = true)).isEqualTo(ReelPosterPhase.VIDEO)
    }

    @Test
    fun `un lecteur libere rend le poster au lieu d'un ecran noir`() {
        val shown = ReelVideoCover().onPosterLoaded().onFirstFrame()

        assertThat(shown.onPlayerReleased().phase(hasPoster = true)).isEqualTo(ReelPosterPhase.POSTER)
    }

    @Test
    fun `un ThumbHash supprime le shimmer gris avant le poster`() {
        val waiting = ReelVideoCover()

        assertThat(waiting.showsShimmer(hasPoster = true, hasThumbHash = true)).isFalse()
        assertThat(waiting.showsShimmer(hasPoster = true, hasThumbHash = false)).isTrue()
        assertThat(waiting.onPosterLoaded().showsShimmer(hasPoster = true, hasThumbHash = false)).isFalse()
    }
}
