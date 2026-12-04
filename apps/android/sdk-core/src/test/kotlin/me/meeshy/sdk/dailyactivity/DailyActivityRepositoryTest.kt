package me.meeshy.sdk.dailyactivity

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.dailyactivity.DailyActivityContract
import me.meeshy.sdk.model.dailyactivity.DailyActivityEvent
import me.meeshy.sdk.model.dailyactivity.DailyActivityRosterSnapshot
import me.meeshy.sdk.model.dailyactivity.DailyActivityState
import me.meeshy.sdk.model.dailyactivity.DailyActivityStoredState
import org.junit.Test

/** Le magasin des pas du jour servis (#18750) : socket, rattrapage, compte, cache, fin du jour de l'émetteur. */
class DailyActivityRepositoryTest {
    private val grace = DailyActivityContract.GRACE_AFTER_MIDNIGHT_MS

    private class MemoryCache(var stored: DailyActivityRosterSnapshot? = null) : DailyActivityRosterCache {
        override fun read(): DailyActivityRosterSnapshot? = stored

        override fun write(snapshot: DailyActivityRosterSnapshot?) {
            stored = snapshot
        }
    }

    private class Harness(scope: TestScope, val cache: MemoryCache = MemoryCache()) {
        val events = MutableSharedFlow<DailyActivityEvent>(extraBufferCapacity = 8)
        val connected = MutableStateFlow(false)
        var viewer: String? = "me"
        var now: Long = 1_000L
        var snapshot: suspend () -> List<DailyActivityState>? = { emptyList() }
        val repository = DailyActivityRepository(
            DailyActivitySources(
                events = events,
                connected = connected,
                snapshot = { snapshot() },
                viewerId = { viewer },
                cache = cache,
                now = { now },
                ticks = emptyFlow(),
            ),
            StandardTestDispatcher(scope.testScheduler),
        )
    }

    private fun state(userId: String = "u2", steps: Int = 6400, updated: Long = 900L, expires: Long = grace + 10_000L) =
        DailyActivityState(userId, "2026-12-04", steps, null, updated, expires)

    @Test
    fun `un etat recu s'affiche, un plus recent le remplace, cleared l'efface`() = runTest {
        val h = Harness(this)
        testScheduler.runCurrent()
        h.events.emit(DailyActivityEvent.Updated(state()))
        testScheduler.runCurrent()
        assertThat(h.repository.stateOf("u2").first()?.steps).isEqualTo(6400)
        h.events.emit(DailyActivityEvent.Updated(state(steps = 7000, updated = 950L)))
        testScheduler.runCurrent()
        assertThat(h.repository.stateOf("u2").first()?.steps).isEqualTo(7000)
        h.events.emit(DailyActivityEvent.Cleared("u2"))
        testScheduler.runCurrent()
        assertThat(h.repository.stateOf("u2").first()).isNull()
    }

    @Test
    fun `un etat dont le jour est fini ne s'affiche plus, et mon propre etat jamais`() = runTest {
        val h = Harness(this)
        testScheduler.runCurrent()
        h.events.emit(DailyActivityEvent.Updated(state(expires = grace + 2_000L)))
        h.events.emit(DailyActivityEvent.Updated(state(userId = "me")))
        testScheduler.runCurrent()
        assertThat(h.repository.stateOf("me").first()).isNull()
        assertThat(h.repository.roster.value.byUser).doesNotContainKey("me")
        h.now = 2_000L
        assertThat(h.repository.stateOf("u2").first()).isNull()
    }

    @Test
    fun `le rattrapage a la connexion fait foi, sans moi, et la deconnexion vide tout, cache compris`() = runTest {
        val h = Harness(this)
        h.snapshot = { listOf(state(userId = "u4"), state(userId = "me")) }
        testScheduler.runCurrent()
        h.connected.value = true
        testScheduler.runCurrent()
        assertThat(h.repository.roster.value.byUser.keys).containsExactly("u4")
        assertThat(h.cache.stored?.items?.map { it.userId }).containsExactly("u4")
        h.repository.clear()
        assertThat(h.repository.roster.value.byUser).isEmpty()
        assertThat(h.cache.stored).isNull()
    }

    @Test
    fun `le cache du compte se repeint au demarrage, celui d'un autre non`() = runTest {
        val stored = listOf(DailyActivityStoredState("u2", "2026-12-04", 6400, null, "1970-01-01T00:00:00.900Z", "1970-01-02T00:00:00Z"))
        assertThat(Harness(this, MemoryCache(DailyActivityRosterSnapshot("me", stored))).repository.roster.value.byUser.keys).containsExactly("u2")
        assertThat(Harness(this, MemoryCache(DailyActivityRosterSnapshot("other", stored))).repository.roster.value.byUser).isEmpty()
    }
}
