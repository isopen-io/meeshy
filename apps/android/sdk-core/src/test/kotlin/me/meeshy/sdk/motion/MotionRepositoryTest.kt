package me.meeshy.sdk.motion

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.motion.MotionEvent
import me.meeshy.sdk.model.motion.MotionMode
import me.meeshy.sdk.model.motion.MotionRoster
import me.meeshy.sdk.model.motion.MotionRosterSnapshot
import me.meeshy.sdk.model.motion.MotionState
import org.junit.Test

/** Le magasin du mode (#18742) : socket, rattrapage à chaque connexion, compte, cache-first, jamais mon propre état. */
class MotionRepositoryTest {

    private class MemoryCache(var stored: MotionRosterSnapshot? = null) : MotionRosterCache {
        override fun read(): MotionRosterSnapshot? = stored

        override fun write(snapshot: MotionRosterSnapshot?) {
            stored = snapshot
        }
    }

    private class Harness(scope: TestScope, val cache: MemoryCache = MemoryCache(), nowMs: Long = 0L) {
        val events = MutableSharedFlow<MotionEvent>(extraBufferCapacity = 8)
        val connected = MutableStateFlow(false)
        var snapshot: suspend () -> List<MotionState>? = { emptyList() }
        val repository = MotionRepository(
            MotionSources(
                events = events,
                connected = connected,
                snapshot = { snapshot() },
                viewerId = { "me" },
                cache = cache,
                now = { nowMs },
            ),
            StandardTestDispatcher(scope.testScheduler),
        )
    }

    private fun state(userId: String = "awa", mode: MotionMode = MotionMode.WALKING, expires: Long = 1_000L) =
        MotionState(userId, mode, 10L, expires)

    @Test
    fun `updated remplace, cleared retire, mon etat n'entre jamais`() = runTest {
        val h = Harness(this)
        testScheduler.runCurrent()
        h.events.emit(MotionEvent.Updated(state()))
        h.events.emit(MotionEvent.Updated(state(mode = MotionMode.AUTOMOTIVE)))
        h.events.emit(MotionEvent.Updated(state(userId = "me")))
        testScheduler.runCurrent()
        assertThat(h.repository.roster.value.stateOf("awa", 0L)?.mode).isEqualTo(MotionMode.AUTOMOTIVE)
        assertThat(h.repository.roster.value.byUser.keys).containsExactly("awa")
        h.events.emit(MotionEvent.Cleared("awa"))
        testScheduler.runCurrent()
        assertThat(h.repository.roster.value.stateOf("awa", 0L)).isNull()
    }

    @Test
    fun `un rattrapage parti avant un cleared ne ressuscite rien`() = runTest {
        val h = Harness(this)
        val gate = CompletableDeferred<List<MotionState>>()
        h.snapshot = { gate.await() }
        testScheduler.runCurrent()
        h.connected.value = true
        testScheduler.runCurrent()
        h.events.emit(MotionEvent.Cleared("awa"))
        testScheduler.runCurrent()
        gate.complete(listOf(state(), state(userId = "jo"), state(userId = "me")))
        testScheduler.runCurrent()
        assertThat(h.repository.roster.value.byUser.keys).containsExactly("jo")
    }

    @Test
    fun `le dernier roster se peint a froid sans les etats expires, et le changement de compte vide tout`() = runTest {
        val roster = MotionRoster().apply(MotionEvent.Updated(state(expires = 500L))).apply(MotionEvent.Updated(state(userId = "jo", expires = 50L)))
        val cache = MemoryCache(MotionRosterSnapshot.of("me", roster))
        val h = Harness(this, cache, nowMs = 100L)
        assertThat(h.repository.roster.value.byUser.keys).containsExactly("awa")
        h.repository.clear()
        assertThat(h.repository.roster.value.byUser).isEmpty()
        assertThat(cache.stored).isNull()
    }
}
