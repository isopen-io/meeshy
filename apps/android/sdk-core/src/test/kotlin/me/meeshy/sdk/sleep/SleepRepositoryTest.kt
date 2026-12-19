package me.meeshy.sdk.sleep

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.sleep.SleepAnnouncement
import me.meeshy.sdk.model.sleep.SleepAnnouncementKind
import me.meeshy.sdk.model.sleep.SleepEvent
import me.meeshy.sdk.model.sleep.SleepRoster
import me.meeshy.sdk.model.sleep.SleepRosterSnapshot
import me.meeshy.sdk.model.sleep.SleepSource
import me.meeshy.sdk.model.sleep.SleepState
import me.meeshy.sdk.model.sleep.SleepStateValue
import org.junit.Test

/** Le magasin du sommeil (#18740) : socket, rattrapage à chaque connexion, compte, cache-first, jamais mon propre état. */
class SleepRepositoryTest {

    private class MemoryCache(var stored: SleepRosterSnapshot? = null) : SleepRosterCache {
        override fun read(): SleepRosterSnapshot? = stored

        override fun write(snapshot: SleepRosterSnapshot?) {
            stored = snapshot
        }
    }

    private class Harness(scope: TestScope, val cache: MemoryCache = MemoryCache(), val nowMs: Long = 0L) {
        val events = MutableSharedFlow<SleepEvent>(extraBufferCapacity = 8)
        val connected = MutableStateFlow(false)
        var viewer: String? = "me"
        var snapshot: suspend () -> List<SleepState>? = { emptyList() }
        val repository = SleepRepository(
            SleepSources(
                events = events,
                connected = connected,
                snapshot = { snapshot() },
                viewerId = { viewer },
                cache = cache,
                now = { nowMs },
            ),
            StandardTestDispatcher(scope.testScheduler),
        )
    }

    private val woke = SleepAnnouncement(SleepAnnouncementKind.WOKE, 11L)

    private fun state(userId: String = "awa", value: SleepStateValue = SleepStateValue.ASLEEP, expires: Long = 1_000L) =
        SleepState(userId, value, 10L, SleepSource.INFERRED, expires)

    @Test
    fun `updated remplace l'etat tenu et cleared le retire`() = runTest {
        val h = Harness(this)
        testScheduler.runCurrent()
        h.events.emit(SleepEvent.Updated(state(), null))
        h.events.emit(SleepEvent.Updated(state(value = SleepStateValue.AWAKE), null))
        testScheduler.runCurrent()
        assertThat(h.repository.roster.value.stateOf("awa", 0L)?.state).isEqualTo(SleepStateValue.AWAKE)
        h.events.emit(SleepEvent.Cleared("awa"))
        testScheduler.runCurrent()
        assertThat(h.repository.roster.value.stateOf("awa", 0L)).isNull()
    }

    @Test
    fun `seule une annonce de reveil servie atteint la pastille, jamais la mienne`() = runTest {
        val h = Harness(this)
        val seen = mutableListOf<SleepNotice>()
        val job = launch { h.repository.notices.collect { seen += it } }
        testScheduler.runCurrent()
        h.events.emit(SleepEvent.Updated(state(), null))
        h.events.emit(SleepEvent.Updated(state(value = SleepStateValue.AWAKE), woke))
        h.events.emit(SleepEvent.Updated(state(userId = "me", value = SleepStateValue.AWAKE), woke))
        testScheduler.runCurrent()
        assertThat(seen).containsExactly(SleepNotice(state(value = SleepStateValue.AWAKE), woke))
        assertThat(h.repository.roster.value.byUser.keys).containsExactly("awa")
        job.cancel()
    }

    @Test
    fun `un rattrapage parti avant un cleared ne ressuscite rien, et n'apporte jamais mon etat`() = runTest {
        val h = Harness(this)
        val gate = CompletableDeferred<List<SleepState>>()
        h.snapshot = { gate.await() }
        testScheduler.runCurrent()
        h.connected.value = true
        testScheduler.runCurrent()
        h.events.emit(SleepEvent.Cleared("awa"))
        testScheduler.runCurrent()
        gate.complete(listOf(state(), state(userId = "jo"), state(userId = "me")))
        testScheduler.runCurrent()
        assertThat(h.repository.roster.value.byUser.keys).containsExactly("jo")
    }

    @Test
    fun `le dernier roster se peint a froid pour le meme compte, sans les etats expires, et le changement de compte vide tout`() = runTest {
        val roster = SleepRoster().apply(SleepEvent.Updated(state(expires = 500L), null)).apply(SleepEvent.Updated(state(userId = "jo", expires = 50L), null))
        val cache = MemoryCache(SleepRosterSnapshot.of("me", roster))
        val h = Harness(this, cache, nowMs = 100L)
        assertThat(h.repository.roster.value.byUser.keys).containsExactly("awa")
        h.repository.clear()
        assertThat(h.repository.roster.value.byUser).isEmpty()
        assertThat(cache.stored).isNull()
    }
}
