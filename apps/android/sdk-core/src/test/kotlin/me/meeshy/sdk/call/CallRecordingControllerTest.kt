package me.meeshy.sdk.call

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.mockk
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.ExperimentalForInheritanceCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.call.CallRecordingKind
import me.meeshy.sdk.model.call.CallRecordingNotice
import me.meeshy.sdk.model.call.CallRecordingPhase
import me.meeshy.sdk.model.call.CallRecordingRegime
import me.meeshy.sdk.model.call.CallRecordingRefusal
import me.meeshy.sdk.model.call.CallRecordingRequested
import me.meeshy.sdk.model.call.CallRecordingRules
import me.meeshy.sdk.model.call.CallRecordingSocketEvent
import me.meeshy.sdk.model.call.CallRecordingStarted
import me.meeshy.sdk.model.call.CallRecordingState
import me.meeshy.sdk.model.call.CallRecordingStopped
import me.meeshy.sdk.model.call.CallRecordingLink
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.CallRecordingApi
import org.junit.Test
import java.io.File

@OptIn(ExperimentalCoroutinesApi::class, ExperimentalForInheritanceCoroutinesApi::class)
class CallRecordingControllerTest {

    private class FakeHost(
        override var recordingCallId: String? = "c1",
        override var isEstablished: Boolean = true,
        override var conversationId: String? = "conv",
    ) : CallRecordingHost

    private class FakeSignals : CallRecordingSignals {
        val flow = MutableSharedFlow<CallRecordingSocketEvent>(extraBufferCapacity = 16)
        override val events get() = flow
        var requestResult: Result<String> = Result.success("r1")
        val requests = mutableListOf<Pair<String, CallRecordingKind>>()
        var ackGate: CompletableDeferred<Unit>? = null
        val answers = mutableListOf<Triple<String, String, Boolean>>()
        val stops = mutableListOf<Pair<String, String>>()
        override suspend fun request(callId: String, kind: CallRecordingKind): Result<String> {
            requests += callId to kind
            ackGate?.await()
            return requestResult
        }
        override suspend fun answer(callId: String, recordingId: String, accepted: Boolean): Result<Unit> {
            answers += Triple(callId, recordingId, accepted)
            return Result.success(Unit)
        }
        override suspend fun stop(callId: String, recordingId: String): Result<Unit> {
            stops += callId to recordingId
            return Result.success(Unit)
        }
    }

    private class FakeCapturer(var starts: Boolean = true, var available: Boolean = true) : CallRecordingCapturer {
        override val isAvailable get() = available
        val started = mutableListOf<File>()
        var stopCount = 0
        var whileStarting: () -> Unit = {}
        var whileStopping: () -> Unit = {}
        val output = File.createTempFile("rec", ".m4a")
        override fun start(file: File, kind: CallRecordingKind): Boolean {
            started += file
            whileStarting()
            return starts
        }
        override fun stop(): File? {
            stopCount += 1
            whileStopping()
            return output
        }
    }

    private class FakeUploader(var result: Result<String> = Result.success("att1")) : CallRecordingUploader {
        val uploads = mutableListOf<File>()
        override suspend fun upload(file: File, mimeType: String): Result<String> {
            uploads += file
            return result
        }
    }

    /** Un autre fil écrit entre la première lecture qui suit [interleave] et l'écriture qu'elle prépare. */
    private class InterleavedState(
        private val delegate: MutableStateFlow<CallRecordingState> = MutableStateFlow(CallRecordingState()),
    ) : MutableStateFlow<CallRecordingState> by delegate {
        private var pending: ((CallRecordingState) -> CallRecordingState)? = null

        fun interleave(write: (CallRecordingState) -> CallRecordingState) {
            pending = write
        }

        override var value: CallRecordingState
            get() {
                val read = delegate.value
                val write = pending ?: return read
                pending = null
                delegate.value = write(read)
                return read
            }
            set(next) {
                delegate.value = next
            }
    }

    private class Rig(
        val scope: TestScope,
        val host: FakeHost = FakeHost(),
        val signals: FakeSignals = FakeSignals(),
        val capturer: FakeCapturer = FakeCapturer(),
        val uploader: FakeUploader = FakeUploader(),
        val linker: CallRecordingApi = mockk(),
        var endToEnd: Boolean? = false,
        var sealedInMemory: Set<String> = emptySet(),
        var sealedServed: Set<String> = emptySet(),
        val encryptionGate: CompletableDeferred<Unit>? = null,
    ) {
        var now = 0L
        val state = InterleavedState()
        val controller = CallRecordingController(
            signals, capturer, uploader, linker, { "me" },
            object : CallRecordingEncryptionGate {
                override suspend fun isEndToEnd(conversationId: String?): Boolean? {
                    encryptionGate?.await()
                    if (conversationId == null) return null
                    return if (conversationId in sealedServed) true else endToEnd
                }

                override fun remembersEndToEnd(conversationId: String?): Boolean = conversationId in sealedInMemory
            },
            scope.backgroundScope, {}, { File(System.getProperty("java.io.tmpdir")!!) },
            clock = { now },
            _state = state,
        ).also { it.host = host }
    }

    private fun TestScope.rig(
        endToEnd: Boolean? = false,
        encryptionGate: CompletableDeferred<Unit>? = null,
        build: Rig.() -> Unit = {},
    ) = Rig(scope = this, endToEnd = endToEnd, encryptionGate = encryptionGate).also { build(it) }

    private val link = CallRecordingLink("r1", "m1", "att1")

    private fun requested(requester: String = "peer") =
        CallRecordingSocketEvent.Requested(CallRecordingRequested("c1", "r1", requester, listOf("me", "peer"), CallRecordingKind.AUDIO, null))

    private fun started(recorder: String) = CallRecordingSocketEvent.Started(CallRecordingStarted("c1", "r1", recorder, CallRecordingKind.AUDIO))

    private fun stopped(reason: String, wasRecording: Boolean = false) =
        CallRecordingSocketEvent.Stopped(CallRecordingStopped("c1", "r1", reason, null, wasRecording))

    @Test
    fun `asking sends the request and waits for everyone`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig()
        rig.controller.state.test {
            awaitItem()
            rig.controller.request(CallRecordingKind.VIDEO)
            val waiting = expectMostRecentItem().phase as CallRecordingPhase.Pending
            assertThat(waiting.mine).isTrue()
            assertThat(waiting.mustAnswer).isFalse()
        }
        assertThat(rig.signals.requests).containsExactly("c1" to CallRecordingKind.VIDEO)
    }

    @Test
    fun `nothing is requested before the call is established or while unavailable`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig { host.isEstablished = false }
        assertThat(rig.controller.mayRequest()).isFalse()
        assertThat(rig.controller.request(CallRecordingKind.AUDIO)).isNull()
        assertThat(rig.signals.requests).isEmpty()

        val unavailable = rig { capturer.available = false }
        assertThat(unavailable.controller.mayRequest()).isFalse()
    }

    @Test
    fun `a refused request returns to idle with the unavailable notice`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig { signals.requestResult = Result.failure(CallRecordingRefusal("NO_PEER_TO_CONSENT")) }
        rig.controller.request(CallRecordingKind.AUDIO)
        assertThat(rig.controller.state.value.phase).isEqualTo(CallRecordingPhase.Idle)
        assertThat(rig.controller.state.value.notice).isEqualTo(CallRecordingNotice.Unavailable("NO_PEER_TO_CONSENT"))
    }

    @Test
    fun `an end to end conversation refuses fail closed and never reaches the gateway`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig(endToEnd = true)
        rig.controller.request(CallRecordingKind.AUDIO)
        assertThat(rig.controller.state.value.phase).isEqualTo(CallRecordingPhase.Idle)
        assertThat(rig.controller.state.value.notice).isEqualTo(CallRecordingNotice.EndToEndRefused)
        assertThat(rig.signals.requests).isEmpty()
    }

    @Test
    fun `an unreadable regime refuses like an end to end one and nothing reaches the gateway`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig(endToEnd = null)
        rig.controller.request(CallRecordingKind.VIDEO)
        assertThat(rig.controller.state.value.phase).isEqualTo(CallRecordingPhase.Idle)
        assertThat(rig.controller.state.value.notice).isEqualTo(CallRecordingNotice.EndToEndRefused)
        assertThat(rig.controller.regime.value).isEqualTo(CallRecordingRegime.Refused)
        assertThat(rig.signals.requests).isEmpty()
    }

    @Test
    fun `verifying the regime says refused before any tap, without asking the gateway`() = runTest(UnconfinedTestDispatcher()) {
        listOf(true, null).forEach { sealed ->
            val rig = rig(endToEnd = sealed)
            rig.controller.verifyRegime()
            assertThat(rig.controller.regime.value).isEqualTo(CallRecordingRegime.Refused)
            assertThat(rig.controller.state.value.notice).isNull()
            assertThat(rig.signals.requests).isEmpty()
        }
    }

    @Test
    fun `a clear conversation opens once read, and is unread until then`() = runTest(UnconfinedTestDispatcher()) {
        val read = CompletableDeferred<Unit>()
        val rig = rig(encryptionGate = read)
        rig.controller.verifyRegime()
        assertThat(rig.controller.regime.value).isEqualTo(CallRecordingRegime.Unread)

        read.complete(Unit)

        assertThat(rig.controller.regime.value).isEqualTo(CallRecordingRegime.Open)
    }

    @Test
    fun `the regime of the conversation left behind is not offered for the new one`() = runTest(UnconfinedTestDispatcher()) {
        var conversation = "conv"
        val gates = mapOf("conv" to CompletableDeferred(Unit), "group" to CompletableDeferred<Unit>())
        val controller = CallRecordingController(
            FakeSignals(), FakeCapturer(), FakeUploader(), mockk(), { "me" },
            object : CallRecordingEncryptionGate {
                override fun remembersEndToEnd(conversationId: String?): Boolean = false

                override suspend fun isEndToEnd(conversationId: String?): Boolean {
                    gates.getValue(conversationId!!).await()
                    return false
                }
            },
            backgroundScope, {}, { File(System.getProperty("java.io.tmpdir")!!) },
        )
        controller.host = object : CallRecordingHost {
            override val recordingCallId = "c1"
            override val isEstablished = true
            override val conversationId: String get() = conversation
        }
        controller.verifyRegime()
        assertThat(controller.regime.value).isEqualTo(CallRecordingRegime.Open)

        conversation = "group"
        controller.verifyRegime()

        assertThat(controller.regime.value).isEqualTo(CallRecordingRegime.Unread)
    }

    @Test
    fun `the end of the call forgets the regime that was read`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig()
        rig.controller.verifyRegime()

        rig.controller.callEnded()

        assertThat(rig.controller.regime.value).isEqualTo(CallRecordingRegime.Unread)
    }

    @Test
    fun `the end of a call without conversation forgets its refusal too`() = runTest(UnconfinedTestDispatcher()) {
        val rig = Rig(scope = this, host = FakeHost(conversationId = null), endToEnd = null)
        rig.controller.verifyRegime()
        assertThat(rig.controller.regime.value).isEqualTo(CallRecordingRegime.Refused)

        rig.controller.callEnded()

        assertThat(rig.controller.regime.value).isEqualTo(CallRecordingRegime.Unread)
    }

    @Test
    fun `a clear answer that comes back after a newer sealed one does not reopen the panel`() = runTest(UnconfinedTestDispatcher()) {
        val slow = CompletableDeferred<Unit>()
        val answers = ArrayDeque(listOf<Pair<CompletableDeferred<Unit>?, Boolean?>>(slow to false, null to true))
        val controller = CallRecordingController(
            FakeSignals(), FakeCapturer(), FakeUploader(), mockk(), { "me" },
            object : CallRecordingEncryptionGate {
                override fun remembersEndToEnd(conversationId: String?): Boolean = false

                override suspend fun isEndToEnd(conversationId: String?): Boolean? {
                    val (gate, answer) = answers.removeFirst()
                    gate?.await()
                    return answer
                }
            },
            backgroundScope, {}, { File(System.getProperty("java.io.tmpdir")!!) },
        ).also { it.host = FakeHost() }
        controller.request(CallRecordingKind.AUDIO)
        controller.verifyRegime()
        assertThat(controller.regime.value).isEqualTo(CallRecordingRegime.Refused)

        slow.complete(Unit)

        assertThat(controller.regime.value).isEqualTo(CallRecordingRegime.Refused)
    }

    @Test
    fun `a read started before the call ended says nothing about the next call`() = runTest(UnconfinedTestDispatcher()) {
        val slow = CompletableDeferred<Unit>()
        val answers = ArrayDeque(listOf<Pair<CompletableDeferred<Unit>?, Boolean?>>(slow to false, null to null))
        val controller = CallRecordingController(
            FakeSignals(), FakeCapturer(), FakeUploader(), mockk(), { "me" },
            object : CallRecordingEncryptionGate {
                override fun remembersEndToEnd(conversationId: String?): Boolean = false

                override suspend fun isEndToEnd(conversationId: String?): Boolean? {
                    val (gate, answer) = answers.removeFirst()
                    gate?.await()
                    return answer
                }
            },
            backgroundScope, {}, { File(System.getProperty("java.io.tmpdir")!!) },
        ).also { it.host = FakeHost() }
        controller.request(CallRecordingKind.AUDIO)
        controller.callEnded()
        controller.verifyRegime()
        assertThat(controller.regime.value).isEqualTo(CallRecordingRegime.Refused)

        slow.complete(Unit)

        assertThat(controller.regime.value).isEqualTo(CallRecordingRegime.Refused)
    }

    @Test
    fun `a participant is asked and answering sends the consent once`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig()
        rig.signals.flow.emit(requested())
        val phase = rig.controller.state.value.phase as CallRecordingPhase.Pending
        assertThat(phase.mustAnswer).isTrue()

        rig.controller.answer(accepted = true)
        rig.controller.answer(accepted = false)

        assertThat(rig.signals.answers).containsExactly(Triple("c1", "r1", true))
    }

    @Test
    fun `accepting after the conversation turned end to end or unreadable declines and says why`() = runTest(UnconfinedTestDispatcher()) {
        listOf(true, null).forEach { sealed ->
            val rig = rig()
            rig.signals.flow.emit(requested())
            rig.endToEnd = sealed

            rig.controller.answer(accepted = true)

            assertThat(rig.signals.answers).containsExactly(Triple("c1", "r1", false))
            assertThat(rig.controller.state.value.notice).isEqualTo(CallRecordingNotice.EndToEndRefused)
            assertThat(rig.controller.regime.value).isEqualTo(CallRecordingRegime.Refused)
        }
    }

    @Test
    fun `declining reads no regime and posts no end to end notice`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig(endToEnd = true, encryptionGate = CompletableDeferred())
        rig.signals.flow.emit(requested())

        rig.controller.answer(accepted = false)

        assertThat(rig.signals.answers).containsExactly(Triple("c1", "r1", false))
        assertThat(rig.controller.state.value.notice).isNull()
    }

    @Test
    fun `a refusal read after the call ended leaves no notice behind`() = runTest(UnconfinedTestDispatcher()) {
        val read = CompletableDeferred<Unit>()
        val rig = rig(endToEnd = true, encryptionGate = read)
        rig.signals.flow.emit(requested())
        rig.controller.answer(accepted = true)
        rig.controller.callEnded()
        rig.host.recordingCallId = null

        read.complete(Unit)

        assertThat(rig.signals.answers).containsExactly(Triple("c1", "r1", false))
        assertThat(rig.controller.state.value.notice).isNull()
    }

    private fun Rig.capturingAsMe() {
        controller.request(CallRecordingKind.AUDIO)
        signals.flow.tryEmit(started("me"))
    }

    private fun Rig.moveTo(conversationId: String) {
        host.conversationId = conversationId
        controller.conversationMoved("c1", conversationId)
    }

    private fun FakeHost.forget() {
        recordingCallId = null
        conversationId = null
        isEstablished = false
    }

    private fun Rig.assertKeptAndErased() {
        assertThat(uploader.uploads).isEmpty()
        assertThat(capturer.output.exists()).isFalse()
        assertThat(controller.state.value.notice).isEqualTo(CallRecordingNotice.EndToEndRefused)
    }

    @Test
    fun `a capture finished in a conversation that turned end to end or unreadable is erased, never uploaded`() =
        runTest(UnconfinedTestDispatcher()) {
            listOf(true, null).forEach { sealed ->
                val rig = rig()
                rig.capturingAsMe()
                rig.endToEnd = sealed

                rig.controller.stop()

                rig.assertKeptAndErased()
            }
        }

    @Test
    fun `the regime is read again when the call ends the capture`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig()
        rig.capturingAsMe()
        rig.endToEnd = true

        rig.controller.callEnded()
        rig.host.recordingCallId = null

        rig.assertKeptAndErased()
    }

    @Test
    fun `a capture whose call moved to an end to end conversation is not uploaded`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig { sealedServed = setOf("group") }
        rig.capturingAsMe()
        rig.moveTo("group")

        rig.controller.stop()

        rig.assertKeptAndErased()
    }

    @Test
    fun `a capture started in an end to end conversation is not uploaded after the call left it`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig()
        rig.capturingAsMe()
        rig.sealedServed = setOf("conv")
        rig.moveTo("group")

        rig.controller.stop()

        rig.assertKeptAndErased()
    }

    @Test
    fun `a capture whose call ends while the recorder stops is still uploaded`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig()
        coEvery { rig.linker.link(any(), any(), any(), any()) } returns NetworkResult.Success(link)
        rig.capturingAsMe()
        rig.capturer.whileStopping = {
            rig.controller.callEnded()
            rig.host.forget()
        }

        rig.controller.stop()

        assertThat(rig.uploader.uploads).hasSize(1)
        assertThat(rig.controller.state.value.notice).isEqualTo(CallRecordingNotice.Saved)
    }

    @Test
    fun `a capture that began without a conversation is erased, even once the call has one`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig { host.conversationId = null }
        rig.signals.flow.emit(started("me"))
        rig.moveTo("group")

        rig.controller.stop()

        rig.assertKeptAndErased()
    }

    @Test
    fun `a call that moves while the recorder starts has its new conversation read too`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig { sealedServed = setOf("group") }
        rig.capturer.whileStarting = { rig.moveTo("group") }
        rig.capturingAsMe()

        rig.controller.stop()

        rig.assertKeptAndErased()
    }

    @Test
    fun `the move of another call leaves this capture alone`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig { sealedServed = setOf("elsewhere") }
        coEvery { rig.linker.link(any(), any(), any(), any()) } returns NetworkResult.Success(link)
        rig.capturingAsMe()
        rig.controller.conversationMoved("c2", "elsewhere")

        rig.controller.stop()

        assertThat(rig.uploader.uploads).hasSize(1)
    }

    @Test
    fun `nothing is captured in a conversation already known end to end`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig()
        rig.controller.request(CallRecordingKind.AUDIO)
        rig.sealedInMemory = setOf("conv")

        rig.signals.flow.emit(started("me"))

        assertThat(rig.capturer.started).isEmpty()
        assertThat(rig.controller.state.value.phase).isEqualTo(CallRecordingPhase.Idle)
        assertThat(rig.controller.state.value.notice).isEqualTo(CallRecordingNotice.EndToEndRefused)
        assertThat(rig.signals.stops).containsExactly("c1" to "r1")
    }

    @Test
    fun `declining is sent to the gateway and the stop broadcast clears the card`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig()
        rig.signals.flow.emit(requested())
        rig.controller.answer(accepted = false)
        rig.signals.flow.emit(stopped("refused"))

        assertThat(rig.signals.answers.single().third).isFalse()
        assertThat(rig.controller.state.value.phase).isEqualTo(CallRecordingPhase.Idle)
        assertThat(rig.controller.state.value.notice).isEqualTo(CallRecordingNotice.Stopped("refused", false))
    }

    @Test
    fun `a started broadcast naming someone else shows the indicator without capturing`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig()
        rig.signals.flow.emit(requested())
        rig.signals.flow.emit(started("peer"))

        assertThat(rig.controller.state.value.phase.isRecording).isTrue()
        assertThat(rig.capturer.started).isEmpty()
    }

    @Test
    fun `capture starts only on the broadcast naming me and a timeout stops it`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig { coEvery { linker.link(any(), any(), any(), any()) } returns NetworkResult.Success(link) }
        rig.controller.request(CallRecordingKind.AUDIO)
        assertThat(rig.capturer.started).isEmpty()

        rig.signals.flow.emit(started("me"))
        assertThat(rig.capturer.started).hasSize(1)

        rig.signals.flow.emit(stopped("timeout", wasRecording = true))
        assertThat(rig.capturer.stopCount).isEqualTo(1)
        assertThat(rig.controller.state.value.phase).isEqualTo(CallRecordingPhase.Idle)
    }

    @Test
    fun `a stopped capture is uploaded linked and announced as saved`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig { coEvery { linker.link("c1", "r1", "att1", any()) } returns NetworkResult.Success(link) }
        rig.controller.request(CallRecordingKind.AUDIO)
        rig.signals.flow.emit(started("me"))
        rig.controller.stop()

        assertThat(rig.signals.stops).containsExactly("c1" to "r1")
        assertThat(rig.controller.state.value.notice).isEqualTo(CallRecordingNotice.Saved)
    }

    @Test
    fun `a failed upload announces the failure`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig { uploader.result = Result.failure(IllegalStateException("x")) }
        rig.controller.request(CallRecordingKind.AUDIO)
        rig.signals.flow.emit(started("me"))
        rig.controller.stop()

        assertThat(rig.controller.state.value.notice).isEqualTo(CallRecordingNotice.SaveFailed)
    }

    @Test
    fun `a capture that cannot start gives up and tells the gateway`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig { capturer.starts = false }
        rig.controller.request(CallRecordingKind.AUDIO)
        rig.signals.flow.emit(started("me"))

        assertThat(rig.controller.state.value.phase).isEqualTo(CallRecordingPhase.Idle)
        assertThat(rig.controller.state.value.notice).isEqualTo(CallRecordingNotice.SaveFailed)
        assertThat(rig.signals.stops).containsExactly("c1" to "r1")
    }

    @Test
    fun `broadcasts of another call are ignored`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig { host.recordingCallId = "other" }
        rig.signals.flow.emit(requested())
        assertThat(rig.controller.state.value.phase).isEqualTo(CallRecordingPhase.Idle)
    }

    @Test
    fun `the end of the call switches the recording off`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig { coEvery { linker.link(any(), any(), any(), any()) } returns NetworkResult.Success(link) }
        rig.controller.request(CallRecordingKind.AUDIO)
        rig.signals.flow.emit(started("me"))
        rig.controller.callEnded()

        assertThat(rig.controller.state.value.phase).isEqualTo(CallRecordingPhase.Idle)
        assertThat(rig.capturer.stopCount).isEqualTo(1)
    }

    private fun Rig.cancelBeforeTheAck(): CompletableDeferred<Unit> {
        val ack = CompletableDeferred<Unit>()
        signals.ackGate = ack
        controller.request(CallRecordingKind.AUDIO)
        controller.stop()
        return ack
    }

    @Test
    fun `cancelling before the ack withdraws the request when the ack arrives`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig()
        val ack = rig.cancelBeforeTheAck()
        assertThat(rig.signals.stops).isEmpty()

        ack.complete(Unit)

        assertThat(rig.signals.stops).containsExactly("c1" to "r1")
        assertThat(rig.controller.state.value.phase).isEqualTo(CallRecordingPhase.Idle)
    }

    @Test
    fun `the broadcast of a cancelled request leaves the call idle and withdraws it once`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig()
        val ack = rig.cancelBeforeTheAck()

        rig.signals.flow.emit(requested(requester = "me"))
        ack.complete(Unit)

        assertThat(rig.controller.state.value.phase).isEqualTo(CallRecordingPhase.Idle)
        assertThat(rig.signals.stops).containsExactly("c1" to "r1")
    }

    @Test
    fun `a started for a cancelled request starts no capture and sends the stop`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig()
        rig.cancelBeforeTheAck()

        rig.signals.flow.emit(started("me"))

        assertThat(rig.capturer.started).isEmpty()
        assertThat(rig.controller.state.value.phase).isEqualTo(CallRecordingPhase.Idle)
        assertThat(rig.signals.stops).containsExactly("c1" to "r1")
    }

    @Test
    fun `a negative ack after the cancellation sends nothing`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig { signals.requestResult = Result.failure(CallRecordingRefusal("NO_PEER_TO_CONSENT")) }
        rig.cancelBeforeTheAck().complete(Unit)

        assertThat(rig.signals.stops).isEmpty()
        assertThat(rig.controller.state.value.notice).isNull()
    }

    @Test
    fun `cancelling while the conversation is still being read sends no request at all`() = runTest(UnconfinedTestDispatcher()) {
        val encryption = CompletableDeferred<Unit>()
        val rig = rig(encryptionGate = encryption)
        rig.controller.request(CallRecordingKind.AUDIO)
        rig.controller.stop()

        encryption.complete(Unit)

        assertThat(rig.signals.requests).isEmpty()
        assertThat(rig.signals.stops).isEmpty()
    }

    @Test
    fun `a request asked long after a cancelled one lost its ack is not withdrawn`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig { signals.requestResult = Result.failure(CallRecordingRefusal("TIMEOUT")) }
        rig.cancelBeforeTheAck().complete(Unit)

        rig.now = 60_000L
        rig.signals.ackGate = CompletableDeferred()
        rig.controller.request(CallRecordingKind.AUDIO)
        rig.signals.flow.emit(requested(requester = "me"))

        assertThat(rig.controller.state.value.phase).isInstanceOf(CallRecordingPhase.Pending::class.java)
        assertThat(rig.signals.stops).isEmpty()
    }

    @Test
    fun `a peer question reduced while asking is not overwritten and nothing is requested`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig()
        rig.state.interleave { CallRecordingRules.onSocketEvent(it, requested(), "c1", "me", 0L).state }

        val job = rig.controller.request(CallRecordingKind.AUDIO)

        val phase = rig.controller.state.value.phase as CallRecordingPhase.Pending
        assertThat(phase.mustAnswer).isTrue()
        assertThat(job).isNull()
        assertThat(rig.signals.requests).isEmpty()
    }

    @Test
    fun `a write landing while asking is kept and the ticket followed is the one written`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig()
        rig.state.interleave { it.copy(askTicket = 5, withdrawnRecordingIds = setOf("r0")) }

        rig.controller.request(CallRecordingKind.AUDIO)

        val written = rig.controller.state.value
        assertThat(written.askTicket).isEqualTo(6)
        assertThat(written.withdrawnRecordingIds).containsExactly("r0")
        assertThat(written.phase).isInstanceOf(CallRecordingPhase.Pending::class.java)
    }

    @Test
    fun `the controller never assigns its state directly`() {
        val source = File("src/main/kotlin/me/meeshy/sdk/call/CallRecordingController.kt").readText()

        assertThat(source).contains("compareAndSet")
        assertThat(Regex("""_state\s*\.\s*value\s*=(?!=)""").findAll(source).map { it.value }.toList()).isEmpty()
    }

    @Test
    fun `dismissing clears the notice`() = runTest(UnconfinedTestDispatcher()) {
        val rig = rig()
        rig.signals.flow.emit(requested())
        rig.signals.flow.emit(stopped("refused"))
        rig.controller.dismissNotice()
        assertThat(rig.controller.state.value.notice).isNull()
    }
}
