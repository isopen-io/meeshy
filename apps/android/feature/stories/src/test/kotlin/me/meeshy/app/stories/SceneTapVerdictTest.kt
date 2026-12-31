package me.meeshy.app.stories

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #26804 — le double toucher n'existe que chez les objets à plusieurs formes, et ne retarde pas la sélection. */
class SceneTapVerdictTest {

    private fun verdict(since: Long?, hasDouble: Boolean = true, waits: Boolean = false) =
        SceneTapVerdict.of(sinceLastTap = since, window = 300, hasDouble = hasDouble, tapWaits = waits)

    @Test
    fun `a first tap selects at once`() {
        assertThat(verdict(since = null)).isEqualTo(SceneTapVerdict.NOW)
    }

    @Test
    fun `a second tap close to the first changes the form`() {
        assertThat(verdict(since = 120)).isEqualTo(SceneTapVerdict.DOUBLE)
        assertThat(verdict(since = 300)).isEqualTo(SceneTapVerdict.DOUBLE)
        assertThat(verdict(since = 301)).isEqualTo(SceneTapVerdict.NOW)
    }

    @Test
    fun `only a tap that would open the keyboard waits for the second one`() {
        assertThat(verdict(since = null, waits = true)).isEqualTo(SceneTapVerdict.WAITED)
        assertThat(verdict(since = 120, waits = true)).isEqualTo(SceneTapVerdict.DOUBLE)
    }

    @Test
    fun `an object with one form never pairs its taps`() {
        assertThat(verdict(since = 50, hasDouble = false)).isEqualTo(SceneTapVerdict.NOW)
        assertThat(verdict(since = null, hasDouble = false, waits = true)).isEqualTo(SceneTapVerdict.NOW)
    }
}
