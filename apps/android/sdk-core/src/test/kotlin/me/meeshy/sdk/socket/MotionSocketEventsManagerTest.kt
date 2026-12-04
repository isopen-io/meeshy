package me.meeshy.sdk.socket

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestCoroutineScheduler
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.motion.MotionEvent
import me.meeshy.sdk.model.motion.MotionMode
import me.meeshy.sdk.model.socket.SocketEventNames
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Les événements descendants du mode de déplacement (#18742) atteignent leur flux typé, à travers le vrai décodeur. */
@RunWith(RobolectricTestRunner::class)
class MotionSocketEventsManagerTest {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true; explicitNulls = false; coerceInputValues = true }
    private val scheduler = TestCoroutineScheduler()
    private val awa = "64b7f0c2a1b2c3d4e5f60718"

    private fun state(mode: String) = """{"userId":"$awa","mode":"$mode","since":"2026-11-30T08:10:00.000Z","expiresAt":"2026-11-30T08:50:00.000Z"}"""

    private fun wired(): Pair<MotionSocketEventsManager, Map<String, (Array<Any>) -> Unit>> {
        val handlers = mutableMapOf<String, (Array<Any>) -> Unit>()
        val socket: SocketManager = mockk(relaxed = true)
        every { socket.on(any(), any()) } answers { handlers[firstArg()] = secondArg() }
        val router = SocketEventRouter(SocketEventRegistrar { event, callback -> socket.on(event, callback) }, StandardTestDispatcher(scheduler))
        return MotionSocketEventsManager(router, json).also { it.attach() } to handlers
    }

    private fun Map<String, (Array<Any>) -> Unit>.deliver(event: String, payload: String) {
        getValue(event).invoke(arrayOf(JSONObject(payload)))
        scheduler.advanceUntilIdle()
    }

    @Test
    fun `les deux evenements descendants sont ecoutes`() {
        val (_, handlers) = wired()
        assertThat(handlers.keys).containsAtLeast(SocketEventNames.MOTION_UPDATED, SocketEventNames.MOTION_CLEARED)
    }

    @Test
    fun `motion updated porte le mode, un mode inconnu retire l'etat, cleared retire`() = runTest {
        val (manager, handlers) = wired()
        manager.events.test {
            handlers.deliver(SocketEventNames.MOTION_UPDATED, """{"userId":"$awa","state":${state("automotive")}}""")
            assertThat((awaitItem() as MotionEvent.Updated).state.mode).isEqualTo(MotionMode.AUTOMOTIVE)
            handlers.deliver(SocketEventNames.MOTION_UPDATED, """{"userId":"$awa","state":${state("hovering")}}""")
            assertThat(awaitItem()).isEqualTo(MotionEvent.Cleared(awa))
            handlers.deliver(SocketEventNames.MOTION_CLEARED, """{"userId":"$awa"}""")
            assertThat(awaitItem()).isEqualTo(MotionEvent.Cleared(awa))
            cancelAndIgnoreRemainingEvents()
        }
    }
}
