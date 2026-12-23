package me.meeshy.app.chat.export

import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import me.meeshy.sdk.playback.CoordinatedPlayer
import me.meeshy.sdk.playback.PlaybackCoordinator
import org.junit.Test

/** #25967 — ouvrir l'atelier coupe ce qui joue. */
class CardExportViewModelTest {

    @Test
    fun `opening the workshop silences every registered player`() {
        val playback = PlaybackCoordinator()
        val stopped = mutableListOf<String>()
        val players = listOf("voice", "video").map { name ->
            mockk<CoordinatedPlayer>(relaxed = true) { every { stop() } answers { stopped += name } }
        }
        players.forEach(playback::register)

        CardExportViewModel(mockk(), playback, mockk(), mockk(), mockk()).silencePlayback()

        assertThat(stopped).containsExactly("voice", "video")
    }
}
