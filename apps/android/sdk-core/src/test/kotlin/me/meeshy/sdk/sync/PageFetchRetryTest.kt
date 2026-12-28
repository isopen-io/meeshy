package me.meeshy.sdk.sync

import com.google.common.truth.Truth.assertThat
import java.io.IOException
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.delay
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.conversation.ConversationSyncException
import org.junit.Test

class PageFetchRetryTest {

    @Test
    fun `a page that fails twice is delivered on the third attempt after 1 s then 2 s`() = runTest {
        val calls = AtomicInteger()
        val waits = mutableListOf<Long>()
        val result = fetchPageWithRetry(waitMillis = { waits += it }) {
            if (calls.incrementAndGet() < 3) throw IOException("flaky") else "page"
        }
        assertThat(result.getOrNull()).isEqualTo("page")
        assertThat(waits).containsExactly(1_000L, 2_000L).inOrder()
    }

    @Test
    fun `a page that never answers is lost after three attempts`() = runTest {
        val calls = AtomicInteger()
        val result = fetchPageWithRetry(waitMillis = {}) { calls.incrementAndGet(); throw IOException("down") }
        assertThat(result.isFailure).isTrue()
        assertThat(calls.get()).isEqualTo(3)
    }

    private suspend fun requestsFor(status: Int): Int {
        val calls = AtomicInteger()
        fetchPageWithRetry(waitMillis = {}) { calls.incrementAndGet(); throw ConversationSyncException("refused", status) }
        return calls.get()
    }

    @Test
    fun `a page the network layer already replayed is not asked again`() = runTest {
        listOf(429, 502, 503, 504).forEach { assertThat(requestsFor(it)).isEqualTo(1) }
    }

    @Test
    fun `a page the gateway got wrong is still asked three times, the network layer never replays a 500`() = runTest {
        assertThat(requestsFor(500)).isEqualTo(3)
    }

    @Test
    fun `at most four pages are in flight and a lost page leaves the others untouched`() = runTest {
        val inFlight = AtomicInteger()
        val peak = AtomicInteger()
        val delivered = fetchPagesInParallel(pages = (1..9).toList(), waitMillis = {}) { page ->
            peak.accumulateAndGet(inFlight.incrementAndGet()) { a, b -> maxOf(a, b) }
            delay(10)
            inFlight.decrementAndGet()
            if (page == 5) throw IOException("lost") else page * 10
        }
        assertThat(peak.get()).isEqualTo(4)
        assertThat(delivered.keys).containsExactly(1, 2, 3, 4, 6, 7, 8, 9)
        assertThat(delivered[3]).isEqualTo(30)
    }
}
