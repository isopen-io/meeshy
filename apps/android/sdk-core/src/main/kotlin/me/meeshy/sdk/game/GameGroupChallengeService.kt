package me.meeshy.sdk.game

import me.meeshy.sdk.model.game.GroupChallengeChoiceFailure
import me.meeshy.sdk.model.game.GroupChallengeRefusal
import me.meeshy.sdk.model.game.GroupChallengeWeek

/**
 * L'issue d'une lecture ou d'un choix du défi de groupe (#21074). Le refus a son propre code
 * (`GROUP_CHALLENGE_NOT_ALLOWED`), hors de `GameErrorCode` : il ne passe donc pas par [GameServiceResult.Refused].
 */
sealed interface GroupChallengeOutcome {
    data class Done(val week: GroupChallengeWeek) : GroupChallengeOutcome

    /** Le choix refusé, avec sa raison ; `null` si ce client ne la connaît pas. */
    data class Refused(val reason: GroupChallengeRefusal?) : GroupChallengeOutcome

    /** Coupure : rien n'est parti. */
    data object Offline : GroupChallengeOutcome

    /** Un serveur antérieur à #21062 ne sert pas ces routes : la section se tait. */
    data object Unavailable : GroupChallengeOutcome

    /** Tout le reste (5xx, réponse illisible, identifiant qu'on ne met pas dans un chemin). */
    data object Failed : GroupChallengeOutcome

    companion object {
        private const val NOT_FOUND = 404

        /** Un statut d'échec et son corps brut : le refus du défi, l'absence de la route, ou un échec. */
        fun ofFailure(httpStatus: Int, body: String?): GroupChallengeOutcome =
            when (val failure = GroupChallengeChoiceFailure.of(httpStatus, body)) {
                is GroupChallengeChoiceFailure.Refused -> Refused(failure.reason)
                GroupChallengeChoiceFailure.Other -> if (httpStatus == NOT_FOUND) Unavailable else Failed
            }
    }
}

/**
 * La semaine et le choix du défi de groupe (iOS `GameGroupChallengeServiceProviding`). Un contrat À PART, comme sur
 * iOS : les doubles des autres contrats n'ont pas à connaître ces routes.
 */
interface GameGroupChallengeServiceProviding {
    suspend fun fetchGroupChallengeWeek(conversationId: String): GroupChallengeOutcome

    /** Le [requestId] naît UNE fois par intention ; rejouer le même choix rend le même état. */
    suspend fun chooseGroupChallenge(conversationId: String, templateKey: String, requestId: String): GroupChallengeOutcome
}
