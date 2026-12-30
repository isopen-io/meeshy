package me.meeshy.sdk.model.lock

/**
 * Les échecs d'un code, et ce qu'ils coûtent (#15076, miroir `ConversationPinThrottle` d'iOS) : rien pour les quatre
 * premiers, puis 30 s, doublées à chaque échec, une heure au plus. Dix mille essais coûtent alors plus d'un an.
 *
 * Gardée dans le coffre à côté du code : fermer l'app ne la remet pas à zéro. Instants en millisecondes.
 */
public data class ConversationPinThrottle(val failures: Int = 0, val lastFailureAt: Long? = null) {

    public fun retryDelay(now: Long): Long {
        val delay = delayAfter(failures)
        if (delay == 0L || lastFailureAt == null) return 0
        return (delay - (now - lastFailureAt).coerceAtLeast(0)).coerceAtLeast(0)
    }

    /**
     * Un dernier échec daté dans le FUTUR (horloge reculée) est ramené à maintenant : l'attente repart entière, au lieu de
     * durer jusqu'à la date d'origine.
     */
    public fun anchored(now: Long): ConversationPinThrottle =
        if (lastFailureAt != null && lastFailureAt > now) copy(lastFailureAt = now) else this

    public fun recordingFailure(now: Long): ConversationPinThrottle =
        ConversationPinThrottle(if (failures == Int.MAX_VALUE) failures else failures + 1, now)

    public val encoded: String get() = "$failures$SEPARATOR${lastFailureAt ?: 0}"

    public companion object {
        public const val FREE_FAILURES: Int = 4
        private const val BASE_DELAY_MS = 30_000L
        private const val MAX_DELAY_MS = 3_600_000L
        private const val MAX_DOUBLINGS = 20
        private const val SEPARATOR = ":"

        public fun delayAfter(failures: Int): Long =
            if (failures <= FREE_FAILURES) 0 else (BASE_DELAY_MS shl (failures - FREE_FAILURES - 1).coerceAtMost(MAX_DOUBLINGS)).coerceAtMost(MAX_DELAY_MS)

        public fun decode(stored: String): ConversationPinThrottle {
            val parts = stored.split(SEPARATOR)
            val failures = parts.first().toIntOrNull()?.takeIf { it >= 0 }
            val last = parts.getOrNull(1)?.toLongOrNull()
            return if (failures == null || last == null) ConversationPinThrottle() else ConversationPinThrottle(failures, last)
        }
    }
}

/** Le verdict d'un essai. [retryInMillis] : avant qu'un nouvel essai soit seulement examiné ; 0, tout de suite. */
public sealed interface PinAttemptOutcome {
    public val retryInMillis: Long

    public data object Granted : PinAttemptOutcome {
        override val retryInMillis: Long = 0
    }

    /** Examiné, et faux. */
    public data class Rejected(override val retryInMillis: Long = 0) : PinAttemptOutcome

    /** Pas même examiné : l'attente court encore. */
    public data class Throttled(override val retryInMillis: Long) : PinAttemptOutcome
}
