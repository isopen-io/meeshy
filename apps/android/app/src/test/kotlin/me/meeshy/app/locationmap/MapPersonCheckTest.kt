package me.meeshy.app.locationmap

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.app.R
import me.meeshy.sdk.feedback.FeedbackToastCenter
import me.meeshy.sdk.model.feedback.FeedbackToastKind
import me.meeshy.sdk.model.relation.RelationCheckAskOutcome
import me.meeshy.sdk.model.relation.RelationCheckKind
import org.junit.Test

/** « Tu vas bien ? » / « Dispo pour un appel ? » depuis le ⋯ de la plaque (#25270) : la demande part, un toast dit son issue. */
class MapPersonCheckTest {
    private val words = mapOf(
        R.string.relation_check_requested to "Demande envoyée",
        R.string.relation_check_too_soon to "Déjà demandé",
        R.string.relation_check_forbidden to "Demande impossible",
        R.string.relation_check_failed to "Demande non envoyée",
    )

    private fun check(toasts: FeedbackToastCenter, send: suspend (String, RelationCheckKind) -> RelationCheckAskOutcome) =
        MapPersonCheck(send = send, toasts = toasts, text = { words[it].orEmpty() })

    @Test
    fun `la demande part vers la personne, avec son type, et le succes se dit`() = runTest {
        val toasts = FeedbackToastCenter()
        val sent = mutableListOf<Pair<String, RelationCheckKind>>()

        check(toasts) { id, kind -> sent += id to kind; RelationCheckAskOutcome.ASKED }.ask("u2", RelationCheckKind.CALL)

        assertThat(sent).containsExactly("u2" to RelationCheckKind.CALL)
        assertThat(toasts.current.value?.message).isEqualTo("Demande envoyée")
        assertThat(toasts.current.value?.kind).isEqualTo(FeedbackToastKind.SUCCESS)
    }

    @Test
    fun `deja demande se dit sans echec`() = runTest {
        val toasts = FeedbackToastCenter()

        check(toasts) { _, _ -> RelationCheckAskOutcome.TOO_SOON }.ask("u2", RelationCheckKind.WELLBEING)

        assertThat(toasts.current.value?.message).isEqualTo("Déjà demandé")
        assertThat(toasts.current.value?.kind).isEqualTo(FeedbackToastKind.SUCCESS)
    }

    @Test
    fun `un refus se dit en erreur, et une demande qui casse est un echec dit, jamais un plantage`() = runTest {
        val refused = FeedbackToastCenter()
        val broken = FeedbackToastCenter()

        check(refused) { _, _ -> RelationCheckAskOutcome.FORBIDDEN }.ask("u2", RelationCheckKind.WELLBEING)
        check(broken) { _, _ -> error("réseau") }.ask("u2", RelationCheckKind.WELLBEING)

        assertThat(refused.current.value?.message).isEqualTo("Demande impossible")
        assertThat(refused.current.value?.kind).isEqualTo(FeedbackToastKind.ERROR)
        assertThat(broken.current.value?.message).isEqualTo("Demande non envoyée")
    }
}
