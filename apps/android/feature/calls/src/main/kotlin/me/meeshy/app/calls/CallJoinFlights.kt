package me.meeshy.app.calls

import me.meeshy.sdk.model.call.CallJoinAckParser
import me.meeshy.sdk.model.call.CallJoinResult

/**
 * Les jointures (`call:join`) qui attendent leur accusé, et la fin que l'utilisateur leur a demandée entre-temps
 * (#22519, web #22196). Un `call:end` émis pendant l'attente court avec la jointure : la passerelle peut ne rien trouver
 * à quitter puis créer la participation, fantôme. Le raccroché s'inscrit donc ici et part une fois l'accusé reçu, si
 * [mayHaveJoined] — jamais sur un refus explicite ni socket hors ligne.
 */
internal class CallJoinFlights {

    /** Une jointure lancée pour [callId] ; [owedEnd] est la fin demandée pendant son attente. */
    class Flight internal constructor(val callId: String) {
        internal var owedEnd: OwedEnd? = null
        internal var settled = false
    }

    /** La fin due à une jointure abandonnée, avec la raison du geste (`rejected` pour un refus). */
    data class OwedEnd(val reason: String?)

    private var current: Flight? = null

    /** Une jointure part pour [callId] : elle devient celle qu'un raccroché attend. */
    fun open(callId: String): Flight = Flight(callId).also { current = it }

    /** `true` quand une jointure de [callId] attend son accusé : la fin y est inscrite et ne part pas maintenant. */
    fun defer(callId: String, reason: String?): Boolean {
        val flight = current?.takeIf { it.callId == callId && !it.settled } ?: return false
        if (flight.owedEnd == null) flight.owedEnd = OwedEnd(reason)
        return true
    }

    /** Clôt [flight] (une seule fois) et rend la fin qui lui est due, `null` si personne n'a raccroché pendant l'attente. */
    fun settle(flight: Flight): OwedEnd? {
        if (flight.settled) return null
        flight.settled = true
        if (current === flight) current = null
        return flight.owedEnd
    }

    companion object {
        /** La passerelle a pu admettre la jointure : accusé positif, ou accusé perdu. Un refus n'a rien créé. */
        fun mayHaveJoined(result: CallJoinResult): Boolean =
            result is CallJoinResult.Success ||
                (result is CallJoinResult.Failure && result.code == null && result.message == CallJoinAckParser.NO_ACK)
    }
}
