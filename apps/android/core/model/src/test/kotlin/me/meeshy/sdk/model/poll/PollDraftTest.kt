package me.meeshy.sdk.model.poll

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Ce que le composeur de sondage peut envoyer (#21277) : les bornes de la passerelle (`POLL_LIMITS`, #12638). */
class PollDraftTest {

    @Test
    fun `une question et deux options distinctes partent, nettoyées`() {
        val verdict = PollDraft(question = "  Où ?  ", options = listOf(" Ici ", "", "Là")).verdict()

        assertThat(verdict.ready).isTrue()
        assertThat(verdict.duplicate).isFalse()
        assertThat(verdict.question).isEqualTo("Où ?")
        assertThat(verdict.options).containsExactly("Ici", "Là").inOrder()
    }

    @Test
    fun `sans question ou avec une seule option, rien ne part`() {
        assertThat(PollDraft(question = "   ", options = listOf("a", "b")).verdict().ready).isFalse()
        assertThat(PollDraft(question = "Où ?", options = listOf("a", "  ")).verdict().ready).isFalse()
    }

    @Test
    fun `deux options identiques à la casse près se disent et ne partent pas`() {
        val verdict = PollDraft(question = "Où ?", options = listOf("Ici", "ICI", "Là")).verdict()

        assertThat(verdict.duplicate).isTrue()
        assertThat(verdict.ready).isFalse()
    }

    @Test
    fun `une question ou une option trop longue ne part pas`() {
        val longQuestion = "q".repeat(PollLimits.QUESTION_MAX_LENGTH + 1)
        val longOption = "o".repeat(PollLimits.OPTION_MAX_LENGTH + 1)

        assertThat(PollDraft(question = longQuestion, options = listOf("a", "b")).verdict().ready).isFalse()
        assertThat(PollDraft(question = "Où ?", options = listOf("a", longOption)).verdict().ready).isFalse()
        assertThat(PollDraft(question = "q".repeat(PollLimits.QUESTION_MAX_LENGTH), options = listOf("a", "b")).verdict().ready).isTrue()
    }

    @Test
    fun `plus de dix options ne partent pas`() {
        val eleven = (1..PollLimits.MAX_OPTIONS + 1).map { "option $it" }

        assertThat(PollDraft(question = "Où ?", options = eleven).verdict().ready).isFalse()
        assertThat(PollDraft(question = "Où ?", options = eleven.dropLast(1)).verdict().ready).isTrue()
    }

    @Test
    fun `un brouillon neuf a deux options vides`() {
        assertThat(PollDraft().options).containsExactly("", "").inOrder()
        assertThat(PollDraft().verdict().ready).isFalse()
    }

    @Test
    fun `on ajoute une option jusqu'à dix, on en retire jusqu'à deux`() {
        val two = PollDraft()
        assertThat(two.canRemoveOption).isFalse()
        assertThat(two.withoutOption(0)).isEqualTo(two)

        val three = two.withOptionAdded()
        assertThat(three.options).hasSize(3)
        assertThat(three.canRemoveOption).isTrue()
        assertThat(three.withOption(2, "c").withoutOption(0).options).containsExactly("", "c").inOrder()

        val ten = (1..8).fold(two) { draft, _ -> draft.withOptionAdded() }
        assertThat(ten.options).hasSize(PollLimits.MAX_OPTIONS)
        assertThat(ten.canAddOption).isFalse()
        assertThat(ten.withOptionAdded()).isEqualTo(ten)
    }

    @Test
    fun `la saisie est bornée aux longueurs que la passerelle accepte`() {
        val draft = PollDraft()
            .withQuestion("q".repeat(PollLimits.QUESTION_MAX_LENGTH + 20))
            .withOption(0, "o".repeat(PollLimits.OPTION_MAX_LENGTH + 20))

        assertThat(draft.question).hasLength(PollLimits.QUESTION_MAX_LENGTH)
        assertThat(draft.options.first()).hasLength(PollLimits.OPTION_MAX_LENGTH)
    }

    @Test
    fun `la requête porte le brouillon nettoyé, ses réglages et la clé d'idempotence`() {
        val draft = PollDraft(question = " Où ? ", options = listOf("Ici", " Là ", ""), multipleChoice = true, anonymous = true)

        val request = draft.request(clientMessageId = "cid_1")

        assertThat(request).isEqualTo(
            PollCreateRequest(question = "Où ?", options = listOf("Ici", "Là"), multipleChoice = true, anonymous = true, clientMessageId = "cid_1"),
        )
    }

    @Test
    fun `un brouillon qui ne partirait pas ne produit aucune requête`() {
        assertThat(PollDraft(question = "Où ?", options = listOf("Ici", "ici")).request(clientMessageId = "cid_1")).isNull()
    }
}
