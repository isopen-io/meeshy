package me.meeshy.sdk.model.story

import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import me.meeshy.sdk.model.net.SharedRead

/**
 * Les relectures du plateau de stories, une à la fois (#26655) : ceux qui relisent ensemble partagent la même, et une
 * coupure est rattrapée par une lecture partie APRÈS elle. Deux écrans qui entendent la même reconnexion, ou un lien
 * qui clignote, ne font donc qu'une lecture par fenêtre de [CATCH_UP_WINDOW_MILLIS] ; la coupure tombée dans la fenêtre
 * se rattrape à son terme, jamais perdue.
 *
 * [read] lève quand la lecture échoue : un échec ne rattrape rien, et celui qui la portait le reçoit. [owner] est le
 * compte au nom duquel on lit.
 */
public class StoryTrayReads(
    private val now: () -> Long,
    private val owner: () -> String?,
    private val read: suspend () -> Unit,
) {
    private class Done(val reader: String?, val rank: Long, val departedAt: Long)

    private val shared = SharedRead<Unit>(freshForMillis = 0, now = now, owner = owner)
    private val departures = AtomicLong()
    private val turn = Mutex()

    @Volatile
    private var last: Done? = null

    /** Le geste relit toujours, ou attend la lecture déjà partie. `false` quand celle-ci, partagée, a échoué. */
    public suspend fun reread(): Boolean = shared.get(force = true) {
        val departing = Done(owner(), departures.incrementAndGet(), now())
        read()
        last = departing
    } != null

    /**
     * Le serveur vient d'apprendre quelque chose qu'une lecture déjà partie ne porte pas (ma story publiée) : revient
     * quand une lecture partie après cet appel a abouti, sans attendre de fenêtre.
     */
    public suspend fun readAnew() {
        val reader = owner()
        val departedBefore = departures.get()
        while (!isCaughtUp(reader, departedBefore)) reread()
    }

    /**
     * Le lien revient : aboutit avec une lecture partie après ce signal, la mienne ou celle d'un autre. Une lecture que
     * la coupure a surprise en route peut échouer sans l'emporter : celle qui rattrape part à sa suite.
     */
    public suspend fun catchUp() {
        val reader = owner()
        val departedBefore = departures.get()
        delay(SETTLE_MILLIS)
        turn.withLock {
            while (!isCaughtUp(reader, departedBefore)) {
                delay(untilNextCatchUp(reader))
                if (!isCaughtUp(reader, departedBefore)) reread()
            }
        }
    }

    /** Un compte parti entre-temps n'attend plus rien : le plateau de celui qui suit se lit pour lui-même. */
    private fun isCaughtUp(reader: String?, departedBefore: Long): Boolean =
        owner() != reader || last.let { it != null && it.reader == reader && it.rank > departedBefore }

    private fun untilNextCatchUp(reader: String?): Long {
        val done = last?.takeIf { it.reader == reader } ?: return 0
        val age = now() - done.departedAt
        return if (age in 0 until CATCH_UP_WINDOW_MILLIS) CATCH_UP_WINDOW_MILLIS - age else 0
    }

    public companion object {
        public const val CATCH_UP_WINDOW_MILLIS: Long = 10_000L

        /** Le temps que tous les écrans aient entendu la même reconnexion. */
        private const val SETTLE_MILLIS = 200L
    }
}
