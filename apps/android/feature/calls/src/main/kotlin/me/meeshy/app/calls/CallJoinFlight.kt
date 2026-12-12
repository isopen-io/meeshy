package me.meeshy.app.calls

import me.meeshy.sdk.model.call.CallJoinResult

/** Une fin locale demandée pendant l'attente de l'accusé de `call:join`, avec la raison qu'elle portera. */
internal data class CallOwedEnd(val reason: String?)

/**
 * Le `call:join` d'un décroché en vol (#23376, web #22196) : l'appel [callId] de la génération [generation], et la fin
 * [owedEnd] demandée pendant l'attente. Chaque décroché ouvre son propre vol, que sa coroutine garde jusqu'à l'accusé :
 * un décroché suivant n'efface donc pas la dette d'un vol encore en attente.
 */
internal class CallJoinFlight(val callId: String, val generation: Int) {

    /** La première fin demandée fait foi, comme [CallEndReconciler.end] : un refus (`rejected`) n'est jamais écrasé. */
    var owedEnd: CallOwedEnd? = null
        private set

    fun owe(end: CallOwedEnd) {
        if (owedEnd == null) owedEnd = end
    }

    /** Le même appel est rejoint depuis par un décroché encore en vol : sa fin, s'il en doit une, est la sienne (#23462). */
    fun rejoinedBy(pending: List<CallJoinFlight>): Boolean =
        pending.any { it.callId == callId && it.generation != generation }

    companion object {
        /**
         * Les refus de `call:join` qui prouvent l'appel fini ou absent (#23462, web `REFUS_QUI_PROUVE_LA_FIN`) :
         * `CALL_NOT_FOUND` et `CALL_ENDED` (`CallService.joinCall`), `CALL_NOT_ACTIVE` gardé pour la parité web.
         */
        val CALL_GONE_CODES = setOf("CALL_ENDED", "CALL_NOT_FOUND", "CALL_NOT_ACTIVE")

        /**
         * La fin reste due sauf refus qui prouve l'appel fini ou absent. La passerelle code TOUTE exception de
         * `call:join` (`parseCallHandlerError`) : `RATE_LIMIT_EXCEEDED`, `INTERNAL`, ou « Participant not found after
         * joining », levé après la jointure, ont pu laisser l'appel vivant, et un `call:end` en trop y est sans effet.
         */
        fun endStaysDue(result: CallJoinResult): Boolean = when (result) {
            is CallJoinResult.Success -> true
            is CallJoinResult.Failure -> result.code !in CALL_GONE_CODES
        }
    }
}
