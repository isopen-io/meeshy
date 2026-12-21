package me.meeshy.app.relationcheck

import androidx.annotation.StringRes
import me.meeshy.app.R
import me.meeshy.sdk.model.feedback.FeedbackToastKind
import me.meeshy.sdk.model.relation.RelationCheckAskOutcome

/**
 * Ce que le toast dit d'une demande « Tu vas bien ? » / « Dispo pour un appel ? » (#25270), iso `RelationCheckNote` (iOS,
 * #25269). « Déjà demandé » n'est pas un échec : la personne a bien une demande en cours.
 */
data class RelationCheckNote(@StringRes val text: Int, val kind: FeedbackToastKind) {
    companion object {
        fun of(outcome: RelationCheckAskOutcome): RelationCheckNote = when (outcome) {
            RelationCheckAskOutcome.ASKED -> RelationCheckNote(R.string.relation_check_requested, FeedbackToastKind.SUCCESS)
            RelationCheckAskOutcome.TOO_SOON -> RelationCheckNote(R.string.relation_check_too_soon, FeedbackToastKind.SUCCESS)
            RelationCheckAskOutcome.FORBIDDEN -> RelationCheckNote(R.string.relation_check_forbidden, FeedbackToastKind.ERROR)
            RelationCheckAskOutcome.UNAVAILABLE -> RelationCheckNote(R.string.relation_check_unavailable, FeedbackToastKind.ERROR)
            RelationCheckAskOutcome.OFFLINE -> RelationCheckNote(R.string.relation_check_offline, FeedbackToastKind.ERROR)
            RelationCheckAskOutcome.FAILED -> RelationCheckNote(R.string.relation_check_failed, FeedbackToastKind.ERROR)
        }
    }
}
