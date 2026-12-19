package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Le champ spectral du talkie (#24075) : il ne se montre que pendant que JE parle à CETTE personne. */
class TalkieSpectrumFieldLawTest {

    @Test
    fun `il se montre pendant que ma voix part vers cette personne, en direct ou en message`() {
        assertThat(TalkieSpectrumFieldLaw.shows("u2", TalkieSendPhase.Talking("u2", "t1"))).isTrue()
        assertThat(TalkieSpectrumFieldLaw.shows("u2", TalkieSendPhase.RecordingCopy("u2"))).isTrue()
    }

    @Test
    fun `ni au repos, ni avant que le micro parte, ni pour une autre personne`() {
        assertThat(TalkieSpectrumFieldLaw.shows("u2", TalkieSendPhase.Idle)).isFalse()
        assertThat(TalkieSpectrumFieldLaw.shows("u2", TalkieSendPhase.Starting("u2"))).isFalse()
        assertThat(TalkieSpectrumFieldLaw.shows("u2", TalkieSendPhase.Talking("u3", "t1"))).isFalse()
        assertThat(TalkieSpectrumFieldLaw.shows("u2", TalkieSendPhase.RecordingCopy("u3"))).isFalse()
    }

    @Test
    fun `le voile va de 6 pour cent au silence a 22 pour cent a pleine voix`() {
        assertThat(TalkieSpectrumFieldLaw.veilOpacity(0f)).isWithin(1e-6f).of(0.06f)
        assertThat(TalkieSpectrumFieldLaw.veilOpacity(1f)).isWithin(1e-6f).of(0.22f)
        assertThat(TalkieSpectrumFieldLaw.veilOpacity(0.5f)).isWithin(1e-6f).of(0.14f)
    }

    @Test
    fun `un niveau hors bornes ou illisible reste dans le voile`() {
        assertThat(TalkieSpectrumFieldLaw.veilOpacity(-3f)).isWithin(1e-6f).of(0.06f)
        assertThat(TalkieSpectrumFieldLaw.veilOpacity(7f)).isWithin(1e-6f).of(0.22f)
        assertThat(TalkieSpectrumFieldLaw.veilOpacity(Float.NaN)).isWithin(1e-6f).of(0.06f)
    }

    @Test
    fun `animations coupees, un niveau fixe`() {
        assertThat(TalkieSpectrumFieldLaw.level(measured = 0.9f, isStill = true)).isEqualTo(0.5f)
        assertThat(TalkieSpectrumFieldLaw.level(measured = 0.9f, isStill = false)).isEqualTo(0.9f)
        assertThat(TalkieSpectrumFieldLaw.REDUCED_LEVEL).isEqualTo(0.5f)
    }

    @Test
    fun `le champ nait a 30 pour cent et son ruban se dessine a 40 pour cent`() {
        assertThat(TalkieSpectrumFieldLaw.ENTRANCE_SCALE).isEqualTo(0.3f)
        assertThat(TalkieSpectrumFieldLaw.RIBBON_OPACITY).isEqualTo(0.4f)
    }
}
