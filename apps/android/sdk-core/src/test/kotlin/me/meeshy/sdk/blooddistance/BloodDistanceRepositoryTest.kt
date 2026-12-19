package me.meeshy.sdk.blooddistance

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.blooddistance.BloodDistance
import me.meeshy.sdk.model.blooddistance.BloodDistanceBucket
import me.meeshy.sdk.model.blooddistance.BloodDistanceEvent
import me.meeshy.sdk.model.blooddistance.BloodDistanceRoster
import me.meeshy.sdk.model.blooddistance.BloodDistanceRosterSnapshot
import me.meeshy.sdk.model.blooddistance.BloodDistanceState
import org.junit.Test

/** Le magasin des distances (#18752) : socket, rattrapage à chaque connexion, compte, cache-first, jamais mon propre état. */
class BloodDistanceRepositoryTest {

    private class MemoryCache(var stored: BloodDistanceRosterSnapshot? = null) : BloodDistanceRosterCache {
        override fun read(): BloodDistanceRosterSnapshot? = stored

        override fun write(snapshot: BloodDistanceRosterSnapshot?) {
            stored = snapshot
        }
    }

    private class Harness(scope: TestScope, val cache: MemoryCache = MemoryCache(), nowMs: Long = 0L) {
        val events = MutableSharedFlow<BloodDistanceEvent>(extraBufferCapacity = 8)
        val connected = MutableStateFlow(false)
        var snapshot: suspend () -> List<BloodDistanceState>? = { emptyList() }
        var snapshotCalls = 0
        val repository = BloodDistanceRepository(
            BloodDistanceSources(
                events = events,
                connected = connected,
                snapshot = { snapshotCalls += 1; snapshot() },
                viewerId = { "me" },
                cache = cache,
                now = { nowMs },
            ),
            StandardTestDispatcher(scope.testScheduler),
        )
    }

    private fun state(userId: String = "awa", meters: Int = 3200, expires: Long = 1_000L) =
        BloodDistanceState(userId, BloodDistance(meters, BloodDistanceBucket.KM), 10L, expires)

    @Test
    fun `updated remplace, cleared retire, mon etat n'entre jamais`() = runTest {
        val h = Harness(this)
        testScheduler.runCurrent()
        h.events.emit(BloodDistanceEvent.Updated(state()))
        h.events.emit(BloodDistanceEvent.Updated(state(meters = 5000)))
        h.events.emit(BloodDistanceEvent.Updated(state(userId = "me")))
        testScheduler.runCurrent()
        assertThat(h.repository.roster.value.stateOf("awa", 0L)?.distance?.meters).isEqualTo(5000)
        assertThat(h.repository.roster.value.byUser.keys).containsExactly("awa")
        h.events.emit(BloodDistanceEvent.Cleared("awa"))
        testScheduler.runCurrent()
        assertThat(h.repository.roster.value.stateOf("awa", 0L)).isNull()
    }

    @Test
    fun `chaque reconnexion rattrape, et un rattrapage parti avant un cleared ne ressuscite rien`() = runTest {
        val h = Harness(this)
        val gate = CompletableDeferred<List<BloodDistanceState>>()
        h.snapshot = { gate.await() }
        testScheduler.runCurrent()
        h.connected.value = true
        testScheduler.runCurrent()
        h.events.emit(BloodDistanceEvent.Cleared("awa"))
        testScheduler.runCurrent()
        gate.complete(listOf(state(), state(userId = "jo"), state(userId = "me")))
        testScheduler.runCurrent()
        assertThat(h.repository.roster.value.byUser.keys).containsExactly("jo")
        h.connected.value = false
        testScheduler.runCurrent()
        h.connected.value = true
        testScheduler.runCurrent()
        assertThat(h.snapshotCalls).isEqualTo(2)
    }

    @Test
    fun `la derniere liste se peint a froid sans les etats expires, et le changement de compte vide tout`() = runTest {
        val roster = BloodDistanceRoster()
            .apply(BloodDistanceEvent.Updated(state(expires = 500L)))
            .apply(BloodDistanceEvent.Updated(state(userId = "jo", expires = 50L)))
        val cache = MemoryCache(BloodDistanceRosterSnapshot.of("me", roster))
        val h = Harness(this, cache, nowMs = 100L)
        assertThat(h.repository.roster.value.byUser.keys).containsExactly("awa")
        h.repository.clear()
        assertThat(h.repository.roster.value.byUser).isEmpty()
        assertThat(cache.stored).isNull()
    }
}
