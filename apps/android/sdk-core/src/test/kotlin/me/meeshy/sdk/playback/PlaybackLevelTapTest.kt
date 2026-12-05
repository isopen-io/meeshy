package me.meeshy.sdk.playback

import androidx.media3.common.C
import com.google.common.truth.Truth.assertThat
import java.nio.ByteBuffer
import java.nio.ByteOrder
import me.meeshy.sdk.model.relation.TalkieWaveLaw
import me.meeshy.sdk.talkie.TalkieLevelMeter
import org.junit.Test

/**
 * La dérivation du lecteur des vocaux (#21856) : chaque tampon PCM que le lecteur existant joue pousse son niveau dans le
 * compteur que lit le spectre du talkie, comme le lecteur talkie direct le fait pour l'onde de l'en-tête.
 */
class PlaybackLevelTapTest {

    private fun pcm16(vararg samples: Short): ByteBuffer {
        val buffer = ByteBuffer.allocateDirect(samples.size * 2).order(ByteOrder.LITTLE_ENDIAN)
        samples.forEach { buffer.putShort(it) }
        buffer.flip()
        return buffer
    }

    @Test
    fun `un tampon PCM 16 bits pousse son niveau dans le compteur`() {
        val meter = TalkieLevelMeter()
        val tap = PlaybackLevelTap(meter)
        tap.flush(48_000, 1, C.ENCODING_PCM_16BIT)

        tap.handleBuffer(pcm16(16_384, -16_384, 16_384, -16_384))

        assertThat(meter.level()).isWithin(0.001f).of(TalkieWaveLaw.normalized(0.5f))
    }

    @Test
    fun `le tampon reste intact pour le lecteur`() {
        val tap = PlaybackLevelTap(TalkieLevelMeter())
        tap.flush(48_000, 1, C.ENCODING_PCM_16BIT)
        val buffer = pcm16(1_000, 2_000)

        tap.handleBuffer(buffer)

        assertThat(buffer.position()).isEqualTo(0)
        assertThat(buffer.remaining()).isEqualTo(4)
    }

    @Test
    fun `un encodage autre que PCM 16 bits ne pousse rien`() {
        val meter = TalkieLevelMeter()
        val tap = PlaybackLevelTap(meter)
        tap.flush(48_000, 1, C.ENCODING_PCM_FLOAT)

        tap.handleBuffer(pcm16(16_384, 16_384))

        assertThat(meter.level()).isEqualTo(0f)
    }
}
