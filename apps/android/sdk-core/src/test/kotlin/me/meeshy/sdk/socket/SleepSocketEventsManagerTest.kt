package me.meeshy.sdk.socket

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestCoroutineScheduler
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.sleep.SleepAnnouncementKind
import me.meeshy.sdk.model.sleep.SleepEvent
import me.meeshy.sdk.model.sleep.SleepSource
import me.meeshy.sdk.model.sleep.SleepStateValue
import me.meeshy.sdk.model.socket.SocketEventNames
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Les événements descendants du sommeil (#18740) atteignent leur flux typé, à travers le vrai décodeur. */
@RunWith(RobolectricTestRunner::class)
class SleepSocketEventsManagerTest {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true; explicitNulls = false; coerceInputValues = true }
    private val scheduler = TestCoroutineScheduler()
    private val awa = "64b7f0c2a1b2c3d4e5f60718"
    private val state = """{"userId":"$awa","state":"awake","since":"2026-11-30T06:05:00.000Z","source":"inferred","expiresAt":"2026-11-30T18:05:00.000Z"}"""

    private fun wired(): Pair<SleepSocketEventsManager, Map<String, (Array<Any>) -> Unit>> {
        val handlers = mutableMapOf<String, (Array<Any>) -> Unit>()
        val socket: SocketManager = mockk(relaxed = true)
        every { socket.on(any(), any()) } answers { handlers[firstArg()] = secondArg() }
        val router = SocketEventRouter(SocketEventRegistrar { event, callback -> socket.on(event, callback) }, StandardTestDispatcher(scheduler))
        return SleepSocketEventsManager(router, json).also { it.attach() } to handlers
    }

    private fun Map<String, (Array<Any>) -> Unit>.deliver(event: String, payload: String) {
        getValue(event).invoke(arrayOf(JSONObject(payload)))
        scheduler.advanceUntilIdle()
    }

    @Test
    fun `les deux evenements descendants sont ecoutes`() {
        val (_, handlers) = wired()
        assertThat(handlers.keys).containsAtLeast(SocketEventNames.SLEEP_UPDATED, SocketEventNames.SLEEP_CLEARED)
    }

    @Test
    fun `sleep updated porte l'etat et l'annonce du reveil`() = runTest {
        val (manager, handlers) = wired()
        manager.events.test {
            handlers.deliver(SocketEventNames.SLEEP_UPDATED, """{"userId":"$awa","state":$state,"announcement":{"kind":"woke","at":"2026-11-30T06:05:00.000Z"}}""")
            val event = awaitItem() as SleepEvent.Updated
            assertThat(event.state.state).isEqualTo(SleepStateValue.AWAKE)
            assertThat(event.state.source).isEqualTo(SleepSource.INFERRED)
            assertThat(event.announcement?.kind).isEqualTo(SleepAnnouncementKind.WOKE)
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `une annonce inconnue garde l'etat, une charge hors contrat n'atteint pas le flux`() = runTest {
        val (manager, handlers) = wired()
        manager.events.test {
            handlers.deliver(SocketEventNames.SLEEP_UPDATED, """{"userId":"$awa","state":{"userId":"$awa","state":"asleep"}}""")
            handlers.deliver(SocketEventNames.SLEEP_UPDATED, """{"userId":"$awa","state":$state,"announcement":{"kind":"yawned","at":"2026-11-30T06:05:00.000Z"}}""")
            val kept = awaitItem() as SleepEvent.Updated
            assertThat(kept.announcement).isNull()
            handlers.deliver(SocketEventNames.SLEEP_CLEARED, """{"userId":"$awa"}""")
            assertThat(awaitItem()).isEqualTo(SleepEvent.Cleared(awa))
            cancelAndIgnoreRemainingEvents()
        }
    }
}
