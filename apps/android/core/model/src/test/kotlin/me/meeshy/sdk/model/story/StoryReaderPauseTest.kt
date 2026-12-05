package me.meeshy.sdk.model.story

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.story.StoryReaderPause.Cause
import org.junit.Test

class StoryReaderPauseTest {

    @Test
    fun `au repos rien n'est en pause et rien ne masque le chrome`() {
        val pause = StoryReaderPause()
        assertThat(pause.isPaused).isFalse()
        assertThat(pause.isUserPaused).isFalse()
        assertThat(pause.hidesChrome).isFalse()
    }

    @Test
    fun `seule la pause d'appui long masque le chrome`() {
        assertThat(StoryReaderPause().paused(Cause.LongPress).hidesChrome).isTrue()
        listOf(Cause.DoubleTap, Cause.System).forEach { cause ->
            val paused = StoryReaderPause().paused(cause)
            assertThat(paused.isPaused).isTrue()
            assertThat(paused.hidesChrome).isFalse()
        }
    }

    @Test
    fun `un moment de jeu fige la lecture sans masquer le chrome`() {
        val shown = StoryReaderPause().withGameMoment(true)
        assertThat(shown.isPaused).isTrue()
        assertThat(shown.isUserPaused).isFalse()
        assertThat(shown.hidesChrome).isFalse()
        assertThat(shown.withGameMoment(false).isPaused).isFalse()
    }

    @Test
    fun `une story deja figee ne change pas de cause`() {
        val doubleTap = StoryReaderPause().paused(Cause.DoubleTap)
        assertThat(doubleTap.paused(Cause.LongPress)).isEqualTo(doubleTap)
        val moment = StoryReaderPause().withGameMoment(true)
        assertThat(moment.paused(Cause.LongPress)).isEqualTo(moment)
    }

    @Test
    fun `la reprise leve la pause et rend le chrome, quel que soit le geste qui reprend`() {
        Cause.entries.forEach { cause ->
            val resumed = StoryReaderPause().paused(cause).resumed()
            assertThat(resumed.isPaused).isFalse()
            assertThat(resumed.hidesChrome).isFalse()
        }
    }

    @Test
    fun `la pause de l'utilisateur survit au depart d'un moment de jeu`() {
        val pause = StoryReaderPause().paused(Cause.LongPress).withGameMoment(true).withGameMoment(false)
        assertThat(pause.isPaused).isTrue()
        assertThat(pause.hidesChrome).isTrue()
    }

    @Test
    fun `reprendre sous un moment de jeu laisse la lecture figee par le moment`() {
        val pause = StoryReaderPause().paused(Cause.LongPress).withGameMoment(true).resumed()
        assertThat(pause.isUserPaused).isFalse()
        assertThat(pause.isPaused).isTrue()
        assertThat(pause.hidesChrome).isFalse()
    }
}
