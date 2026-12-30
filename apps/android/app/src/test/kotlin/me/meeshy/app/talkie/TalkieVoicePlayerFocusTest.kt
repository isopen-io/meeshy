package me.meeshy.app.talkie

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.app.calls.ActiveCallSnapshotHolder
import me.meeshy.sdk.talkie.TalkieOpenMic
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * Ce qu'on écoutait se met en PAUSE pendant la voix d'un talkie, puis reprend (#18821, iso #18820) : la voix prend le
 * focus TRANSITOIRE sans baisse de volume — les lecteurs Meeshy (ExoPlayer, `AudioFocusCoordinator`) et les autres apps
 * se mettent en pause, et reprennent quand la voix rend le focus.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class TalkieVoicePlayerFocusTest {

    private val context: Context = ApplicationProvider.getApplicationContext()
    private val audio = context.getSystemService(AudioManager::class.java)

    @Test
    fun `la voix demande un focus transitoire qui met en pause ce qu'on ecoutait, jamais une simple baisse`() {
        val player = TalkieVoicePlayer(context, ActiveCallSnapshotHolder(), TalkieOpenMic())

        player.play("t1", ByteArray(0))

        val request = shadowOf(audio).lastAudioFocusRequest
        assertThat(request).isNotNull()
        assertThat(request.audioFocusRequest.focusGain).isEqualTo(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        player.silence("t1")
    }

    @Test
    fun `quand la voix se tait, le focus est rendu pour que ce qu'on ecoutait reprenne`() {
        val player = TalkieVoicePlayer(context, ActiveCallSnapshotHolder(), TalkieOpenMic())
        player.play("t1", ByteArray(0))

        player.silence("t1")

        assertThat(shadowOf(audio).lastAbandonedAudioFocusRequest).isNotNull()
    }

    @Test
    fun `mon micro ouvert, la voix se tait sur le telephone et sonne dans des ecouteurs`() {
        assertThat(TalkieVoicePlayer.outputVolume(micOpen = true, deviceType = AudioDeviceInfo.TYPE_BUILTIN_SPEAKER)).isEqualTo(0f)
        assertThat(TalkieVoicePlayer.outputVolume(micOpen = true, deviceType = null)).isEqualTo(0f)
        assertThat(TalkieVoicePlayer.outputVolume(micOpen = true, deviceType = AudioDeviceInfo.TYPE_WIRED_HEADPHONES)).isEqualTo(1f)
        assertThat(TalkieVoicePlayer.outputVolume(micOpen = false, deviceType = AudioDeviceInfo.TYPE_BUILTIN_SPEAKER)).isEqualTo(1f)
    }
}
