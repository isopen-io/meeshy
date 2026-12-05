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
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** `poll:voted` et `poll:closed` (#21277) atteignent leur flux typé, à travers le vrai décodeur. */
@RunWith(RobolectricTestRunner::class)
class PollSocketEventsManagerTest {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true; explicitNulls = false; coerceInputValues = true }
    private val scheduler = TestCoroutineScheduler()

    private fun wired(): Pair<PollSocketEventsManager, Map<String, (Array<Any>) -> Unit>> {
        val handlers = mutableMapOf<String, (Array<Any>) -> Unit>()
        val socket: SocketManager = mockk(relaxed = true)
        every { socket.on(any(), any()) } answers { handlers[firstArg()] = secondArg() }
        val router = SocketEventRouter(SocketEventRegistrar { event, callback -> socket.on(event, callback) }, StandardTestDispatcher(scheduler))
        return PollSocketEventsManager(router, json).also { it.attach() } to handlers
    }

    private fun Map<String, (Array<Any>) -> Unit>.deliver(event: String, payload: String) {
        getValue(event).invoke(arrayOf(JSONObject(payload)))
        scheduler.advanceUntilIdle()
    }

    private fun payload(totalVoters: Int, closedAt: String? = null) =
        """{"pollId":"p1","messageId":"m1","conversationId":"c1","question":"Où ?","multipleChoice":false,"anonymous":true,""" +
            """"closesAt":null,"closedAt":${closedAt?.let { "\"$it\"" }},"totalVoters":$totalVoters,""" +
            """"options":[{"id":"o1","text":"Ici","votes":$totalVoters},{"id":"o2","text":"Là","votes":0}]}"""

    @Test
    fun `les deux evenements descendants sont ecoutes`() {
        val (_, handlers) = wired()
        assertThat(handlers.keys).containsAtLeast(SocketEventNames.POLL_VOTED, SocketEventNames.POLL_CLOSED)
    }

    @Test
    fun `poll voted porte les decomptes apres le geste, sans choix du lecteur`() = runTest {
        val (manager, handlers) = wired()
        manager.events.test {
            handlers.deliver(SocketEventNames.POLL_VOTED, payload(totalVoters = 3))
            val pushed = awaitItem()
            assertThat(pushed.messageId).isEqualTo("m1")
            assertThat(pushed.totalVoters).isEqualTo(3)
            assertThat(pushed.myOptionIds).isEmpty()
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `poll closed porte les decomptes definitifs et l'instant de fermeture`() = runTest {
        val (manager, handlers) = wired()
        manager.events.test {
            handlers.deliver(SocketEventNames.POLL_CLOSED, payload(totalVoters = 2, closedAt = "2026-12-05T10:00:00.000Z"))
            assertThat(awaitItem().closedAt).isEqualTo("2026-12-05T10:00:00.000Z")
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `une charge hors contrat n'atteint pas le flux, la suivante passe`() = runTest {
        val (manager, handlers) = wired()
        manager.events.test {
            handlers.deliver(SocketEventNames.POLL_VOTED, """{"pollId":"p1","messageId":"m1"}""")
            handlers.deliver(SocketEventNames.POLL_VOTED, payload(totalVoters = 1))
            assertThat(awaitItem().totalVoters).isEqualTo(1)
            cancelAndIgnoreRemainingEvents()
        }
    }
}
