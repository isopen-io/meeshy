package me.meeshy.sdk.socket

import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestCoroutineScheduler
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.presence.ConversationPeekers
import me.meeshy.sdk.model.presence.PeekingJournal
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class ConversationPeekingBindingTest {

    private class Harness(scheduler: TestCoroutineScheduler) {
        val callbacks = mutableMapOf<String, (Array<Any>) -> Unit>()
        val connected = MutableSharedFlow<Unit>(extraBufferCapacity = 4)
        val disconnected = MutableSharedFlow<Unit>(extraBufferCapacity = 4)
        val link = MutableStateFlow(SocketConnectionState.CONNECTED)
        val left = MutableSharedFlow<String>(extraBufferCapacity = 4)
        val foreground = MutableStateFlow<Boolean?>(null)
        val announced = MutableStateFlow<String?>(null)
        val reporter: ConversationPeekingReporter = mockk(relaxed = true)
        val socket: SocketManager = mockk(relaxed = true)
        val appState: AppStatePresenceReporter = mockk(relaxed = true)
        val rooms: ConversationRoomRegistry = mockk(relaxed = true)
        val binding: ConversationPeekingBinding

        init {
            every { socket.connected } returns connected
            every { socket.disconnected } returns disconnected
            every { socket.connectionState } returns link
            every { socket.isConnected } returns false
            every { socket.on(any(), any()) } answers { callbacks[firstArg()] = secondArg() }
            every { reporter.announced } returns announced
            every { appState.foreground } returns foreground
            every { rooms.left } returns left
            binding = ConversationPeekingBinding(socket, reporter, appState, rooms, { "me" }, StandardTestDispatcher(scheduler), { scheduler.currentTime })
        }

        fun receive(event: String, json: String) = callbacks.getValue(event)(arrayOf(JSONObject(json)))

        fun peek(event: String, user: String, conversation: String = "c1") =
            receive(event, """{"userId":"$user","conversationId":"$conversation"}""")

        fun on(conversation: String = "c1") = binding.peekers.value.usersIn(conversation)
    }

    private fun kotlinx.coroutines.test.TestScope.attached() = Harness(testScheduler).also {
        it.binding.attach()
        runCurrent()
    }

    @Test
    fun `annonces et instantane tiennent qui epie, l'arret le retire`() = runTest {
        val h = attached()
        h.peek("peeking:start", "u1")
        h.receive("peeking:snapshot", """{"conversationId":"g1","userIds":["u2","u3"]}""")

        assertThat(h.on()).containsExactly("u1")
        assertThat(h.on("g1")).containsExactly("u2", "u3")

        h.peek("peeking:stop", "u1")
        assertThat(h.on()).isEmpty()
        h.binding.detach()
    }

    @Test
    fun `un epieur muet 45 secondes est oublie, un renouvellement repousse l'oubli`() = runTest {
        val h = attached()
        h.peek("peeking:start", "u1")
        runCurrent()
        advanceTimeBy(30_000)
        h.peek("peeking:start", "u1")
        runCurrent()
        advanceTimeBy(44_000)
        runCurrent()
        assertThat(h.on()).containsExactly("u1")

        advanceTimeBy(1_001)
        runCurrent()
        assertThat(h.on()).isEmpty()
        h.binding.detach()
    }

    @Test
    fun `est dans la conversation l'emporte sur le regard, avant comme apres`() = runTest {
        val h = attached()
        h.peek("peeking:start", "u1")
        h.peek("viewing:start", "u1")
        assertThat(h.on()).isEmpty()

        h.receive("peeking:snapshot", """{"conversationId":"c1","userIds":["u1"]}""")
        assertThat(h.on()).isEmpty()

        h.peek("viewing:stop", "u1")
        h.peek("peeking:start", "u1")
        assertThat(h.on()).containsExactly("u1")
        h.binding.detach()
    }

    @Test
    fun `revenu a la liste, un ancien viewing ne masque plus le regard`() = runTest {
        val h = attached()
        h.peek("viewing:start", "u1")
        h.left.tryEmit("c1")
        runCurrent()
        h.peek("peeking:start", "u1")

        assertThat(h.on()).containsExactly("u1")
        h.binding.detach()
    }

    @Test
    fun `quitter le fil n'efface pas le regard, la coupure si`() = runTest {
        val h = attached()
        h.peek("peeking:start", "u1")
        h.left.tryEmit("c1")
        runCurrent()
        assertThat(h.on()).containsExactly("u1")

        h.link.value = SocketConnectionState.DISCONNECTED
        runCurrent()
        assertThat(h.binding.peekers.value).isEqualTo(ConversationPeekers())
        h.binding.detach()
    }

    @Test
    fun `je ne me vois pas epier, une charge illisible ne fabrique rien`() = runTest {
        val h = attached()
        h.peek("peeking:start", "me")
        h.receive("peeking:start", """{"nope":1}""")

        assertThat(h.binding.peekers.value).isEqualTo(ConversationPeekers())
        h.binding.detach()
    }

    @Test
    fun `l'apercu affiche se reannonce toutes les 10 secondes, puis plus`() = runTest {
        val h = attached()
        h.announced.value = "c1"
        runCurrent()
        advanceTimeBy(20_001)
        runCurrent()
        verify(exactly = 2) { h.reporter.renew() }

        h.announced.value = null
        runCurrent()
        advanceTimeBy(60_000)
        verify(exactly = 2) { h.reporter.renew() }
        h.binding.detach()
    }

    @Test
    fun `la reconnexion reannonce et le premier plan est transmis`() = runTest {
        val h = attached()
        h.connected.tryEmit(Unit)
        h.foreground.value = false
        runCurrent()

        verify(exactly = 1) { h.reporter.renew() }
        verify(exactly = 1) { h.reporter.setForeground(false) }
        h.binding.detach()
    }

    @Test
    fun `une nouvelle session repose ses ecouteurs, l'ancienne ne laisse rien`() = runTest {
        val h = attached()
        h.peek("peeking:start", "u1")
        h.binding.detach()
        assertThat(h.binding.peekers.value).isEqualTo(ConversationPeekers())
        h.peek("peeking:start", "u1")
        assertThat(h.binding.peekers.value).isEqualTo(ConversationPeekers())

        h.callbacks.clear()
        h.binding.attach()
        runCurrent()
        h.peek("peeking:start", "u2")
        assertThat(h.on()).containsExactly("u2")
        h.binding.detach()
    }

    private fun Harness.lines(conversation: String = "c1") =
        binding.journal.value.episodesIn(conversation).map { it.startedAtMillis to it.endedAtMillis }

    @Test
    fun `le journal date le debut et l'arret, un renouvellement n'y ajoute rien`() = runTest {
        val h = attached()
        h.peek("peeking:start", "u1")
        advanceTimeBy(10_000)
        h.peek("peeking:start", "u1")
        advanceTimeBy(5_000)
        h.peek("peeking:stop", "u1")

        assertThat(h.lines()).containsExactly(0L to 15_000L)
        h.binding.detach()
    }

    @Test
    fun `un silence de 45 secondes ferme l'epiage`() = runTest {
        val h = attached()
        h.peek("peeking:start", "u1")
        runCurrent()
        advanceTimeBy(45_001)
        runCurrent()

        assertThat(h.lines()).containsExactly(0L to 45_000L)
        h.binding.detach()
    }

    @Test
    fun `une coupure ferme l'epiage, la reannonce rapide le rouvre, la tardive en ouvre un autre`() = runTest {
        val h = attached()
        h.peek("peeking:start", "u1")
        advanceTimeBy(1_000)
        h.link.value = SocketConnectionState.DISCONNECTED
        h.disconnected.tryEmit(Unit)
        runCurrent()
        assertThat(h.lines()).containsExactly(0L to 1_000L)

        h.link.value = SocketConnectionState.CONNECTED
        advanceTimeBy(20_000)
        h.receive("peeking:snapshot", """{"conversationId":"c1","userIds":["u1"]}""")
        assertThat(h.lines()).containsExactly(0L to null)

        h.link.value = SocketConnectionState.DISCONNECTED
        runCurrent()
        h.link.value = SocketConnectionState.CONNECTED
        advanceTimeBy(45_001)
        h.peek("peeking:start", "u1")
        assertThat(h.lines()).containsExactly(66_001L to null, 0L to 21_000L).inOrder()
        h.binding.detach()
    }

    @Test
    fun `quitter le compte efface le journal, le suivant n'en voit rien`() = runTest {
        val h = attached()
        h.peek("peeking:start", "u1")
        h.peek("peeking:stop", "u1")
        h.binding.detach()
        assertThat(h.binding.journal.value).isEqualTo(PeekingJournal())

        h.binding.attach()
        runCurrent()
        assertThat(h.lines()).isEmpty()
        h.binding.detach()
    }
}
