package me.meeshy.sdk.socket

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestCoroutineScheduler
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.socket.SocketEventNames
import me.meeshy.sdk.model.unwell.UnwellClearedReason
import me.meeshy.sdk.model.unwell.UnwellEvent
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Les événements descendants de « je ne me sens pas bien » (#18749) atteignent leur flux typé, à travers le vrai décodeur. */
@RunWith(RobolectricTestRunner::class)
class UnwellSocketEventsManagerTest {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true; explicitNulls = false; coerceInputValues = true }
    private val scheduler = TestCoroutineScheduler()
    private val awa = "64b7f0c2a1b2c3d4e5f60718"

    private fun wired(): Pair<UnwellSocketEventsManager, Map<String, (Array<Any>) -> Unit>> {
        val handlers = mutableMapOf<String, (Array<Any>) -> Unit>()
        val socket: SocketManager = mockk(relaxed = true)
        every { socket.on(any(), any()) } answers { handlers[firstArg()] = secondArg() }
        val router = SocketEventRouter(SocketEventRegistrar { event, callback -> socket.on(event, callback) }, StandardTestDispatcher(scheduler))
        return UnwellSocketEventsManager(router, json).also { it.attach() } to handlers
    }

    private fun Map<String, (Array<Any>) -> Unit>.deliver(event: String, payload: String) {
        getValue(event).invoke(arrayOf(JSONObject(payload)))
        scheduler.advanceUntilIdle()
    }

    @Test
    fun `les deux evenements descendants sont ecoutes`() {
        val (_, handlers) = wired()
        assertThat(handlers.keys).containsAtLeast(SocketEventNames.UNWELL_DECLARED, SocketEventNames.UNWELL_CLEARED)
    }

    @Test
    fun `unwell declared porte l'etat et l'annonce, un etat illisible retire l'etat tenu`() = runTest {
        val (manager, handlers) = wired()
        manager.events.test {
            handlers.deliver(
                SocketEventNames.UNWELL_DECLARED,
                """{"userId":"$awa","state":{"userId":"$awa","since":"2026-11-30T14:10:00.000Z","expiresAt":"2026-12-01T02:10:00.000Z"},
                "announcement":{"kind":"declared","at":"2026-11-30T14:10:00.000Z"}}""",
            )
            val event = awaitItem() as UnwellEvent.Declared
            assertThat(event.announcedAtMillis).isNotNull()
            handlers.deliver(SocketEventNames.UNWELL_DECLARED, """{"userId":"$awa","state":{"since":"hier"}}""")
            assertThat(awaitItem()).isEqualTo(UnwellEvent.Cleared(awa, reason = null))
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `unwell cleared porte sa raison, et une charge sans personne n'atteint rien`() = runTest {
        val (manager, handlers) = wired()
        manager.events.test {
            handlers.deliver(SocketEventNames.UNWELL_CLEARED, """{"reason":"better"}""")
            handlers.deliver(SocketEventNames.UNWELL_CLEARED, """{"userId":"$awa","reason":"better"}""")
            assertThat(awaitItem()).isEqualTo(UnwellEvent.Cleared(awa, UnwellClearedReason.BETTER))
            cancelAndIgnoreRemainingEvents()
        }
    }
}
