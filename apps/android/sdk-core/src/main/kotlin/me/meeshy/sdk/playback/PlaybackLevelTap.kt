package me.meeshy.sdk.playback

import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.audio.TeeAudioProcessor
import java.nio.ByteBuffer
import java.nio.ByteOrder
import me.meeshy.sdk.model.relation.TalkieWaveLaw
import me.meeshy.sdk.talkie.TalkieLevelMeter

/**
 * La dérivation du lecteur des vocaux (#21856) : chaque tampon PCM que le lecteur existant joue pousse son niveau dans
 * [meter], que le spectre d'un message talkie lit à chaque image, comme le lecteur talkie direct le fait pour l'onde de
 * l'en-tête. Le tampon n'est que lu : sa position ne bouge pas, le lecteur le joue tel quel. Appelée sur le fil audio.
 */
@UnstableApi
internal class PlaybackLevelTap(private val meter: TalkieLevelMeter) : TeeAudioProcessor.AudioBufferSink {
    @Volatile private var encoding: Int = C.ENCODING_INVALID

    override fun flush(sampleRateHz: Int, channelCount: Int, encoding: Int) {
        this.encoding = encoding
    }

    override fun handleBuffer(buffer: ByteBuffer) {
        if (encoding != C.ENCODING_PCM_16BIT) return
        val view = buffer.duplicate().order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
        val samples = ShortArray(view.remaining()).also(view::get)
        meter.push(TalkieWaveLaw.rms(samples))
    }
}
