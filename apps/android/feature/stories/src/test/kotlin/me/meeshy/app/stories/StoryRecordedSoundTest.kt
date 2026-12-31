package me.meeshy.app.stories

import com.google.common.truth.Truth.assertThat
import java.io.File
import me.meeshy.sdk.model.AudioKind
import org.junit.Test

/** #21810 — la prise de la feuille Son part comme un vocal, avec sa durée. */
class StoryRecordedSoundTest {

    @Test
    fun `la prise du micro se declare un vocal`() {
        val item = recordedStorySound(File("take.m4a"), durationSeconds = 2.5)

        assertThat(item.audioKind).isEqualTo(AudioKind.VOICE)
        assertThat(item.durationMs).isEqualTo(2_500L)
        assertThat(item.fileName).isEqualTo("take.m4a")
        assertThat(item.mimeType).isEqualTo("audio/mp4")
    }
}
