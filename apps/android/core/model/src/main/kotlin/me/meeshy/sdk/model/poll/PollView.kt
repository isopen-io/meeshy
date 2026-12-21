package me.meeshy.sdk.model.poll

import kotlin.math.roundToInt
import me.meeshy.sdk.model.isoToEpochMillisOrNull

/**
 * LES LOIS PURES DU SONDAGE À L'ÉCRAN (#21277) — miroir de `apps/web/src/lib/polls/poll-view.ts` et des fonctions pures
 * de `apps/web/src/lib/api/polls.ts` : la part d'une option, le choix que produit un toucher, l'état ouvert ou clos, le
 * décompte optimiste, son retour arrière et la fusion d'un décompte poussé.
 */
public object PollView {

    /** La part d'une option parmi les votants, en pour cent arrondi ; aucun votant ⇒ 0. */
    public fun share(votes: Int, totalVoters: Int): Int =
        if (totalVoters <= 0) 0 else (votes * 100.0 / totalVoters).roundToInt()

    /** Choix unique : l'option touchée remplace le choix, retouchée elle le retire. Choix multiple : elle se coche ou se décoche. */
    public fun toggleChoice(current: List<String>, optionId: String, multiple: Boolean): List<String> {
        val chosen = optionId in current
        if (!multiple) return if (chosen) emptyList() else listOf(optionId)
        return if (chosen) current - optionId else current + optionId
    }

    /** Ni fermé, ni échu. Une échéance illisible ferme : on n'offre pas un vote que le serveur refuserait. */
    public fun isOpen(poll: PollResults, nowMillis: Long): Boolean {
        if (poll.closedAt != null) return false
        val closesAt = poll.closesAt ?: return true
        val deadline = isoToEpochMillisOrNull(closesAt) ?: return false
        return deadline > nowMillis
    }

    /** Le décompte que le geste produit : la voix quitte l'ancien choix, rejoint le nouveau ; le votant se compte une fois. */
    public fun withMyChoice(results: PollResults, optionIds: List<String>): PollResults {
        val before = results.myOptionIds.toSet()
        val after = optionIds.toSet()
        val mine = results.options.map { it.id }.filter { it in after }
        return results.copy(
            options = results.options.map { option ->
                val shift = (if (option.id in after) 1 else 0) - (if (option.id in before) 1 else 0)
                option.copy(votes = (option.votes + shift).coerceAtLeast(0))
            },
            totalVoters = (results.totalVoters + voted(mine.toSet()) - voted(before)).coerceAtLeast(0),
            myOptionIds = mine,
        )
    }

    /**
     * LE RETOUR ARRIÈRE d'un geste refusé : le cache encore tel que le geste l'a posé revient entier ; un décompte poussé
     * pendant le vol se garde, mais le choix du lecteur y redevient celui d'avant — sauf si un geste plus récent l'a
     * changé depuis.
     */
    public fun rolledBack(now: PollResults?, placed: PollResults, before: PollResults): PollResults? {
        if (now == null) return null
        if (now == placed) return before
        if (now.myOptionIds != placed.myOptionIds) return now
        return now.copy(myOptionIds = before.myOptionIds)
    }

    /** `poll:voted` / `poll:closed` — les décomptes poussés ; le choix du lecteur reste le sien. */
    public fun pushed(known: PollResults, pushed: PollResults): PollResults = pushed.copy(myOptionIds = known.myOptionIds)

    private fun voted(ids: Set<String>): Int = if (ids.isEmpty()) 0 else 1
}
