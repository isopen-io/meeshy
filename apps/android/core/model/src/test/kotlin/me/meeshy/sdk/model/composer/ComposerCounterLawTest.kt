package me.meeshy.sdk.model.composer

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ComposerCounterLawTest {
    @Test fun `le compteur reste cache tant qu il reste plus de cinquante caracteres`() {
        assertThat(ComposerCounterLaw.state(length = 449, maxLength = 500)).isEqualTo(ComposerCounterState.Hidden)
    }

    @Test fun `le compteur apparait a cinquante caracteres de la limite et compte ce qui reste`() {
        assertThat(ComposerCounterLaw.state(length = 450, maxLength = 500)).isEqualTo(ComposerCounterState.Visible(remaining = 50))
        val near = ComposerCounterLaw.state(length = 453, maxLength = 500) as ComposerCounterState.Visible
        assertThat(near.label).isEqualTo("47")
        assertThat(near.overLimit).isFalse()
        assertThat(near.spoken).isEqualTo(ComposerCounterState.Spoken.Remaining(47))
    }

    @Test fun `a la limite exacte il reste zero et rien n est depasse`() {
        val exact = ComposerCounterLaw.state(length = 500, maxLength = 500) as ComposerCounterState.Visible
        assertThat(exact.label).isEqualTo("0")
        assertThat(exact.overLimit).isFalse()
    }

    @Test fun `au dela de la limite le compteur passe en negatif avec le vrai signe moins`() {
        val over = ComposerCounterLaw.state(length = 512, maxLength = 500) as ComposerCounterState.Visible
        assertThat(over.label).isEqualTo("\u221212")
        assertThat(over.overLimit).isTrue()
    }

    @Test fun `TalkBack dit le depassement en valeur absolue, jamais un nombre seul`() {
        val over = ComposerCounterLaw.state(length = 512, maxLength = 500) as ComposerCounterState.Visible
        assertThat(over.spoken).isEqualTo(ComposerCounterState.Spoken.Exceeded(12))
    }

    @Test fun `le compteur negatif disparait quand le texte repasse sous la limite moins cinquante`() {
        assertThat(ComposerCounterLaw.state(length = 500, maxLength = 500)).isNotEqualTo(ComposerCounterState.Hidden)
        assertThat(ComposerCounterLaw.state(length = 440, maxLength = 500)).isEqualTo(ComposerCounterState.Hidden)
    }

    @Test fun `sans limite le compteur reste cache`() {
        assertThat(ComposerCounterLaw.state(length = 99_999, maxLength = null)).isEqualTo(ComposerCounterState.Hidden)
    }

    @Test fun `l envoi n est bloque qu au dela de la limite`() {
        assertThat(ComposerCounterLaw.blocksSend(length = 500, maxLength = 500)).isFalse()
        assertThat(ComposerCounterLaw.blocksSend(length = 501, maxLength = 500)).isTrue()
        assertThat(ComposerCounterLaw.blocksSend(length = 99_999, maxLength = null)).isFalse()
    }

    @Test fun `le prereglage lit la meme loi de depassement que la barre`() {
        ComposerPreset.entries.forEach { preset ->
            listOf(0, 499, 500, 501, 1_000, 1_001, 5_001).forEach { length ->
                assertThat(preset.exceeds(length)).isEqualTo(ComposerCounterLaw.blocksSend(length, preset.maxLength))
            }
        }
    }
}
