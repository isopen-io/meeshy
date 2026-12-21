package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.media.PlaybackSpeed
import org.junit.Test

class OverlayHeroAudioTest {

    private val url = "https://staging.meeshy.me/a/voix.m4a"

    @Test
    fun `tant que rien ne joue, la bulle mise en avant garde son repos`() {
        assertThat(OverlayHeroAudio.playback("att-1", OverlayMediaTransport.idle())).isNull()
    }

    @Test
    fun `le son lance depuis la bulle mise en avant s'y affiche, avec sa progression`() {
        val playing = OverlayMediaTransport.idle().toggle(url).ready().tick(currentSeconds = 3.0, durationSeconds = 12.0)

        val playback = OverlayHeroAudio.playback("att-1", playing)

        assertThat(playback?.attachmentId).isEqualTo("att-1")
        assertThat(playback?.isPlaying).isTrue()
        assertThat(playback?.progress).isWithin(0.001f).of(0.25f)
        assertThat(playback?.currentSeconds).isWithin(0.001).of(3.0)
        assertThat(playback?.durationSeconds).isWithin(0.001).of(12.0)
    }

    @Test
    fun `pendant le chargement, la bulle dit qu'elle charge`() {
        val loading = OverlayMediaTransport.idle().toggle(url)

        assertThat(OverlayHeroAudio.playback("att-1", loading)?.isLoading).isTrue()
    }

    @Test
    fun `la vitesse choisie est celle que la puce de la bulle affiche`() {
        val faster = OverlayMediaTransport.idle().toggle(url).ready().cycleRate()

        assertThat(OverlayHeroAudio.playback("att-1", faster)?.speed)
            .isEqualTo(PlaybackSpeed.fromRate(faster.playbackRate))
    }
}
