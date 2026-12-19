package me.meeshy.sdk.socket

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestCoroutineScheduler
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.relation.ListeningEvent
import me.meeshy.sdk.model.relation.NowPlayingCategory
import me.meeshy.sdk.model.socket.SocketEventNames
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Les événements descendants de l'écoute partagée atteignent leur flux typé, à travers le vrai décodeur. */
@RunWith(RobolectricTestRunner::class)
class NowPlayingSocketEventsManagerTest {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true; explicitNulls = false; coerceInputValues = true }
    private val scheduler = TestCoroutineScheduler()
    private val awa = "64b7f0c2a1b2c3d4e5f60718"

    private fun wired(): Pair<NowPlayingSocketEventsManager, Map<String, (Array<Any>) -> Unit>> {
        val handlers = mutableMapOf<String, (Array<Any>) -> Unit>()
        val socket: SocketManager = mockk(relaxed = true)
        every { socket.on(any(), any()) } answers { handlers[firstArg()] = secondArg() }
        val router = SocketEventRouter(SocketEventRegistrar { event, callback -> socket.on(event, callback) }, StandardTestDispatcher(scheduler))
        return NowPlayingSocketEventsManager(router, json).also { it.attach() } to handlers
    }

    private fun Map<String, (Array<Any>) -> Unit>.deliver(event: String, payload: String) {
        getValue(event).invoke(arrayOf(JSONObject(payload)))
        scheduler.advanceUntilIdle()
    }

    private fun changed(category: String, extra: String = "") =
        """{"userId":"$awa","category":"$category"$extra,"updatedAt":"2026-12-06T10:00:00.000Z","expiresAt":"2026-12-06T10:15:00.000Z"}"""

    @Test
    fun `les deux evenements descendants sont ecoutes`() {
        val (_, handlers) = wired()
        assertThat(handlers.keys).containsAtLeast(SocketEventNames.NOW_PLAYING_CHANGED, SocketEventNames.NOW_PLAYING_CLEARED)
    }

    @Test
    fun `changed porte l'ecoute tronquee, une categorie inconnue n'atteint rien, cleared efface`() = runTest {
        val (manager, handlers) = wired()
        manager.events.test {
            handlers.deliver(SocketEventNames.NOW_PLAYING_CHANGED, changed("music", ""","title":"Flowers","source":"Spotify""""))
            val first = (awaitItem() as ListeningEvent.Changed).served
            assertThat(first.category).isEqualTo(NowPlayingCategory.MUSIC)
            assertThat(first.title).isEqualTo("Flowers")
            handlers.deliver(SocketEventNames.NOW_PLAYING_CHANGED, changed("podcast"))
            handlers.deliver(SocketEventNames.NOW_PLAYING_CLEARED, """{"userId":"$awa"}""")
            assertThat(awaitItem()).isEqualTo(ListeningEvent.Cleared(awa))
            cancelAndIgnoreRemainingEvents()
        }
    }
}
