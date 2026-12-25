package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** La langue d'un brouillon (#26317) : celle de l'interface, sauf choix ou réponse de l'auteur. Rien n'est deviné. */
class ComposerLanguageStateTest {

    @Test
    fun `a new draft speaks the interface language`() {
        assertThat(ComposerLanguageState().display("en")).isEqualTo("en")
    }

    @Test
    fun `typing in another language never changes the pill`() {
        val state = ComposerLanguageState().onDraftChanged("Der Hund ist mit dem Ball und läuft für die Straße")

        assertThat(state.display("fr")).isEqualTo("fr")
    }

    @Test
    fun `a pick holds for this draft and the next ones, the question may come back`() {
        val picked = ComposerLanguageState().withManualPick("de")

        assertThat(picked.display("fr")).isEqualTo("de")
        assertThat(picked.isDeclaredByHand).isTrue()
        assertThat(picked.forNextDraft().display("fr")).isEqualTo("de")
        assertThat(picked.forNextDraft().isDeclaredByHand).isFalse()
    }

    @Test
    fun `an answer holds for this draft only`() {
        val answered = ComposerLanguageState(chosen = "es").withAnswer("en")

        assertThat(answered.display("fr")).isEqualTo("en")
        assertThat(answered.forNextDraft().display("fr")).isEqualTo("es")
    }

    @Test
    fun `emptying the field drops the answer and keeps the pick`() {
        val state = ComposerLanguageState().withManualPick("de").withAnswer("en")

        assertThat(state.onDraftChanged("  ").display("fr")).isEqualTo("de")
        assertThat(state.onDraftChanged("Hello").display("fr")).isEqualTo("en")
    }

    @Test
    fun `a pick replaces an earlier answer`() {
        assertThat(ComposerLanguageState().withAnswer("en").withManualPick("it").display("fr")).isEqualTo("it")
    }
}
