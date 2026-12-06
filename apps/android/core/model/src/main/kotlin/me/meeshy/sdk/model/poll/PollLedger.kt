package me.meeshy.sdk.model.poll

/**
 * LE REGISTRE DES SONDAGES CONNUS (#21277) — `messageId → résultats`, dans l'ordre où ils ont été rangés. Il sert le
 * cache d'abord (une bulle déjà vue se montre sans attendre) et reste BORNÉ : au-delà de [CAPACITY], le sondage rangé
 * depuis le plus longtemps s'oublie, et se relira à sa prochaine apparition.
 */
public object PollLedger {
    public const val CAPACITY: Int = 200

    public fun stored(ledger: Map<String, PollResults>, poll: PollResults, capacity: Int = CAPACITY): Map<String, PollResults> {
        val next = (ledger - poll.messageId) + (poll.messageId to poll)
        val excess = next.size - capacity
        return if (excess <= 0) next else next.entries.drop(excess).associate { it.toPair() }
    }
}
