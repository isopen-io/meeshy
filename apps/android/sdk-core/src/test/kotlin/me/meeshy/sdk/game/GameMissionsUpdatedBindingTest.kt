package me.meeshy.sdk.game

import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestCoroutineScheduler
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import me.meeshy.sdk.socket.SocketEventRegistrar
import me.meeshy.sdk.socket.SocketEventRouter
import me.meeshy.sdk.socket.SocketManager
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** `game:missions-updated` retient l'instant du dernier geste arrivé hors de la plage de « Pour toi » (#21268). */
@RunWith(RobolectricTestRunner::class)
class GameMissionsUpdatedBindingTest {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true; explicitNulls = false; coerceInputValues = true }
    private val scheduler = TestCoroutineScheduler()
    private val dispatcher = StandardTestDispatcher(scheduler)
    private var now = 1_000L

    private fun wired(): Pair<GameMissionsUpdatedBinding, Map<String, (Array<Any>) -> Unit>> {
        val handlers = mutableMapOf<String, (Array<Any>) -> Unit>()
        val socket: SocketManager = mockk(relaxed = true)
        every { socket.on(any(), any()) } answers { handlers[firstArg()] = secondArg() }
        val router = SocketEventRouter(SocketEventRegistrar { event, callback -> socket.on(event, callback) }, dispatcher)
        return GameMissionsUpdatedBinding(router, json) { now } to handlers
    }

    @Test
    fun `un geste hors plage est retenu a son instant, une charge ordinaire ne l'efface pas`() = runTest(dispatcher) {
        val (binding, handlers) = wired()
        binding.attach()
        scheduler.advanceUntilIdle()
        assertThat(binding.personalOutsideAt.value).isNull()

        handlers.getValue("game:missions-updated").invoke(arrayOf(JSONObject("""{"dayKey":"2026-12-01"}""")))
        scheduler.advanceUntilIdle()
        assertThat(binding.personalOutsideAt.value).isNull()

        now = 5_000L
        handlers.getValue("game:missions-updated").invoke(arrayOf(JSONObject("""{"dayKey":"2026-12-01","personalOutsideWindow":true}""")))
        scheduler.advanceUntilIdle()
        assertThat(binding.personalOutsideAt.value).isEqualTo(5_000L)

        now = 9_000L
        handlers.getValue("game:missions-updated").invoke(arrayOf(JSONObject("""{"dayKey":"2026-12-01"}""")))
        scheduler.advanceUntilIdle()
        assertThat(binding.personalOutsideAt.value).isEqualTo(5_000L)
        binding.detach()
    }
}
