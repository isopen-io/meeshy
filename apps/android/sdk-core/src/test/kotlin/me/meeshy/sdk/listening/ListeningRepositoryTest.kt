package me.meeshy.sdk.listening

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.relation.ListeningEvent
import me.meeshy.sdk.model.relation.NowPlayingCategory
import me.meeshy.sdk.model.relation.NowPlayingContract
import me.meeshy.sdk.model.relation.NowPlayingServed
import org.junit.Test

/** Le magasin des écoutes (vue Amis v2, A3) : socket, rattrapage à chaque connexion, échéance, compte, jamais ma propre écoute. */
class ListeningRepositoryTest {

    private class Harness(scope: TestScope) {
        val events = MutableSharedFlow<ListeningEvent>(extraBufferCapacity = 8)
        val connected = MutableStateFlow(false)
        var snapshot: suspend () -> List<NowPlayingServed>? = { emptyList() }
        var snapshotCalls = 0
        val repository = ListeningRepository(
            ListeningSources(
                events = events,
                connected = connected,
                snapshot = { snapshotCalls += 1; snapshot() },
                viewerId = { "me" },
                now = { scope.testScheduler.currentTime },
            ),
            StandardTestDispatcher(scope.testScheduler),
        )
    }

    private fun served(userId: String = "awa", title: String? = null, updatedAt: Long = 10L) = NowPlayingServed(
        userId = userId,
        category = NowPlayingCategory.MUSIC,
        title = title,
        source = null,
        updatedAtMillis = updatedAt,
        expiresAtMillis = updatedAt + NowPlayingContract.TTL_MILLIS,
    )

    @Test
    fun `changed remplace, cleared efface, ma propre ecoute n'entre jamais`() = runTest {
        val h = Harness(this)
        testScheduler.runCurrent()
        h.events.emit(ListeningEvent.Changed(served()))
        h.events.emit(ListeningEvent.Changed(served(title = "Flowers", updatedAt = 20L)))
        h.events.emit(ListeningEvent.Changed(served(userId = "me")))
        testScheduler.runCurrent()
        assertThat(h.repository.roster.value.byUser.keys).containsExactly("awa")
        assertThat(h.repository.roster.value.byUser.getValue("awa").title).isEqualTo("Flowers")
        h.events.emit(ListeningEvent.Cleared("awa"))
        testScheduler.runCurrent()
        assertThat(h.repository.roster.value.byUser).isEmpty()
    }

    @Test
    fun `chaque reconnexion rattrape, et un rattrapage parti avant un cleared ne ressuscite rien`() = runTest {
        val h = Harness(this)
        val gate = CompletableDeferred<List<NowPlayingServed>>()
        h.snapshot = { gate.await() }
        testScheduler.runCurrent()
        h.connected.value = true
        testScheduler.runCurrent()
        h.events.emit(ListeningEvent.Cleared("awa"))
        testScheduler.runCurrent()
        gate.complete(listOf(served(), served(userId = "jo"), served(userId = "me")))
        testScheduler.runCurrent()
        assertThat(h.repository.roster.value.byUser.keys).containsExactly("jo")
        h.snapshot = { emptyList() }
        h.connected.value = false
        testScheduler.runCurrent()
        h.connected.value = true
        testScheduler.runCurrent()
        assertThat(h.snapshotCalls).isEqualTo(2)
    }

    @Test
    fun `une ecoute s'eteint d'elle-meme a son echeance, sans evenement du serveur`() = runTest {
        val h = Harness(this)
        testScheduler.runCurrent()
        h.events.emit(ListeningEvent.Changed(served()))
        testScheduler.runCurrent()
        assertThat(h.repository.roster.value.byUser.keys).containsExactly("awa")
        testScheduler.advanceTimeBy(NowPlayingContract.TTL_MILLIS - 1)
        testScheduler.runCurrent()
        assertThat(h.repository.roster.value.byUser.keys).containsExactly("awa")
        testScheduler.advanceTimeBy(2)
        testScheduler.runCurrent()
        assertThat(h.repository.roster.value.byUser).isEmpty()
    }

    @Test
    fun `le changement de compte vide tout`() = runTest {
        val h = Harness(this)
        testScheduler.runCurrent()
        h.events.emit(ListeningEvent.Changed(served()))
        testScheduler.runCurrent()
        h.repository.clear()
        assertThat(h.repository.roster.value.byUser).isEmpty()
    }
}
