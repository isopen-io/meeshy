package me.meeshy.sdk.conversation

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.chat.HeldMessageWindow
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ConversationListMessagePrefetcherTest {

    private fun TestScope.prefetcher(reader: FakePrefetchReader, store: FakePrefetchStore) =
        ConversationListMessagePrefetcher(reader, store, StandardTestDispatcher(testScheduler))

    private fun request(ids: List<String>, owner: String = "u1", stillOwner: () -> Boolean = { true }) =
        MessagePrefetchRequest(ids.map { candidate(it) }, owner, stillOwner)

    @Test
    fun `au plus quatre requetes simultanees`() = runTest {
        val gate = CompletableDeferred<Unit>()
        val reader = FakePrefetchReader(gate = gate)
        val prefetcher = prefetcher(reader, FakePrefetchStore())
        prefetcher.schedule(request((1..10).map { "c$it" }))
        runCurrent()
        assertThat(reader.requested).hasSize(4)
        gate.complete(Unit)
        prefetcher.waitUntilIdle()
        assertThat(reader.requested).hasSize(10)
        assertThat(reader.maxConcurrent).isEqualTo(4)
    }

    @Test
    fun `une demande arrivee pendant la passe la suit et la plus recente remplace celle qui attendait`() = runTest {
        val gate = CompletableDeferred<Unit>()
        val reader = FakePrefetchReader(gate = gate)
        val prefetcher = prefetcher(reader, FakePrefetchStore())
        prefetcher.schedule(request(listOf("a")))
        runCurrent()
        prefetcher.schedule(request(listOf("b")))
        prefetcher.schedule(request(listOf("c")))
        gate.complete(Unit)
        prefetcher.waitUntilIdle()
        assertThat(reader.requested).containsExactly("a", "c").inOrder()
    }

    @Test
    fun `un echec n entre pas au registre et la passe suivante le retente`() = runTest {
        val failing = FakePrefetchReader(failing = setOf("a"))
        val prefetcher = prefetcher(failing, FakePrefetchStore())
        prefetcher.schedule(request(listOf("a", "b")))
        prefetcher.waitUntilIdle()
        prefetcher.schedule(request(listOf("a", "b")))
        prefetcher.waitUntilIdle()
        assertThat(failing.requested.count { it == "a" }).isEqualTo(2)
        assertThat(failing.requested.count { it == "b" }).isEqualTo(1)
    }

    @Test
    fun `une conversation courte deja rapportee n est pas redemandee`() = runTest {
        val reader = FakePrefetchReader()
        val store = FakePrefetchStore(mapOf("a" to HeldMessageWindow(2, setOf("m-a"), 1_000L)))
        val prefetcher = prefetcher(reader, store)
        prefetcher.schedule(request(listOf("a")))
        prefetcher.waitUntilIdle()
        prefetcher.schedule(request(listOf("a")))
        prefetcher.waitUntilIdle()
        assertThat(reader.requested).containsExactly("a")
    }

    @Test
    fun `chaque message recu en direct dans un fil court ne le fait pas relire`() = runTest {
        val store = FakePrefetchStore()
        val reader = FakePrefetchReader(onRead = { store.hold(it, HeldMessageWindow(2, setOf("m1"), 1_000L, isWindowRead = true)) })
        val prefetcher = prefetcher(reader, store)
        prefetcher.schedule(MessagePrefetchRequest(listOf(candidate("a", last = "m1")), "u1") { true })
        prefetcher.waitUntilIdle()

        listOf("m2", "m3", "cid_4").forEachIndexed { index, last ->
            store.hold("a", HeldMessageWindow(3 + index, setOf("m1", last), 1_000L, isWindowRead = true))
            prefetcher.schedule(MessagePrefetchRequest(listOf(candidate("a", last = last).copy(lastMessageAtMillis = 2_000L)), "u1") { true })
            prefetcher.waitUntilIdle()
        }

        assertThat(reader.requested).containsExactly("a")
    }

    @Test
    fun `une ligne qui annonce un message avant son ingestion attend le direct au lieu de relire`() = runTest {
        val store = FakePrefetchStore(mapOf("a" to HeldMessageWindow(20, setOf("m1"), 500L, isWindowRead = true)))
        val reader = FakePrefetchReader()
        val prefetcher = prefetcher(reader, store)

        prefetcher.schedule(MessagePrefetchRequest(listOf(candidate("a", last = "m2")), "u1") { true })
        runCurrent()
        store.hold("a", HeldMessageWindow(20, setOf("m1", "m2"), 1_000L, isWindowRead = true))
        prefetcher.waitUntilIdle()

        assertThat(reader.requested).isEmpty()
    }

    @Test
    fun `au demarrage suivant un fil court deja lu ne se redemande pas, celui qui a bouge si`() = runTest {
        val short = HeldMessageWindow(2, setOf("m-a"), 500L, isWindowRead = true)
        val reader = FakePrefetchReader()
        prefetcher(reader, FakePrefetchStore(mapOf("a" to short, "b" to short))).run {
            schedule(request(listOf("a", "b")))
            waitUntilIdle()
        }
        assertThat(reader.requested).containsExactly("b")
    }

    @Test
    fun `un message annonce que la page ne sert pas ne se redemande pas a chaque passe`() = runTest {
        val store = FakePrefetchStore()
        val reader = FakePrefetchReader(onRead = { store.hold(it, HeldMessageWindow(1, setOf("autre"), 500L, isWindowRead = true)) })
        val prefetcher = prefetcher(reader, store)
        repeat(3) {
            prefetcher.schedule(request(listOf("a")))
            prefetcher.waitUntilIdle()
        }
        assertThat(reader.requested).containsExactly("a")
    }

    @Test
    fun `une conversation dont la base detient un ecran est sautee`() = runTest {
        val reader = FakePrefetchReader()
        val store = FakePrefetchStore(mapOf("a" to HeldMessageWindow(25, setOf("m-a"), 1_000L)))
        prefetcher(reader, store).run {
            schedule(request(listOf("a", "b")))
            waitUntilIdle()
        }
        assertThat(reader.requested).containsExactly("b")
    }

    @Test
    fun `la reconnexion arme un rechargement consomme une seule fois`() = runTest {
        val prefetcher = prefetcher(FakePrefetchReader(), FakePrefetchStore())
        assertThat(prefetcher.takeReloadArm()).isFalse()
        prefetcher.armForNextReload()
        assertThat(prefetcher.takeReloadArm()).isTrue()
        assertThat(prefetcher.takeReloadArm()).isFalse()
        advanceUntilIdle()
    }
}
