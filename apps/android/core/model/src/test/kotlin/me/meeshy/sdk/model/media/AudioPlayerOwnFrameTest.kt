package me.meeshy.sdk.model.media

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Le lecteur audio d'un message n'a pas de cadre à lui (directive porteur du 2026-12-05, #21856). */
class AudioPlayerOwnFrameTest {

    @Test
    fun `dans un message le lecteur ne dessine aucun cadre a lui`() {
        assertThat(MediaPlayerContext.MESSAGE_BUBBLE.drawsOwnFrame).isFalse()
    }

    @Test
    fun `hors d un message le lecteur garde sa carte`() {
        listOf(MediaPlayerContext.COMPOSER_ATTACHMENT, MediaPlayerContext.FEED_POST, MediaPlayerContext.STORY_OVERLAY, MediaPlayerContext.FULLSCREEN)
            .forEach { assertThat(it.drawsOwnFrame).isTrue() }
    }
}
