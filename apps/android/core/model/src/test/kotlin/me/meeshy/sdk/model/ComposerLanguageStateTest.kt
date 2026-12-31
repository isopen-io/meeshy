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

    // --- une conversation retient la dernière langue qu'on y a écrite (#26727) ---

    @Test
    fun `the last language written in a conversation passes before the interface`() {
        assertThat(ComposerLanguageState(remembered = "en").display("fr")).isEqualTo("en")
    }

    @Test
    fun `a pick or an answer passes before what the conversation remembers`() {
        val remembering = ComposerLanguageState(remembered = "en")

        assertThat(remembering.withManualPick("de").display("fr")).isEqualTo("de")
        assertThat(remembering.withAnswer("es").display("fr")).isEqualTo("es")
    }

    @Test
    fun `a remembered region reads as its language, an unknown one leaves the interface its rank`() {
        assertThat(ComposerLanguageState(remembered = "pt-BR").display("fr")).isEqualTo("pt")
        assertThat(ComposerLanguageState(remembered = "xx").display("en")).isEqualTo("en")
    }

    @Test
    fun `no gesture on the draft forgets what the conversation remembers`() {
        val remembering = ComposerLanguageState(remembered = "en")
        val after = listOf(
            remembering.withManualPick("de"),
            remembering.withAnswer("es"),
            remembering.withAnswer("es").onDraftChanged(""),
            remembering.withManualPick("de").forNextDraft(),
        )

        after.forEach { assertThat(it.remembered).isEqualTo("en") }
        assertThat(remembering.withAnswer("es").onDraftChanged("").display("fr")).isEqualTo("en")
    }

    @Test
    fun `a text sent in a conversation leaves it its language, the interface one included`() {
        val next = ComposerLanguageState().afterSendingInConversation("On se voit demain", interfaceLanguage = "fr")

        assertThat(next).isEqualTo(ComposerLanguageState(remembered = "fr"))
        assertThat(next.display("en")).isEqualTo("fr")
    }

    @Test
    fun `a pick sent in a conversation replaces what it remembered, and may be questioned again`() {
        val next = ComposerLanguageState(remembered = "en").withManualPick("fr").afterSendingInConversation("À demain", interfaceLanguage = "en")

        assertThat(next).isEqualTo(ComposerLanguageState(remembered = "fr"))
        assertThat(next.isDeclaredByHand).isFalse()
    }

    @Test
    fun `an answer sent in a conversation becomes its language, past an earlier pick`() {
        val answered = ComposerLanguageState(chosen = "es", remembered = "fr").withAnswer("en")

        val next = answered.afterSendingInConversation("Hello there my dear friend", interfaceLanguage = "fr")

        assertThat(next).isEqualTo(ComposerLanguageState(remembered = "en"))
        assertThat(next.display("fr")).isEqualTo("en")
    }

    @Test
    fun `a send without text teaches the conversation nothing and keeps the pick`() {
        val next = ComposerLanguageState(remembered = "en").withManualPick("de").afterSendingInConversation("  \n ", interfaceLanguage = "fr")

        assertThat(next).isEqualTo(ComposerLanguageState(chosen = "de", remembered = "en"))
    }

    @Test
    fun `outside a conversation nothing is remembered, and an answer still holds for this draft only`() {
        val next = ComposerLanguageState().withAnswer("en").forNextDraft()

        assertThat(next).isEqualTo(ComposerLanguageState())
        assertThat(next.display("fr")).isEqualTo("fr")
    }
}
