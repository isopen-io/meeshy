package me.meeshy.sdk.localtime

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.localtime.LocalTimeAnnouncement
import me.meeshy.sdk.model.localtime.LocalTimeAnnouncementKind
import me.meeshy.sdk.model.localtime.LocalTimeEvent
import me.meeshy.sdk.model.localtime.LocalTimeRoster
import me.meeshy.sdk.model.localtime.LocalTimeRosterSnapshot
import me.meeshy.sdk.model.localtime.LocalTimeState
import org.junit.Test

/** Le magasin de l'heure locale (#18739) : socket, rattrapage à chaque connexion, compte, cache-first. */
class LocalTimeRepositoryTest {

    private class MemoryCache(var stored: LocalTimeRosterSnapshot? = null) : LocalTimeRosterCache {
        override fun read(): LocalTimeRosterSnapshot? = stored

        override fun write(snapshot: LocalTimeRosterSnapshot?) {
            stored = snapshot
        }
    }

    private class Harness(scope: TestScope, val cache: MemoryCache = MemoryCache()) {
        val events = MutableSharedFlow<LocalTimeEvent>(extraBufferCapacity = 8)
        val connected = MutableStateFlow(false)
        var viewer: String? = "me"
        var snapshot: suspend () -> List<LocalTimeState>? = { emptyList() }
        val repository = LocalTimeRepository(
            LocalTimeSources(
                events = events,
                connected = connected,
                snapshot = { snapshot() },
                viewerId = { viewer },
                cache = cache,
            ),
            StandardTestDispatcher(scope.testScheduler),
        )
    }

    private val changed = LocalTimeAnnouncement(LocalTimeAnnouncementKind.CHANGED, 11L)

    private fun updated(userId: String = "awa", zone: String = "Asia/Tokyo", announcement: LocalTimeAnnouncement? = null) =
        LocalTimeEvent.Updated(LocalTimeState(userId, zone), announcement)

    @Test
    fun `updated remplace le fuseau tenu et cleared le retire`() = runTest {
        val h = Harness(this)
        testScheduler.runCurrent()
        h.events.emit(updated(zone = "Europe/Paris"))
        h.events.emit(updated(zone = "Asia/Tokyo"))
        testScheduler.runCurrent()
        assertThat(h.repository.roster.value.timeZoneOf("awa")).isEqualTo("Asia/Tokyo")

        h.events.emit(LocalTimeEvent.Cleared("awa"))
        testScheduler.runCurrent()
        assertThat(h.repository.roster.value.timeZoneOf("awa")).isNull()
    }

    @Test
    fun `seule une annonce servie atteint la pastille, avec le nouveau fuseau, jamais la mienne`() = runTest {
        val h = Harness(this)
        val seen = mutableListOf<LocalTimeNotice>()
        val job = launch { h.repository.notices.collect { seen += it } }
        testScheduler.runCurrent()
        h.events.emit(updated())
        h.events.emit(updated(zone = "America/New_York", announcement = changed))
        h.events.emit(updated(userId = "me", announcement = changed))
        testScheduler.runCurrent()
        assertThat(seen).containsExactly(LocalTimeNotice("awa", "America/New_York", changed))
        assertThat(h.repository.roster.value.timeZoneOf("me")).isNull()
        job.cancel()
    }

    @Test
    fun `chaque connexion rattrape, sans ressusciter ce qu'un cleared a retire entre-temps`() = runTest {
        val h = Harness(this)
        val gate = CompletableDeferred<List<LocalTimeState>>()
        h.snapshot = { gate.await() }
        testScheduler.runCurrent()
        h.connected.value = true
        testScheduler.runCurrent()

        h.events.emit(LocalTimeEvent.Cleared("awa"))
        testScheduler.runCurrent()
        gate.complete(listOf(LocalTimeState("awa", "Asia/Tokyo"), LocalTimeState("ben", "Europe/Paris")))
        testScheduler.runCurrent()

        assertThat(h.repository.roster.value.byUser).containsExactly("ben", "Europe/Paris")
    }

    @Test
    fun `un rattrapage servi a un autre compte est jete`() = runTest {
        val h = Harness(this)
        h.snapshot = { h.viewer = "other"; listOf(LocalTimeState("awa", "Asia/Tokyo")) }
        h.repository.catchUp()
        assertThat(h.repository.roster.value.byUser).isEmpty()
    }

    @Test
    fun `au demarrage a froid, le roster range du meme compte se peint sans attendre le reseau`() = runTest {
        val roster = LocalTimeRoster().apply(updated())
        val h = Harness(this, MemoryCache(LocalTimeRosterSnapshot.of("me", roster)))
        assertThat(h.repository.roster.value.timeZoneOf("awa")).isEqualTo("Asia/Tokyo")
        val foreign = Harness(this, MemoryCache(LocalTimeRosterSnapshot.of("other", roster)))
        assertThat(foreign.repository.roster.value.byUser).isEmpty()
    }

    @Test
    fun `chaque fuseau servi se range, et le changement de compte vide tout`() = runTest {
        val h = Harness(this)
        testScheduler.runCurrent()
        h.events.emit(updated())
        testScheduler.runCurrent()
        assertThat(h.cache.stored?.restore("me")?.timeZoneOf("awa")).isEqualTo("Asia/Tokyo")

        h.repository.clear()
        testScheduler.runCurrent()
        assertThat(h.repository.roster.value.byUser).isEmpty()
        assertThat(h.cache.stored?.restore("me")?.byUser.orEmpty()).isEmpty()
    }
}
