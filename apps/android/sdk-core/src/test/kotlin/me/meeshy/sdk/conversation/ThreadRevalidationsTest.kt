package me.meeshy.sdk.conversation

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Test

/** #26651 — ouvrir un fil pendant qu'il se précharge : une seule lecture, sauf si celle d'avance a renoncé. */
@OptIn(ExperimentalCoroutinesApi::class)
class ThreadRevalidationsTest {

    private val key = ThreadRevalidations.Key("c1", ticket = null)

    @Test
    fun `une ouverture rejoint le prechargement en vol au lieu de relire`() = runTest {
        val flights = ThreadRevalidations()
        val gate = CompletableDeferred<Unit>()
        var openings = 0
        launch { flights.join(key, background = true) { gate.await() } }
        runCurrent()

        val opening = launch { flights.join(key) { openings += 1 } }
        runCurrent()
        assertThat(opening.isCompleted).isFalse()
        gate.complete(Unit)
        advanceUntilIdle()

        assertThat(opening.isCompleted).isTrue()
        assertThat(openings).isEqualTo(0)
    }

    @Test
    fun `un prechargement refuse ne devient pas l echec du lecteur, dont l ouverture lit a son tour`() = runTest {
        val flights = ThreadRevalidations()
        val gate = CompletableDeferred<Unit>()
        var openings = 0
        launch {
            runCatching {
                flights.join(key, background = true) {
                    gate.await()
                    throw MessageSyncException("429")
                }
            }
        }
        runCurrent()
        val opening = launch { flights.join(key) { openings += 1 } }
        runCurrent()
        gate.complete(Unit)
        advanceUntilIdle()

        assertThat(opening.isCompleted).isTrue()
        assertThat(openings).isEqualTo(1)
    }

    @Test
    fun `l echec d une ouverture atteint ceux qui l attendent, prechargement compris`() = runTest {
        val flights = ThreadRevalidations()
        val gate = CompletableDeferred<Unit>()
        val failures = mutableListOf<Throwable?>()
        launch {
            failures += runCatching {
                flights.join(key) {
                    gate.await()
                    throw MessageSyncException("hors ligne")
                }
            }.exceptionOrNull()
        }
        runCurrent()
        launch { failures += runCatching { flights.join(key, background = true) { error("jamais lu") } }.exceptionOrNull() }
        runCurrent()
        gate.complete(Unit)
        advanceUntilIdle()

        assertThat(failures.map { it?.message }).containsExactly("hors ligne", "hors ligne")
    }

    @Test
    fun `une lecture demandee pour d autres langues ne se rejoint pas`() = runTest {
        val flights = ThreadRevalidations()
        val gate = CompletableDeferred<Unit>()
        val read = mutableListOf<String>()
        launch { flights.join(key.copy(languages = "fr,es")) { gate.await(); read += "fr,es" } }
        runCurrent()

        launch { flights.join(key.copy(languages = "de,fr,es")) { read += "de,fr,es" } }
        launch { flights.join(key.copy(languages = "fr,es")) { error("rejoint") } }
        runCurrent()
        assertThat(read).containsExactly("de,fr,es")
        gate.complete(Unit)
        advanceUntilIdle()

        assertThat(read).containsExactly("de,fr,es", "fr,es").inOrder()
    }
}
