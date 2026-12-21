package me.meeshy.sdk.model.battery

/** L'issue d'un « Tu as la charge ? » envoyé : la passerelle borne la demande, l'interface dit pourquoi. */
public enum class BatteryAskOutcome {
    SENT,
    TOO_SOON,
    FORBIDDEN,
    UNAVAILABLE;

    public companion object {
        /** Un refus de la passerelle (REST ou accusé socket), lu par son code ; tout code inconnu est « indisponible ». */
        public fun ofRefusal(code: String?): BatteryAskOutcome = when (code) {
            "BATTERY_PULL_TOO_SOON", "BATTERY_RATE_LIMITED" -> TOO_SOON
            "BATTERY_PULL_FORBIDDEN" -> FORBIDDEN
            else -> UNAVAILABLE
        }
    }
}

/** L'issue d'une réponse : [DONE] quand la demande est close (répondue, ou déjà partie : `BATTERY_ASK_GONE`). */
public enum class BatteryAskAnswerOutcome {
    DONE,
    FAILED;

    public companion object {
        public fun ofRefusal(code: String?): BatteryAskAnswerOutcome =
            if (code == BatteryAskContract.ASK_GONE) DONE else FAILED
    }
}

/**
 * LA DEMANDE À MONTRER (réduction PURE) : la modale « X demande si tu as la charge » ne montre qu'une demande à la fois,
 * la plus récente. Une demande close ici — répondue OU fermée — ne revient jamais, qu'elle arrive de nouveau par la
 * socket ou par le toucher de la notification ; une demande périmée (`BATTERY_ASK_TTL_SECONDS`) ne s'ouvre pas.
 */
public data class BatteryAskInbox(
    val pending: BatteryAsk? = null,
    val closed: Set<String> = emptySet(),
) {
    public fun offer(ask: BatteryAsk, nowMillis: Long): BatteryAskInbox {
        val id = ask.askId.lowercase()
        if (id in closed) return this
        val askedAt = ask.askedAtMillis
        if (askedAt != null && nowMillis - askedAt > BatteryAskContract.TTL_SECONDS * MILLIS_PER_SECOND) return this
        return copy(pending = ask)
    }

    /** Répondue ou fermée : elle sort, et ne revient plus. */
    public fun close(askId: String): BatteryAskInbox {
        val id = askId.lowercase()
        val stillPending = pending?.takeUnless { it.askId.lowercase() == id }
        return copy(pending = stillPending, closed = (closed + id).toList().takeLast(MAX_CLOSED).toSet())
    }

    private companion object {
        const val MILLIS_PER_SECOND = 1_000L
        const val MAX_CLOSED = 64
    }
}
