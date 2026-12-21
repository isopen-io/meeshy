package me.meeshy.app.relationcheck

import com.google.common.truth.Truth.assertThat
import me.meeshy.app.R
import me.meeshy.app.push.IncomingPush
import me.meeshy.sdk.model.feedback.FeedbackToastKind
import me.meeshy.sdk.model.relation.RelationCheckAnswer
import me.meeshy.sdk.model.relation.RelationCheckAskOutcome
import me.meeshy.sdk.model.relation.RelationCheckBannerAction
import org.junit.Test

/**
 * « Tu vas bien ? » / « Dispo pour un appel ? » côté application (#25270), iso `RelationCheckGestures` et
 * `RelationCheckNotificationCategory` (iOS, #25269) : ce que le toast dit d'une demande, et les boutons qu'une bannière porte.
 */
class RelationCheckActionPlanTest {
    private val askId = "0123456789abcdef0123456789abcdef"
    private val asker = "64b7f0c2a1b2c3d4e5f60718"

    private fun push(vararg pairs: Pair<String, String>) = IncomingPush.of(mapOf(*pairs))

    @Test
    fun `une demande envoyee se dit en succes, deja demande aussi - la personne a une demande en cours`() {
        assertThat(RelationCheckNote.of(RelationCheckAskOutcome.ASKED))
            .isEqualTo(RelationCheckNote(R.string.relation_check_requested, FeedbackToastKind.SUCCESS))
        assertThat(RelationCheckNote.of(RelationCheckAskOutcome.TOO_SOON))
            .isEqualTo(RelationCheckNote(R.string.relation_check_too_soon, FeedbackToastKind.SUCCESS))
    }

    @Test
    fun `un refus se dit en erreur, chacun avec ses mots`() {
        assertThat(RelationCheckNote.of(RelationCheckAskOutcome.FORBIDDEN))
            .isEqualTo(RelationCheckNote(R.string.relation_check_forbidden, FeedbackToastKind.ERROR))
        assertThat(RelationCheckNote.of(RelationCheckAskOutcome.UNAVAILABLE))
            .isEqualTo(RelationCheckNote(R.string.relation_check_unavailable, FeedbackToastKind.ERROR))
        assertThat(RelationCheckNote.of(RelationCheckAskOutcome.OFFLINE))
            .isEqualTo(RelationCheckNote(R.string.relation_check_offline, FeedbackToastKind.ERROR))
        assertThat(RelationCheckNote.of(RelationCheckAskOutcome.FAILED))
            .isEqualTo(RelationCheckNote(R.string.relation_check_failed, FeedbackToastKind.ERROR))
    }

    @Test
    fun `Tu vas bien porte Je vais bien, seul`() {
        val plan = RelationCheckActionPlan.of(push("type" to "wellbeing_ask", "askId" to askId, "userId" to asker))

        assertThat(plan.map { it.action }).containsExactly(RelationCheckBannerAction.Answer(RelationCheckAnswer.FINE))
        assertThat(plan.single().askId).isEqualTo(askId)
    }

    @Test
    fun `Dispo pour un appel porte Oui dispo, Appeler, Pas maintenant, dans cet ordre`() {
        val plan = RelationCheckActionPlan.of(push("type" to "call_ask", "askId" to askId, "userId" to asker, "senderDisplayName" to "Awa"))

        assertThat(plan.map { it.action }).containsExactly(
            RelationCheckBannerAction.Answer(RelationCheckAnswer.AVAILABLE),
            RelationCheckBannerAction.CallBack,
            RelationCheckBannerAction.Answer(RelationCheckAnswer.NOT_NOW),
        ).inOrder()
        assertThat(plan.map { it.askerId }.distinct()).containsExactly(asker)
        assertThat(plan.map { it.askerName }.distinct()).containsExactly("Awa")
    }

    @Test
    fun `sans demandeur nomme, Appeler n a personne a appeler et ne se pose pas`() {
        val plan = RelationCheckActionPlan.of(push("type" to "call_ask", "askId" to askId))

        assertThat(plan.map { it.action }).doesNotContain(RelationCheckBannerAction.CallBack)
        assertThat(plan).hasSize(2)
    }

    @Test
    fun `une reponse, un autre type ou une demande sans identifiant valide ne porte aucun bouton`() {
        assertThat(RelationCheckActionPlan.of(push("type" to "wellbeing_answered", "askId" to askId, "userId" to asker))).isEmpty()
        assertThat(RelationCheckActionPlan.of(push("type" to "new_message", "askId" to askId))).isEmpty()
        assertThat(RelationCheckActionPlan.of(push("type" to "wellbeing_ask", "askId" to "nope"))).isEmpty()
    }
}
