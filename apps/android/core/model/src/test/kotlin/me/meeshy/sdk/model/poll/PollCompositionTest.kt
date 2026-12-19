package me.meeshy.sdk.model.poll

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.composer.ComposerCapability
import me.meeshy.sdk.model.composer.ComposerConfiguration
import org.junit.Test

/** La feuille de création d'un sondage (#21277) : ce qu'elle tient entre son ouverture et le départ du sondage. */
class PollCompositionTest {

    private val ready = PollDraft(question = "Où ?", options = listOf("Ici", "Là"))

    @Test
    fun `un sondage ne se compose pas dans une conversation chiffrée de bout en bout`() {
        assertThat(PollComposition.offeredIn(isEndToEnd = true)).isFalse()
        assertThat(PollComposition.offeredIn(isEndToEnd = false)).isTrue()
    }

    @Test
    fun `la feuille s'ouvre sur un brouillon vide qui ne part pas`() {
        val opened = PollComposition(clientMessageId = "cid_1")

        assertThat(opened.draft).isEqualTo(PollDraft())
        assertThat(opened.canSend).isFalse()
        assertThat(opened.request()).isNull()
    }

    @Test
    fun `un brouillon prêt part avec l'identifiant tiré à l'ouverture`() {
        val composition = PollComposition(clientMessageId = "cid_1", draft = ready)

        assertThat(composition.canSend).isTrue()
        assertThat(composition.request()?.clientMessageId).isEqualTo("cid_1")
        assertThat(composition.request()?.options).containsExactly("Ici", "Là").inOrder()
    }

    @Test
    fun `pendant l'envoi rien ne repart, et l'identifiant ne change pas`() {
        val sending = PollComposition(clientMessageId = "cid_1", draft = ready).sendingStarted()

        assertThat(sending.sending).isTrue()
        assertThat(sending.canSend).isFalse()
        assertThat(sending.clientMessageId).isEqualTo("cid_1")
    }

    @Test
    fun `un sondage parti ferme la feuille`() {
        val sending = PollComposition(clientMessageId = "cid_1", draft = ready).sendingStarted()

        assertThat(sending.settled(PollCreateOutcome.SENT)).isNull()
    }

    @Test
    fun `un refus ou une coupure garde le brouillon, le dit, et le renvoi reprend le même identifiant`() {
        val sending = PollComposition(clientMessageId = "cid_1", draft = ready).sendingStarted()

        val refused = sending.settled(PollCreateOutcome.REFUSED)
        val offline = sending.settled(PollCreateOutcome.OFFLINE)

        assertThat(refused?.failure).isEqualTo(PollCreateOutcome.REFUSED)
        assertThat(offline?.failure).isEqualTo(PollCreateOutcome.OFFLINE)
        assertThat(refused?.sending).isFalse()
        assertThat(refused?.draft).isEqualTo(ready)
        assertThat(refused?.canSend).isTrue()
        assertThat(refused?.request()?.clientMessageId).isEqualTo("cid_1")
    }

    @Test
    fun `retoucher le brouillon efface l'échec affiché`() {
        val refused = PollComposition(clientMessageId = "cid_1", draft = ready, failure = PollCreateOutcome.REFUSED)

        val edited = refused.edited { it.withQuestion("Quand ?") }

        assertThat(edited.failure).isNull()
        assertThat(edited.draft.question).isEqualTo("Quand ?")
    }

    @Test
    fun `le brouillon ne se retouche pas pendant l'envoi`() {
        val sending = PollComposition(clientMessageId = "cid_1", draft = ready).sendingStarted()

        assertThat(sending.edited { it.withQuestion("Quand ?") }).isEqualTo(sending)
    }

    @Test
    fun `le sondage est une porte de la conversation, pas du commentaire, et ce n'est pas une pièce jointe`() {
        assertThat(ComposerConfiguration.CONVERSATION.offers(ComposerCapability.POLL)).isTrue()
        assertThat(ComposerConfiguration.COMMENT.offers(ComposerCapability.POLL)).isFalse()
        assertThat(ComposerCapability.ATTACHMENTS).doesNotContain(ComposerCapability.POLL)
    }
}
