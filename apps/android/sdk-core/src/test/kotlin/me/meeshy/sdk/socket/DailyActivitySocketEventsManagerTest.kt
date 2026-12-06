package me.meeshy.sdk.socket

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestCoroutineScheduler
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.dailyactivity.DailyActivityEvent
import me.meeshy.sdk.model.socket.SocketEventNames
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Les événements descendants de mes pas du jour (#18750) atteignent leur flux typé, à travers le vrai décodeur. */
@RunWith(RobolectricTestRunner::class)
class DailyActivitySocketEventsManagerTest {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true; explicitNulls = false; coerceInputValues = true }
    private val scheduler = TestCoroutineScheduler()
    private val awa = "64b7f0c2a1b2c3d4e5f60718"

    private fun wired(): Pair<DailyActivitySocketEventsManager, Map<String, (Array<Any>) -> Unit>> {
        val handlers = mutableMapOf<String, (Array<Any>) -> Unit>()
        val socket: SocketManager = mockk(relaxed = true)
        every { socket.on(any(), any()) } answers { handlers[firstArg()] = secondArg() }
        val router = SocketEventRouter(SocketEventRegistrar { event, callback -> socket.on(event, callback) }, StandardTestDispatcher(scheduler))
        return DailyActivitySocketEventsManager(router, json).also { it.attach() } to handlers
    }

    private fun Map<String, (Array<Any>) -> Unit>.deliver(event: String, payload: String) {
        getValue(event).invoke(arrayOf(JSONObject(payload)))
        scheduler.advanceUntilIdle()
    }

    @Test
    fun `les deux evenements descendants sont ecoutes`() {
        val (_, handlers) = wired()
        assertThat(handlers.keys).containsAtLeast(SocketEventNames.ACTIVITY_UPDATED, SocketEventNames.ACTIVITY_CLEARED)
    }

    @Test
    fun `activity updated porte l'etat, un etat illisible retire l'etat tenu`() = runTest {
        val (manager, handlers) = wired()
        manager.events.test {
            handlers.deliver(
                SocketEventNames.ACTIVITY_UPDATED,
                """{"userId":"$awa","state":{"userId":"$awa","day":"2026-12-04","steps":6400,"distanceMeters":4200,
                "updatedAt":"2026-12-04T14:10:00.000Z","expiresAt":"2026-12-05T01:00:00.000Z"}}""",
            )
            val event = awaitItem() as DailyActivityEvent.Updated
            assertThat(event.state.steps).isEqualTo(6400)
            handlers.deliver(SocketEventNames.ACTIVITY_UPDATED, """{"userId":"$awa","state":{"steps":"beaucoup"}}""")
            assertThat(awaitItem()).isEqualTo(DailyActivityEvent.Cleared(awa))
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `activity cleared efface, et une charge sans personne n'atteint rien`() = runTest {
        val (manager, handlers) = wired()
        manager.events.test {
            handlers.deliver(SocketEventNames.ACTIVITY_CLEARED, """{}""")
            handlers.deliver(SocketEventNames.ACTIVITY_CLEARED, """{"userId":"$awa"}""")
            assertThat(awaitItem()).isEqualTo(DailyActivityEvent.Cleared(awa))
            cancelAndIgnoreRemainingEvents()
        }
    }
}
