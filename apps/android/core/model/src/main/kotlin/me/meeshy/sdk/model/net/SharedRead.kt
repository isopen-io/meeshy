package me.meeshy.sdk.model.net

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred

/**
 * UNE LECTURE À LA FOIS, PARTAGÉE PAR CEUX QUI L'ATTENDENT — puis réutilisée pendant [freshForMillis] (#26653, #26652).
 *
 * Quatre écrans qui demandent la même liste au même moment ne coûtent qu'une requête. [invalidate] oublie la réponse ET
 * la lecture en route : un événement arrivé pendant l'aller-retour ne doit pas être recouvert par une réponse partie avant
 * lui, donc la prochaine demande repart. Un échec (`null`) n'est jamais retenu.
 *
 * [owner] est le compte au nom duquel on lit : la réponse d'un compte n'est jamais remise à un autre.
 */
public class SharedRead<T : Any>(
    private val freshForMillis: Long,
    private val now: () -> Long,
    private val owner: () -> String?,
) {
    private sealed interface Outcome<out T> {
        data class Answered<T>(val value: T?) : Outcome<T>

        /** Celui qui portait la lecture est parti (écran fermé) : un de ceux qui l'attendaient la reprend. */
        data object Abandoned : Outcome<Nothing>
    }

    private class Reading<T>(val owner: String?) {
        val outcome = CompletableDeferred<Outcome<T>>()
        var answeredAt: Long? = null
    }

    private val lock = Any()
    private var current: Reading<T>? = null

    /** La réponse partagée, ou celle de [read] ; [force] refuse une réponse déjà rendue, jamais une lecture en route. */
    public suspend fun get(force: Boolean = false, read: suspend () -> T?): T? {
        while (true) {
            val (reading, mine) = join(force)
            if (mine) return carry(reading, read)
            val outcome = reading.outcome.await()
            if (outcome is Outcome.Answered) return outcome.value
        }
    }

    public fun invalidate() {
        synchronized(lock) { current = null }
    }

    private fun join(force: Boolean): Pair<Reading<T>, Boolean> {
        val asker = owner()
        return synchronized(lock) {
            val shared = current?.takeIf { it.owner == asker && isUsable(it, force) }
            (shared ?: Reading<T>(asker).also { current = it }) to (shared == null)
        }
    }

    private fun isUsable(reading: Reading<T>, force: Boolean): Boolean {
        val answeredAt = reading.answeredAt ?: return true
        return !force && now() - answeredAt in 0 until freshForMillis
    }

    private suspend fun carry(reading: Reading<T>, read: suspend () -> T?): T? = try {
        read().also { settle(reading, Outcome.Answered(it)) }
    } catch (cancelled: CancellationException) {
        settle(reading, Outcome.Abandoned)
        throw cancelled
    } catch (failure: Exception) {
        settle(reading, Outcome.Answered(null))
        throw failure
    }

    private fun settle(reading: Reading<T>, outcome: Outcome<T>) {
        synchronized(lock) {
            reading.answeredAt = now()
            val kept = (outcome as? Outcome.Answered)?.value != null
            if (!kept && current === reading) current = null
        }
        reading.outcome.complete(outcome)
    }
}
