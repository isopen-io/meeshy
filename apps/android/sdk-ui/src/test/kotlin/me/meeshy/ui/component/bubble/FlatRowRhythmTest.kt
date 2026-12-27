package me.meeshy.ui.component.bubble

import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.reading.focal.FocalOwnStripe
import me.meeshy.sdk.model.reading.focal.FocalRowDensity
import me.meeshy.sdk.model.reading.focal.FocalRowRhythm
import org.junit.Test

/**
 * #25144 : le rythme de la rangée plate, en dp, est LU sur la loi (`FocalRowRhythm`, `:core:model`) — la rangée n'a
 * aucun nombre à elle. Script se lit dense (2 · 4 · 2), Focal aéré (3 · 8 · 3).
 */
class FlatRowRhythmTest {

    @Test
    fun `Script lit le fil dense, en dp`() {
        val rhythm = FlatRowRhythm.of(FocalRowDensity.SCRIPT)
        assertThat(rhythm.paddingVertical).isEqualTo(2.dp)
        assertThat(rhythm.groupTop).isEqualTo(4.dp)
    }

    @Test
    fun `Focal lit le fil aere, en dp`() {
        val rhythm = FlatRowRhythm.of(FocalRowDensity.FOCAL)
        assertThat(rhythm.paddingVertical).isEqualTo(3.dp)
        assertThat(rhythm.groupTop).isEqualTo(8.dp)
    }

    @Test
    fun `Focal est plus aere que Script sur chaque cote`() {
        val script = FlatRowRhythm.of(FocalRowDensity.SCRIPT)
        val focal = FlatRowRhythm.of(FocalRowDensity.FOCAL)
        assertThat(focal.paddingVertical > script.paddingVertical).isTrue()
        assertThat(focal.groupTop > script.groupTop).isTrue()
    }

    @Test
    fun `chaque cote vient de la loi, aucune n est ecrite ici`() {
        FocalRowDensity.entries.forEach { density ->
            val law = FocalRowRhythm.of(density)
            val rhythm = FlatRowRhythm.of(density)
            assertThat(rhythm.paddingVertical).isEqualTo(law.paddingVertical.toFloat().dp)
            assertThat(rhythm.groupTop).isEqualTo(law.groupTopPadding.toFloat().dp)
        }
    }

    @Test
    fun `le lisere de mes messages a la largeur du filet d une citation`() {
        assertThat(FocalOwnStripe.WIDTH.toFloat().dp).isEqualTo(FlatRowMetrics.quoteRail)
        assertThat(FocalOwnStripe.WIDTH.toFloat().dp).isEqualTo(2.5.dp)
    }
}
