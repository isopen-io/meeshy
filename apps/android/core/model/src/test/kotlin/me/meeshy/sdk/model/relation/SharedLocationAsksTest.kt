package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * REDEMANDER UN PARTAGE FINI, ET CE QU'UN REFUS DIT (#22679) — miroir de `SharedLocationRequestOutcome.from` et de
 * `SharedLocationAskCenter.settle` (iOS, #19204, #19476) : une demande par personne ; le geste se voit aussitôt, le réseau
 * confirme ; un échec le défait et se dit ; une personne qui ferme la demande perd son bouton sans raison dite.
 */
class SharedLocationAsksTest {

    @Test
    fun `la reponse de la passerelle dit ce qu'est devenue la demande`() {
        assertThat(SharedLocationRequestOutcome.of(httpStatus = 429)).isEqualTo(SharedLocationRequestOutcome.TOO_SOON)
        assertThat(SharedLocationRequestOutcome.of(httpStatus = 403)).isEqualTo(SharedLocationRequestOutcome.CLOSED)
        assertThat(SharedLocationRequestOutcome.of(httpStatus = 404)).isEqualTo(SharedLocationRequestOutcome.NOT_SERVED)
        assertThat(SharedLocationRequestOutcome.of(httpStatus = 500)).isEqualTo(SharedLocationRequestOutcome.FAILED)
        assertThat(SharedLocationRequestOutcome.of(httpStatus = null)).isEqualTo(SharedLocationRequestOutcome.FAILED)
    }

    @Test
    fun `le geste se voit aussitot, la demande partie le garde`() {
        val begun = SharedLocationAsks().begin("u2")
        assertThat(begun.asked).containsExactly("u2")

        val (settled, feedback) = begun.settle("u2", SharedLocationRequestOutcome.SENT)
        assertThat(settled.asked).containsExactly("u2")
        assertThat(feedback).isNull()
    }

    @Test
    fun `deja demande il y a peu, la personne reste demandee et la carte le dit`() {
        val (settled, feedback) = SharedLocationAsks().begin("u2").settle("u2", SharedLocationRequestOutcome.TOO_SOON)

        assertThat(settled.asked).containsExactly("u2")
        assertThat(feedback).isEqualTo(SharedLocationAskFeedback.ALREADY_ASKED)
    }

    @Test
    fun `un echec defait le geste et se dit, on peut redemander`() {
        val (failed, feedback) = SharedLocationAsks().begin("u2").settle("u2", SharedLocationRequestOutcome.FAILED)
        assertThat(failed.asked).isEmpty()
        assertThat(failed.canAsk("u2")).isTrue()
        assertThat(feedback).isEqualTo(SharedLocationAskFeedback.FAILED)

        val (offline, said) = SharedLocationAsks().begin("u2").settle("u2", SharedLocationRequestOutcome.OFFLINE)
        assertThat(offline.asked).isEmpty()
        assertThat(said).isEqualTo(SharedLocationAskFeedback.OFFLINE)
    }

    @Test
    fun `une personne qui ferme la demande perd son bouton, sans raison dite`() {
        val (settled, feedback) = SharedLocationAsks().begin("u2").settle("u2", SharedLocationRequestOutcome.CLOSED)

        assertThat(settled.asked).isEmpty()
        assertThat(settled.canAsk("u2")).isFalse()
        assertThat(settled.canAsk("u3")).isTrue()
        assertThat(feedback).isEqualTo(SharedLocationAskFeedback.CLOSED)
        assertThat(feedback?.isSaid).isFalse()
    }

    @Test
    fun `une passerelle qui ne sert pas la demande la retire pour tout le monde`() {
        val (settled, feedback) = SharedLocationAsks().begin("u2").settle("u2", SharedLocationRequestOutcome.NOT_SERVED)

        assertThat(settled.canAsk("u2")).isFalse()
        assertThat(settled.canAsk("u3")).isFalse()
        assertThat(feedback).isEqualTo(SharedLocationAskFeedback.UNAVAILABLE)
        assertThat(feedback?.isSaid).isTrue()
    }

    @Test
    fun `une demande deja partie ne repart pas`() {
        val begun = SharedLocationAsks().begin("u2")

        assertThat(begun.canAsk("u2")).isFalse()
    }
}
