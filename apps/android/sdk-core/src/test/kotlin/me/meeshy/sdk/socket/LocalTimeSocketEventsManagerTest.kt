package me.meeshy.sdk.socket

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestCoroutineScheduler
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.localtime.LocalTimeAnnouncementKind
import me.meeshy.sdk.model.localtime.LocalTimeEvent
import me.meeshy.sdk.model.localtime.LocalTimeState
import me.meeshy.sdk.model.socket.SocketEventNames
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Les événements descendants de l'heure locale (#18739) atteignent leur flux typé, à travers le vrai décodeur. */
@RunWith(RobolectricTestRunner::class)
class LocalTimeSocketEventsManagerTest {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true; explicitNulls = false; coerceInputValues = true }
    private val scheduler = TestCoroutineScheduler()
    private val awa = "64b7f0c2a1b2c3d4e5f60718"

    private fun wired(): Pair<LocalTimeSocketEventsManager, Map<String, (Array<Any>) -> Unit>> {
        val handlers = mutableMapOf<String, (Array<Any>) -> Unit>()
        val socket: SocketManager = mockk(relaxed = true)
        every { socket.on(any(), any()) } answers { handlers[firstArg()] = secondArg() }
        val router = SocketEventRouter(SocketEventRegistrar { event, callback -> socket.on(event, callback) }, StandardTestDispatcher(scheduler))
        return LocalTimeSocketEventsManager(router, json).also { it.attach() } to handlers
    }

    private fun Map<String, (Array<Any>) -> Unit>.deliver(event: String, payload: String) {
        getValue(event).invoke(arrayOf(JSONObject(payload)))
        scheduler.advanceUntilIdle()
    }

    @Test
    fun `les deux evenements descendants sont ecoutes`() {
        val (_, handlers) = wired()
        assertThat(handlers.keys).containsAtLeast(SocketEventNames.LOCAL_TIME_UPDATED, SocketEventNames.LOCAL_TIME_CLEARED)
    }

    @Test
    fun `local-time updated porte le fuseau et l'annonce de la SyncPill`() = runTest {
        val (manager, handlers) = wired()
        manager.events.test {
            handlers.deliver(
                SocketEventNames.LOCAL_TIME_UPDATED,
                """{"userId":"$awa","state":{"userId":"$awa","timeZone":"Asia/Tokyo"},"announcement":{"kind":"changed","at":"2026-11-30T10:00:00.000Z"}}""",
            )
            val event = awaitItem() as LocalTimeEvent.Updated
            assertThat(event.state).isEqualTo(LocalTimeState(awa, "Asia/Tokyo"))
            assertThat(event.announcement?.kind).isEqualTo(LocalTimeAnnouncementKind.CHANGED)
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `une charge hors contrat n'atteint pas le flux, la suivante passe`() = runTest {
        val (manager, handlers) = wired()
        manager.events.test {
            handlers.deliver(SocketEventNames.LOCAL_TIME_UPDATED, """{"userId":"$awa","state":{"userId":"$awa"}}""")
            handlers.deliver(SocketEventNames.LOCAL_TIME_CLEARED, """{"userId":"$awa"}""")
            assertThat(awaitItem()).isEqualTo(LocalTimeEvent.Cleared(awa))
            cancelAndIgnoreRemainingEvents()
        }
    }
}
