package me.meeshy.ui.component.composer

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** « Garder le français », mais « Garder l'anglais » (#26317). */
class ComposeLanguageWordsTest {

    @Test
    fun `a name starting with a vowel, accented or not, elides`() {
        listOf("anglais", "Espagnol", "indonésien", "Éwé", "ukrainien", "hébreu").forEach { assertThat(ComposeLanguageWords.elides(it)).isTrue() }
    }

    @Test
    fun `a name starting with a consonant or an aspirated h does not`() {
        listOf("français", "hindi", "hongrois", "yoruba", "").forEach { assertThat(ComposeLanguageWords.elides(it)).isFalse() }
    }
}
