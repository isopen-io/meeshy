package me.meeshy.sdk.conversation

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class PrefetchAccountGuardTest {

    private fun TestScope.prefetcher(reader: FakePrefetchReader, store: FakePrefetchStore) =
        ConversationListMessagePrefetcher(reader, store, StandardTestDispatcher(testScheduler))

    private fun request(ids: List<String>, owner: String = "u1", stillOwner: () -> Boolean) =
        MessagePrefetchRequest(ids.map { candidate(it) }, owner, stillOwner)

    @Test
    fun `un compte qui n est plus actif ne declenche aucune requete`() = runTest {
        val reader = FakePrefetchReader()
        val prefetcher = prefetcher(reader, FakePrefetchStore())
        prefetcher.schedule(request(listOf("a", "b"), stillOwner = { false }))
        prefetcher.waitUntilIdle()
        assertThat(reader.requested).isEmpty()
    }

    @Test
    fun `un identifiant de compte vide ne declenche aucune requete`() = runTest {
        val reader = FakePrefetchReader()
        val prefetcher = prefetcher(reader, FakePrefetchStore())
        prefetcher.schedule(request(listOf("a"), owner = "", stillOwner = { true }))
        prefetcher.waitUntilIdle()
        assertThat(reader.requested).isEmpty()
    }

    @Test
    fun `un changement de compte en cours de passe arrete la passe, et rien n en est retenu`() = runTest {
        var active = true
        val network = CompletableDeferred<Unit>()
        val reader = FakePrefetchReader(gate = network, onRead = { active = false })
        val prefetcher = prefetcher(reader, FakePrefetchStore())
        prefetcher.schedule(request((1..8).map { "c$it" }, stillOwner = { active }))
        runCurrent()
        network.complete(Unit)
        prefetcher.waitUntilIdle()
        // The first batch of four was already in flight; the second batch never starts.
        assertThat(reader.requested).hasSize(4)

        active = true
        prefetcher.schedule(request(listOf("c1"), stillOwner = { true }))
        prefetcher.waitUntilIdle()
        assertThat(reader.requested.last()).isEqualTo("c1")
        assertThat(reader.requested).hasSize(5)
    }
}
