package me.meeshy.sdk.unwell

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.unwell.UnwellClearedReason
import me.meeshy.sdk.model.unwell.UnwellEvent
import me.meeshy.sdk.model.unwell.UnwellRosterSnapshot
import me.meeshy.sdk.model.unwell.UnwellState
import me.meeshy.sdk.model.unwell.UnwellStoredState
import org.junit.Test

/** Le magasin des malaises servis (#18749) : socket, levée poussée, rattrapage, compte, cache, expiration. */
class UnwellRepositoryTest {

    private class MemoryCache(var stored: UnwellRosterSnapshot? = null) : UnwellRosterCache {
        override fun read(): UnwellRosterSnapshot? = stored

        override fun write(snapshot: UnwellRosterSnapshot?) {
            stored = snapshot
        }
    }

    private class Harness(scope: TestScope, val cache: MemoryCache = MemoryCache()) {
        val events = MutableSharedFlow<UnwellEvent>(extraBufferCapacity = 8)
        val connected = MutableStateFlow(false)
        var viewer: String? = "me"
        var now: Long = 1_000L
        var snapshot: suspend () -> List<UnwellState>? = { emptyList() }
        val repository = UnwellRepository(
            UnwellSources(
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

    private fun state(userId: String = "u2", expires: Long = 10_000L) = UnwellState(userId, 900L, expires)

    @Test
    fun `un etat recu s'affiche, cleared l'efface, et une levee poussee aussi`() = runTest {
        val h = Harness(this)
        testScheduler.runCurrent()
        h.events.emit(UnwellEvent.Declared(state(), null))
        testScheduler.runCurrent()
        assertThat(h.repository.stateOf("u2").first()?.sinceMillis).isEqualTo(900L)
        h.events.emit(UnwellEvent.Cleared("u2", UnwellClearedReason.BETTER))
        testScheduler.runCurrent()
        assertThat(h.repository.stateOf("u2").first()).isNull()

        h.events.emit(UnwellEvent.Declared(state(userId = "u3"), null))
        testScheduler.runCurrent()
        h.repository.clearFromPush("u3")
        assertThat(h.repository.stateOf("u3").first()).isNull()
    }

    @Test
    fun `un etat dont expiresAt est passe ne s'affiche plus, et mon propre etat jamais`() = runTest {
        val h = Harness(this)
        testScheduler.runCurrent()
        h.events.emit(UnwellEvent.Declared(state(expires = 2_000L), null))
        h.events.emit(UnwellEvent.Declared(state(userId = "me"), null))
        testScheduler.runCurrent()
        assertThat(h.repository.stateOf("me").first()).isNull()
        assertThat(h.repository.roster.value.byUser).doesNotContainKey("me")
        h.now = 2_000L
        assertThat(h.repository.stateOf("u2").first()).isNull()
    }

    @Test
    fun `seule l'annonce servie atteint la pastille, jamais une levee ni mon propre etat`() = runTest {
        val h = Harness(this)
        val seen = mutableListOf<UnwellNotice>()
        val job = launch { h.repository.notices.collect { seen += it } }
        testScheduler.runCurrent()
        h.events.emit(UnwellEvent.Declared(state(), null))
        h.events.emit(UnwellEvent.Declared(state(), 950L))
        h.events.emit(UnwellEvent.Declared(state(userId = "me"), 950L))
        h.events.emit(UnwellEvent.Cleared("u2", UnwellClearedReason.BETTER))
        testScheduler.runCurrent()
        assertThat(seen).containsExactly(UnwellNotice("u2", 950L))
        job.cancel()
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
        val stored = listOf(UnwellStoredState("u2", "1970-01-01T00:00:00.900Z", "1970-01-01T00:00:10Z"))
        assertThat(Harness(this, MemoryCache(UnwellRosterSnapshot("me", stored))).repository.roster.value.byUser.keys).containsExactly("u2")
        assertThat(Harness(this, MemoryCache(UnwellRosterSnapshot("other", stored))).repository.roster.value.byUser).isEmpty()
    }

    @Test
    fun `un etat tombe a son expiration, en memoire et sur le disque, sans autre evenement`() = runTest {
        val h = Harness(this)
        testScheduler.runCurrent()
        h.events.emit(UnwellEvent.Declared(state(userId = "tot", expires = 2_000L), null))
        h.events.emit(UnwellEvent.Declared(state(userId = "tard", expires = 10_000L), null))
        testScheduler.runCurrent()
        h.now = 2_000L
        testScheduler.advanceTimeBy(1_000L)
        testScheduler.runCurrent()
        assertThat(h.repository.roster.value.byUser.keys).containsExactly("tard")
        assertThat(h.cache.stored?.items?.map { it.userId }).containsExactly("tard")
    }
}
