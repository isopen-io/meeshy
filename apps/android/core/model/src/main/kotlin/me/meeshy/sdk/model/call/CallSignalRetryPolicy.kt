package me.meeshy.sdk.model.call

/**
 * La livraison au moins une fois de l'offre et de la réponse SDP (§6.3, H3), miroir de iOS `CallSdpSignaler` /
 * `QualityThresholds` : 3 essais d'offre, 4 de réponse, délai initial 0,5 s doublé à chaque échec.
 */
object CallSignalRetryPolicy {
    const val OFFER_MAX_ATTEMPTS = 3
    const val ANSWER_TOTAL_ATTEMPTS = 4
    const val INITIAL_DELAY_MS = 500L

    /** Attente avant l'essai [attempt] (2 = premier retry) : 0,5 s, 1 s, 2 s… */
    fun delayBeforeMs(attempt: Int, initialMs: Long = INITIAL_DELAY_MS): Long =
        if (attempt <= 1) 0L else initialMs shl (attempt - 2)

    /** Délai du chien de garde « l'offre n'est jamais venue » après le décroché (iOS 30 s). */
    const val OFFER_NEVER_CAME_TIMEOUT_MS = CallRules.OFFER_TIMEOUT_MS
}

/**
 * La livraison au moins une fois d'UN signal SDP : [send] rend `true` quand la passerelle a acquitté. Au plus
 * [maxAttempts] envois, séparés par [CallSignalRetryPolicy.delayBeforeMs] ; un ACK met fin à la boucle, l'épuisement
 * aussi, en silence (jamais une fin d'appel : une ancienne passerelle sans ACK reçoit des renvois bornés, puis plus rien).
 * Le rejeu garde le même `negotiationId` : c'est le même signal, pas une nouvelle époque. [isCurrent] est relu avant
 * chaque envoi (iOS `generation >= negotiationId`) : un signal qu'une époque plus récente a remplacé ne part plus.
 * Annulable (coroutine).
 */
object CallSdpRedelivery {
    suspend fun deliver(
        maxAttempts: Int,
        initialDelayMs: Long = CallSignalRetryPolicy.INITIAL_DELAY_MS,
        pause: suspend (Long) -> Unit,
        isCurrent: () -> Boolean = { true },
        send: suspend () -> Boolean,
    ): Boolean {
        for (attempt in 1..maxAttempts) {
            val wait = CallSignalRetryPolicy.delayBeforeMs(attempt, initialDelayMs)
            if (wait > 0) pause(wait)
            if (!isCurrent()) return false
            if (send()) return true
        }
        return false
    }
}
