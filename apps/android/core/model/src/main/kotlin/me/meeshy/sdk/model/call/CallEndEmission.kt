package me.meeshy.sdk.model.call

/** Ce que décide [CallEndEmission.request] pour une demande de fin d'appel. */
sealed interface CallEndDecision {
    /** Demande sans effet : appel inconnu, ou fin déjà demandée (idempotence). */
    data object Ignore : CallEndDecision

    /** La fin part maintenant ; [reason] est déjà normalisée (ou absente). */
    data class Emit(val callId: String, val reason: String?) : CallEndDecision
}

/**
 * Les règles pures de l'émission de `call:end`, miroir de iOS `CallEndEmission` + `emitCallEndReliably` :
 *
 *  - la raison est reconnue ([normalizedReason]) : une raison hors schéma passerelle est retirée, la fin part quand même ;
 *  - idempotente : une seconde demande pour le même appel est sans effet (la fin ne repart pas deux fois) ;
 *  - rejouable : une fin est due ([unacknowledged]) tant que la passerelle ne l'a pas accusée ([acknowledged]), et rendue UNE
 *    fois par [replayOnReconnect] ; le rejeu ne repasse pas par [request].
 */
data class CallEndEmission(
    private val requested: List<String> = emptyList(),
    val ledger: CallPendingEndLedger = CallPendingEndLedger(),
) {
    fun request(callId: String, reason: String?): Pair<CallEndDecision, CallEndEmission> {
        if (callId.isBlank() || callId in requested) return CallEndDecision.Ignore to this
        val next = copy(requested = (requested + callId).takeLast(CAPACITY))
        return CallEndDecision.Emit(callId, normalizedReason(reason)) to next
    }

    /** La passerelle n'a pas encore accusé la fin : elle sera rejouée à la prochaine authentification. */
    fun unacknowledged(callId: String, reason: String?): CallEndEmission =
        copy(ledger = ledger.arm(callId, normalizedReason(reason)))

    /** La passerelle a accusé la fin : rien ne la rejoue plus. */
    fun acknowledged(callId: String): CallEndEmission = copy(ledger = ledger.settle(callId))

    /** La fin de [callId] est encore due à la passerelle. */
    fun owes(callId: String): Boolean = ledger.pending.any { it.callId == callId }

    /**
     * La personne rejoint [callId] : la fin encore due, rendue ici, viserait l'appel où elle revient. Elle n'est plus
     * rejouée, et raccrocher de nouveau compte comme une première demande.
     */
    fun joining(callId: String): Pair<CallPendingEnd?, CallEndEmission> =
        ledger.pending.firstOrNull { it.callId == callId } to
            copy(requested = requested - callId, ledger = ledger.settle(callId))

    /** Toutes les fins à rejouer, dans l'ordre d'armement ; chacune n'est rendue qu'une fois. */
    fun replayOnReconnect(): Pair<List<CallPendingEnd>, CallEndEmission> {
        val (entries, rest) = ledger.drain()
        return entries to copy(ledger = rest)
    }

    companion object {
        const val CAPACITY: Int = 64
        const val REJECTED: String = "rejected"
        private val SCHEMA = Regex("^[a-z]+(_[a-z]+)*$")

        /** `socketEndCallSchema` : minuscules et underscores ; tout le reste est une raison inconnue, donc absente. */
        fun normalizedReason(raw: String?): String? = raw?.trim()?.takeIf { SCHEMA.matches(it) }
    }
}
