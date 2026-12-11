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

    companion object {
        /**
         * La fin reste due sauf refus CODÉ de la passerelle : accusé reçu ou délai dépassé (la jointure a pu passer),
         * socket absente ou accusé illisible (l'appel sonne encore côté serveur). Un refus codé (`CALL_ENDED`,
         * `NOT_A_PARTICIPANT`…) dit que la salle n'a pas reçu ce socket : rien à fermer.
         */
        fun endStaysDue(result: CallJoinResult): Boolean = when (result) {
            is CallJoinResult.Success -> true
            is CallJoinResult.Failure -> result.code == null
        }
    }
}
