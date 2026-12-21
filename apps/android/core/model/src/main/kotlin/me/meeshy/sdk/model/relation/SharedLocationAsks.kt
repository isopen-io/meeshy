package me.meeshy.sdk.model.relation

/**
 * Ce qu'est devenue une demande de position (#22679), iso `SharedLocationRequestOutcome` (iOS) : 429 une demande est déjà
 * partie il y a peu, 403 la personne ne reçoit pas de demande de moi, 404 la passerelle ne la sert pas encore.
 */
public enum class SharedLocationRequestOutcome {
    SENT,
    TOO_SOON,
    CLOSED,
    NOT_SERVED,
    OFFLINE,
    FAILED,
    ;

    public companion object {
        public fun of(httpStatus: Int?): SharedLocationRequestOutcome = when (httpStatus) {
            TOO_MANY_REQUESTS -> TOO_SOON
            FORBIDDEN -> CLOSED
            NOT_FOUND -> NOT_SERVED
            else -> FAILED
        }

        private const val FORBIDDEN = 403
        private const val NOT_FOUND = 404
        private const val TOO_MANY_REQUESTS = 429
    }
}

/** Ce que la carte dit d'une demande qui n'a pas abouti comme prévu (iso `SharedLocationAskFeedback`). */
public enum class SharedLocationAskFeedback {
    ALREADY_ASKED,
    CLOSED,
    UNAVAILABLE,
    OFFLINE,
    FAILED,
    ;

    /** Une demande fermée par la personne ne se dit pas : son bouton disparaît, sans raison. */
    public val isSaid: Boolean get() = this != CLOSED
}

/**
 * REDEMANDER (#22679), iso `SharedLocationAskCenter` (iOS, #19204, #19476) : UNE demande par personne. Le geste se voit
 * aussitôt ([begin]), le réseau confirme ([settle]) ; un échec le défait et se dit. Une personne qui ferme la demande perd
 * son bouton, sans raison dite ; une passerelle qui ne la sert pas les retire tous. Immuable : chaque transition rend un
 * nouvel état.
 */
public data class SharedLocationAsks(
    val asked: Set<String> = emptySet(),
    val closed: Set<String> = emptySet(),
    val isServed: Boolean = true,
) {
    /** Le bouton existe et la demande n'est pas déjà partie. */
    public fun canAsk(userId: String): Boolean = isServed && userId !in closed && userId !in asked

    /** Le bouton existe encore pour cette personne (demandée ou non). */
    public fun offers(userId: String): Boolean = isServed && userId !in closed

    public fun begin(userId: String): SharedLocationAsks = copy(asked = asked + userId)

    public fun settle(userId: String, outcome: SharedLocationRequestOutcome): Pair<SharedLocationAsks, SharedLocationAskFeedback?> =
        when (outcome) {
            SharedLocationRequestOutcome.SENT -> this to null
            SharedLocationRequestOutcome.TOO_SOON -> this to SharedLocationAskFeedback.ALREADY_ASKED
            SharedLocationRequestOutcome.CLOSED -> copy(asked = asked - userId, closed = closed + userId) to SharedLocationAskFeedback.CLOSED
            SharedLocationRequestOutcome.NOT_SERVED -> copy(asked = asked - userId, isServed = false) to SharedLocationAskFeedback.UNAVAILABLE
            SharedLocationRequestOutcome.OFFLINE -> copy(asked = asked - userId) to SharedLocationAskFeedback.OFFLINE
            SharedLocationRequestOutcome.FAILED -> copy(asked = asked - userId) to SharedLocationAskFeedback.FAILED
        }
}
