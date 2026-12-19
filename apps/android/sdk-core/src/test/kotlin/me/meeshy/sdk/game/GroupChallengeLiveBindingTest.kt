package me.meeshy.sdk.game

import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch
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

/**
 * `group-challenge:progressed` (#21222, Android #21257) : l'avancée du défi de groupe d'une conversation s'annonce, la
 * conversation seule, dans l'ordre d'arrivée ; une reconnexion de la socket s'annonce aussi, pour rattraper la coupure.
 */
@RunWith(RobolectricTestRunner::class)
class GroupChallengeLiveBindingTest {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true; explicitNulls = false; coerceInputValues = true }
    private val scheduler = TestCoroutineScheduler()
    private val dispatcher = StandardTestDispatcher(scheduler)
    private val connections = MutableSharedFlow<Unit>(extraBufferCapacity = 4)

    private fun wired(connected: Boolean = true): Pair<GroupChallengeLiveBinding, Map<String, (Array<Any>) -> Unit>> {
        val handlers = mutableMapOf<String, (Array<Any>) -> Unit>()
        val socket: SocketManager = mockk(relaxed = true)
        every { socket.on(any(), any()) } answers { handlers[firstArg()] = secondArg() }
        every { socket.connected } returns connections
        every { socket.isConnected } returns connected
        val router = SocketEventRouter(SocketEventRegistrar { event, callback -> socket.on(event, callback) }, dispatcher)
        return GroupChallengeLiveBinding(router, json, socket) to handlers
    }

    private fun payload(conversationId: String) =
        JSONObject("""{"conversationId":"$conversationId","weekKey":"2026-11-30"}""")

    @Test
    fun `rien n'ecoute avant l'attache`() {
        val (_, handlers) = wired()
        assertThat(handlers).doesNotContainKey("group-challenge:progressed")
    }

    @Test
    fun `chaque avancee annonce sa conversation, dans l'ordre d'arrivee`() = runTest(dispatcher) {
        val (binding, handlers) = wired()
        val seen = mutableListOf<String>()
        val collecting = launch { binding.progressed.collect { seen += it } }
        binding.attach()
        scheduler.advanceUntilIdle()

        handlers.getValue("group-challenge:progressed").invoke(arrayOf(payload("c1")))
        handlers.getValue("group-challenge:progressed").invoke(arrayOf(payload("c2")))
        scheduler.advanceUntilIdle()

        assertThat(seen).containsExactly("c1", "c2").inOrder()
        collecting.cancel()
        binding.detach()
    }

    @Test
    fun `une charge illisible ou sans conversation est ignoree sans couper le flux`() = runTest(dispatcher) {
        val (binding, handlers) = wired()
        val seen = mutableListOf<String>()
        val collecting = launch { binding.progressed.collect { seen += it } }
        binding.attach()
        scheduler.advanceUntilIdle()

        handlers.getValue("group-challenge:progressed").invoke(arrayOf(JSONObject("""{"weekKey":"2026-11-30"}""")))
        handlers.getValue("group-challenge:progressed").invoke(arrayOf(payload("")))
        handlers.getValue("group-challenge:progressed").invoke(arrayOf("illisible"))
        handlers.getValue("group-challenge:progressed").invoke(arrayOf(payload("c3")))
        scheduler.advanceUntilIdle()

        assertThat(seen).containsExactly("c3")
        collecting.cancel()
        binding.detach()
    }

    @Test
    fun `une reconnexion s'annonce, la premiere connexion non`() = runTest(dispatcher) {
        val (binding, _) = wired(connected = false)
        var ticks = 0
        val collecting = launch { binding.reconnected.collect { ticks += 1 } }
        scheduler.advanceUntilIdle()

        connections.emit(Unit)
        scheduler.advanceUntilIdle()
        assertThat(ticks).isEqualTo(0)

        connections.emit(Unit)
        scheduler.advanceUntilIdle()
        assertThat(ticks).isEqualTo(1)
        collecting.cancel()
    }
}
