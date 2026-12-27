package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.onEach
import me.meeshy.sdk.call.CallRecordingCapturer
import me.meeshy.sdk.call.CallRecordingController
import me.meeshy.sdk.call.CallRecordingEncryptionGate
import me.meeshy.sdk.call.CallRecordingSignals
import me.meeshy.sdk.call.CallRecordingUploader
import me.meeshy.sdk.model.call.CallConversationChanged
import me.meeshy.sdk.model.call.CallEndReason
import me.meeshy.sdk.model.call.CallRecordingKind
import me.meeshy.sdk.model.call.CallRecordingSocketEvent
import me.meeshy.sdk.model.call.CallRecordingStarted
import me.meeshy.sdk.model.call.CallState
import org.junit.Test

/** #26297 — raccrocher vide la liaison AVANT que l'enregistrement ne s'arrête : la capture sait seule où l'appel est passé. */
class CallRecordingMovedCallTest {

    private val wire = MutableSharedFlow<CallRecordingSocketEvent>(extraBufferCapacity = 4)
    private val changes = MutableSharedFlow<CallConversationChanged>(extraBufferCapacity = 4)
    private val taken = AtomicInteger()
    private val read = CopyOnWriteArrayList<String?>()
    private val gone = CountDownLatch(1)
    private val output: File = File.createTempFile("rec", ".m4a")
    private val signals = mockk<CallRecordingSignals>(relaxed = true) {
        every { events } returns wire.onEach { taken.incrementAndGet() }
    }
    private val capturer = mockk<CallRecordingCapturer> {
        every { isAvailable } returns true
        every { start(any(), any()) } returns true
        every { stop() } returns output
    }
    private val uploader = mockk<CallRecordingUploader> {
        coEvery { upload(any(), any()) } coAnswers { gone.countDown(); Result.failure(IllegalStateException("test")) }
    }
    private val encryption = object : CallRecordingEncryptionGate {
        override suspend fun isEndToEnd(conversationId: String?): Boolean? = false.also { read += conversationId }
        override fun remembersEndToEnd(conversationId: String?): Boolean = false
    }
    private val binding = CallConversationBinding()
    private val recording = CallRecordingController(signals, capturer, uploader, mockk(relaxed = true), { "me" }, encryption)
    private val controllers = listOf(
        CallConversationBindingController(binding, changes, CoroutineScope(Dispatchers.Unconfined)),
        CallRecordingFeatureController(recording, CallRecordingCallHost(binding)),
    )
    private val session =
        CallSessionInfo("call-1", CallConfig(peerId = "bob", peerName = "Bob", isVideo = false, isOutgoing = true, conversationId = "direct-1"))

    private fun transition(previous: CallState, next: CallState) = controllers.forEach { it.onTransition(previous, next, session) }

    private fun until(done: () -> Boolean) {
        val limit = System.nanoTime() + 5_000_000_000
        while (!done() && System.nanoTime() < limit) Thread.sleep(5)
        assertThat(done()).isTrue()
    }

    private fun started(callId: String) =
        CallRecordingSocketEvent.Started(CallRecordingStarted(callId, "r1", "me", CallRecordingKind.AUDIO))

    /** L'appel s'établit, sa première lecture du régime faite. */
    private fun connect() {
        until { wire.subscriptionCount.value > 0 }
        transition(CallState.Idle, CallState.Connected)
        until { read.isNotEmpty() }
    }

    private fun capture() {
        wire.tryEmit(started("call-1"))
        // celle d'un autre appel est ignorée : la voir prise dit que la première a fini d'agir
        wire.tryEmit(started("other"))
        until { taken.get() == 2 }
    }

    private fun moveToGroup() = changes.tryEmit(
        CallConversationChanged("call-1", "group-1", "direct-1", "group", null, listOf("me", "bob", "cleo"), created = true),
    )

    private fun hangUp() {
        read.clear()
        transition(CallState.Connected, CallState.Ended(CallEndReason.Local))
        assertThat(gone.await(5, TimeUnit.SECONDS)).isTrue()
    }

    @Test
    fun `raccrocher apres la bascule relit la conversation de depart et le groupe`() {
        connect()
        capture()
        moveToGroup()

        hangUp()

        assertThat(read).containsExactly("direct-1", "group-1")
    }

    @Test
    fun `une capture faite apres la bascule ne relit que le groupe`() {
        connect()
        moveToGroup()
        capture()

        hangUp()

        assertThat(read).containsExactly("group-1")
    }
}
