package me.meeshy.app.calls

import me.meeshy.sdk.model.call.CallJoinAckParser
import me.meeshy.sdk.model.call.CallJoinResult
import me.meeshy.sdk.socket.CallSignalManager

/** Une fin locale demandée pendant l'attente de l'accusé de `call:join`, avec la raison qu'elle portera. */
internal data class CallOwedEnd(val reason: String?)

/**
 * Le `call:join` d'un décroché en vol (#23376, web #22196) : l'appel [callId] de la génération [generation], et la fin
 * [owedEnd] demandée pendant l'attente. Chaque décroché ouvre son propre vol : [token] les distingue.
 */
internal data class CallJoinFlight(
    val callId: String,
    val generation: Int,
    val owedEnd: CallOwedEnd? = null,
    private val token: Any = Any(),
) {
    fun owing(end: CallOwedEnd): CallJoinFlight = copy(owedEnd = end)

    fun sameFlight(other: CallJoinFlight): Boolean = token === other.token

    companion object {
        /**
         * La fin reste due sauf refus de la passerelle : accusé reçu ou délai dépassé (la jointure a pu passer), socket
         * absente (l'appel sonne encore côté serveur). Un refus dit que la salle n'a pas reçu ce socket : rien à fermer.
         */
        fun endStaysDue(result: CallJoinResult): Boolean = when (result) {
            is CallJoinResult.Success -> true
            is CallJoinResult.Failure -> result.message == CallJoinAckParser.NO_ACK ||
                result.message == CallSignalManager.SOCKET_OFFLINE
        }
    }
}
