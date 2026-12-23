package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import io.mockk.mockk
import java.io.File
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import me.meeshy.sdk.call.CallRecordingCapturer
import me.meeshy.sdk.call.CallRecordingController
import me.meeshy.sdk.call.CallRecordingEncryptionGate
import me.meeshy.sdk.call.CallRecordingSignals
import me.meeshy.sdk.call.CallRecordingUploader
import me.meeshy.sdk.model.call.CallPlaqueKind
import me.meeshy.sdk.model.call.CallRecordingKind
import me.meeshy.sdk.model.call.CallRecordingNotice
import me.meeshy.sdk.model.call.CallRecordingPhase
import me.meeshy.sdk.model.call.CallRecordingPlaques
import me.meeshy.sdk.model.call.CallRecordingRequested
import me.meeshy.sdk.model.call.CallRecordingSocketEvent
import me.meeshy.sdk.model.call.CallRecordingStopped
import org.junit.After
import org.junit.Test

/** #24230 — le contrôleur d'enregistrement parle à la barre du bas même quand l'écran d'appel n'est pas composé. */
class CallRecordingPlaqueBridgeTest {

    private val scope = CoroutineScope(Dispatchers.Unconfined)
    private val wire = MutableSharedFlow<CallRecordingSocketEvent>(replay = 1)
    private val answered = CompletableDeferred<Boolean>()

    @After
    fun tearDown() = scope.cancel()

    private val wording = object : CallRecordingPlaqueWording {
        override fun words(requesterName: String, kind: CallRecordingKind) = CallRecordingPlaques.Words(
            ask = "$requesterName asks ${kind.name}",
            waiting = "Waiting",
            accept = "Accept",
            refuse = "Decline",
            cancel = "Cancel",
        )

        override fun notice(notice: CallRecordingNotice) = "notice:${notice::class.simpleName}"
    }

    private val toasts = CallToastBus(object : CallClock { override fun nowMs() = 0L })
    private val host = CallRecordingCallHost().apply { update("c1", "conv1", established = true) }

    private val controller: CallRecordingController by lazy {
        val signals = object : CallRecordingSignals {
            override val events: Flow<CallRecordingSocketEvent> = wire
            override suspend fun request(callId: String, kind: CallRecordingKind): Result<String> = awaitCancellation()
            override suspend fun answer(callId: String, recordingId: String, accepted: Boolean): Result<Unit> {
                answered.complete(accepted)
                return Result.success(Unit)
            }
            override suspend fun stop(callId: String, recordingId: String) = Result.success(Unit)
        }
        val capturer = object : CallRecordingCapturer {
            override val isAvailable = true
            override fun start(file: File, kind: CallRecordingKind) = true
            override fun stop(): File? = null
        }
        val uploader = object : CallRecordingUploader {
            override suspend fun upload(file: File, mimeType: String) = Result.success("att")
        }
        val encryption = object : CallRecordingEncryptionGate {
            override suspend fun isEndToEnd(conversationId: String?) = false
        }
        CallRecordingController(signals, capturer, uploader, mockk(relaxed = true), { "me" }, encryption)
            .also { it.host = host }
    }

    private fun bridge() = CallRecordingPlaqueBridge(controller, toasts, wording, host, scope)

    private fun requestedBy(requesterId: String) = CallRecordingSocketEvent.Requested(
        CallRecordingRequested("c1", "r1", requesterId, listOf("me"), CallRecordingKind.VIDEO, null),
    )

    private fun await(predicate: (CallRecordingPhase) -> Boolean) = runBlocking {
        withTimeout(5_000) { controller.state.first { predicate(it.phase) } }
    }

    private fun current() = toasts.plaques.value.current

    private fun awaitPlaque(id: String) = runBlocking {
        withTimeout(5_000) { toasts.plaques.first { it.current?.id == id } }
    }

    private fun awaitNoticeForgotten() = runBlocking {
        withTimeout(5_000) { controller.state.first { it.notice == null } }
    }

    @Test
    fun `the question is asked in the plaque and names who asks, then learns the name`() {
        val bridge = bridge()
        wire.tryEmit(requestedBy("u-karim"))
        awaitPlaque(CallRecordingPlaques.CONSENT_ID)

        bridge.onParticipantNames(mapOf("u-karim" to "Karim"))

        runBlocking { withTimeout(5_000) { toasts.plaques.first { it.current?.text == "Karim asks VIDEO" } } }
        assertThat(current()!!.kind).isEqualTo(CallPlaqueKind.Request("Accept", "Decline"))
    }

    @Test
    fun `answering the question answers the recording and leaves the waiting plaque`() {
        bridge()
        wire.tryEmit(requestedBy("u-karim"))
        awaitPlaque(CallRecordingPlaques.CONSENT_ID)

        toasts.answer(CallRecordingPlaques.CONSENT_ID, accepted = false)
        awaitPlaque(CallRecordingPlaques.WAITING_ID)

        assertThat(runBlocking { withTimeout(5_000) { answered.await() } }).isFalse()
        assertThat(toasts.plaques.value.ids()).containsExactly(CallRecordingPlaques.WAITING_ID)
    }

    @Test
    fun `waiting offers Cancel, which stops the request`() {
        bridge()
        controller.request(CallRecordingKind.AUDIO)
        awaitPlaque(CallRecordingPlaques.WAITING_ID)

        toasts.answer(CallRecordingPlaques.WAITING_ID, accepted = false)

        assertThat(controller.state.value.phase).isEqualTo(CallRecordingPhase.Idle)
        assertThat(toasts.plaques.value.ids()).doesNotContain(CallRecordingPlaques.WAITING_ID)
    }

    @Test
    fun `an end is announced once, then forgotten by the controller`() {
        bridge()
        wire.tryEmit(requestedBy("u-karim"))
        awaitPlaque(CallRecordingPlaques.CONSENT_ID)

        wire.tryEmit(CallRecordingSocketEvent.Stopped(CallRecordingStopped("c1", "r1", "refused", null, false)))
        awaitPlaque(CallRecordingPlaques.NOTICE_ID)

        assertThat(toasts.plaques.value.ids()).containsExactly(CallRecordingPlaques.NOTICE_ID)
        assertThat(current()!!.text).isEqualTo("notice:Stopped")
        awaitNoticeForgotten()
    }

    @Test
    fun `an outcome that lands after the call leaves no plaque for the next one`() {
        bridge()
        wire.tryEmit(requestedBy("u-karim"))
        awaitPlaque(CallRecordingPlaques.CONSENT_ID)

        host.clear()
        controller.stop()
        awaitNoticeForgotten()

        assertThat(toasts.plaques.value.ids()).isEmpty()
    }
}
