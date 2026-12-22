package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import me.meeshy.feature.calls.R
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.call.CallCaptionsGate
import me.meeshy.sdk.model.call.CallEndReason
import me.meeshy.sdk.model.call.CallParticipantLeftPayload
import me.meeshy.sdk.model.call.CallState
import me.meeshy.sdk.model.call.CallTranscriptEntry
import me.meeshy.sdk.model.call.CallTranscriptionActive
import me.meeshy.sdk.model.call.CallTranslatedSegmentPayload
import me.meeshy.sdk.model.call.DataChannelCodec
import me.meeshy.sdk.model.call.DataChannelInbound
import me.meeshy.sdk.model.call.OwnSpeechReadiness
import me.meeshy.sdk.model.call.OwnSpeechSupport
import me.meeshy.sdk.model.speech.TranscriptionPermission
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.speech.CallSpeechEvent
import org.junit.Test

/**
 * #13718 — my words captioned on Android during the call and sent to my peers like iOS
 * (`CallManager.toggleTranscription`, `TranscriptionCapturePolicy`, `emitPartialEntry`,
 * `emitFinalSegment`), never in an end-to-end conversation.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CallOwnSpeechControllerTest {
    private val listening = MutableSharedFlow<CallTranscriptionActive>(extraBufferCapacity = 8)
    private val muted = MutableStateFlow(false)
    private val heard = MutableSharedFlow<CallSpeechEvent>(extraBufferCapacity = 16)
    private val requestedTags = mutableListOf<String>()
    private val askedLanguages = mutableListOf<String>()
    private val sentToPeer = mutableListOf<CallTranscriptEntry>()
    private val relayed = mutableListOf<Pair<String, Map<String, Any?>>>()
    private val announced = mutableListOf<Pair<String, Boolean>>()
    private var sealedNow = false
    private val session = mockk<SessionRepository> {
        every { currentUser } returns MutableStateFlow<MeeshyUser?>(
            MeeshyUser(id = "me", username = "me", displayName = "Moi", systemLanguage = "fr"),
        )
    }
    private val info = CallSessionInfo(callId = "call-1", config = CallConfig.EMPTY.copy(peerId = "peer", peerName = "Ada", conversationId = "conv-1"))

    private class Harness(val captions: CallCaptionsController, val own: CallOwnSpeechController)

    private fun runHarness(
        endToEnd: Boolean? = false,
        readiness: OwnSpeechReadiness = OwnSpeechReadiness(OwnSpeechSupport.Available, "fr-FR"),
        eager: Boolean = true,
        permissions: CallTranscriptionPermissions = CallTranscriptionPermissions.Granted,
        block: suspend TestScope.(Harness) -> Unit,
    ) = runTest {
        val scope = CoroutineScope(if (eager) UnconfinedTestDispatcher(testScheduler) else StandardTestDispatcher(testScheduler))
        val captions = CallCaptionsController(
            wires = CallCaptionsWires(
                relayed = MutableSharedFlow<CallTranslatedSegmentPayload>(),
                dataChannel = MutableSharedFlow(),
                listeningPeers = listening,
                participantsLeft = MutableSharedFlow<CallParticipantLeftPayload>(),
            ) { id, active -> announced += id to active },
            session = session,
            regime = CallConversationRegime { endToEnd },
            notice = CallCaptionsRefusalNotice { },
            clock = { 5_000L },
            elapsed = { 0L },
            scope = scope,
        )
        var minted = 0
        val own = CallOwnSpeechController(
            wires = CallOwnSpeechWires(
                muted = muted,
                readiness = { language -> askedLanguages += language; readiness },
                capture = { tag -> requestedTags += tag; heard },
                sendToPeer = { bytes -> (DataChannelCodec.decode(bytes) as? DataChannelInbound.TranscriptEntry)?.let { sentToPeer += it.entry }; true },
                relay = { callId, segment -> relayed += callId to segment },
                sealedNow = { sealedNow },
            ),
            captions = captions,
            session = session,
            clock = { 10_000L + 1_000L * minted },
            mint = { "u${++minted}" },
            scope = scope,
            permissions = permissions,
        )
        val harness = Harness(captions, own)
        block(harness)
        own.onCleared()
        captions.onCleared()
    }

    private fun Harness.connected() {
        captions.onTransition(CallState.Idle, CallState.Connected, info)
        own.onTransition(CallState.Idle, CallState.Connected, info)
    }

    private val isCapturing: Boolean get() = heard.subscriptionCount.value > 0

    @Test
    fun `opening my captions captures my spoken language and my words reach the peer, the gateway and my journal`() = runHarness { h ->
        h.connected()
        h.captions.advance()

        heard.tryEmit(CallSpeechEvent.Partial("Bon"))
        heard.tryEmit(CallSpeechEvent.Final("Bonjour à tous", 0.9))

        assertThat(askedLanguages).containsExactly("fr")
        assertThat(requestedTags).containsExactly("fr-FR")
        assertThat(sentToPeer.map { it.id to it.isFinal }).containsExactly("u1" to false, "u1" to true).inOrder()
        assertThat(sentToPeer.map { it.text }).containsExactly("Bon", "Bonjour à tous").inOrder()
        assertThat(sentToPeer.all { it.callId == "call-1" && it.speakerId == "me" && it.language == "fr" && it.speakerDisplayName == "Moi" }).isTrue()
        assertThat(relayed).hasSize(1)
        assertThat(relayed.single().first).isEqualTo("call-1")
        assertThat(relayed.single().second).containsAtLeast("id", "u1", "text", "Bonjour à tous", "isFinal", true, "language", "fr")
        val mine = h.captions.state.value.journal.segments.single()
        assertThat(mine.speakerId).isEqualTo("me")
        assertThat(mine.text).isEqualTo("Bonjour à tous")
        assertThat(mine.isFinal).isTrue()
    }

    @Test
    fun `a peer who reads captions starts my capture with my panel closed, and muting my microphone stops it`() = runHarness { h ->
        h.connected()

        listening.tryEmit(CallTranscriptionActive("call-1", "peer", active = true))
        assertThat(isCapturing).isTrue()

        muted.value = true
        assertThat(isCapturing).isFalse()

        muted.value = false
        listening.tryEmit(CallTranscriptionActive("call-1", "peer", active = false))
        assertThat(isCapturing).isFalse()
    }

    @Test
    fun `a segment already in flight when I mute never leaves, even before the capture has stopped`() = runHarness(eager = false) { h ->
        h.connected()
        advanceUntilIdle()
        h.captions.advance()
        advanceUntilIdle()
        assertThat(isCapturing).isTrue()

        muted.value = true
        heard.tryEmit(CallSpeechEvent.Final("Bonjour", 0.9))
        advanceUntilIdle()

        assertThat(sentToPeer).isEmpty()
        assertThat(relayed).isEmpty()
        assertThat(h.captions.state.value.journal.segments).isEmpty()
        assertThat(isCapturing).isFalse()
    }

    @Test
    fun `unmuting after a cut resumes the capture and my next words leave again`() = runHarness { h ->
        h.connected()
        h.captions.advance()
        muted.value = true
        assertThat(isCapturing).isFalse()

        muted.value = false
        assertThat(isCapturing).isTrue()
        heard.tryEmit(CallSpeechEvent.Partial("Re"))

        assertThat(sentToPeer.map { it.text }).containsExactly("Re")
    }

    @Test
    fun `serving a peer with my panel closed, my final still enters my journal`() = runHarness { h ->
        h.connected()
        listening.tryEmit(CallTranscriptionActive("call-1", "peer", active = true))

        heard.tryEmit(CallSpeechEvent.Partial("Bon"))
        heard.tryEmit(CallSpeechEvent.Final("Bonjour", 0.9))

        assertThat(sentToPeer.map { it.text }).containsExactly("Bon", "Bonjour").inOrder()
        assertThat(h.captions.state.value.journal.segments.map { it.text }).containsExactly("Bonjour")
    }

    @Test
    fun `an end-to-end conversation never captures my words, even when a peer asks`() = runHarness(endToEnd = true) { h ->
        h.connected()
        listening.tryEmit(CallTranscriptionActive("call-1", "peer", active = true))
        h.captions.advance()

        assertThat(requestedTags).isEmpty()
        assertThat(askedLanguages).isEmpty()
        assertThat(sentToPeer).isEmpty()
        assertThat(relayed).isEmpty()
    }

    @Test
    fun `a regime not read yet never captures either`() = runHarness(endToEnd = null) { h ->
        h.connected()
        listening.tryEmit(CallTranscriptionActive("call-1", "peer", active = true))

        assertThat(requestedTags).isEmpty()
    }

    @Test
    fun `a conversation learned sealed during the call stops the capture before anything leaves`() = runHarness { h ->
        h.connected()
        h.captions.advance()
        heard.tryEmit(CallSpeechEvent.Partial("Bon"))

        sealedNow = true
        heard.tryEmit(CallSpeechEvent.Final("Bonjour", 0.9))

        assertThat(sentToPeer.map { it.text }).containsExactly("Bon")
        assertThat(relayed).isEmpty()
        assertThat(isCapturing).isFalse()
        assertThat(h.captions.state.value.gate).isEqualTo(CallCaptionsGate.EndToEnd)
        assertThat(h.captions.state.value.isPanelOpen).isFalse()
        assertThat(announced.last()).isEqualTo("call-1" to false)
    }

    @Test
    fun `a device that cannot caption never captures, and the button says my words are not captioned`() =
        runHarness(readiness = OwnSpeechReadiness(OwnSpeechSupport.DeviceUnsupported, null)) { h ->
            h.connected()
            h.captions.advance()

            assertThat(requestedTags).isEmpty()
            assertThat(h.captions.state.value.ownSpeech).isEqualTo(OwnSpeechSupport.DeviceUnsupported)
            val chip = CallCaptionsChip.of(h.captions.state.value)
            assertThat(CallCaptionsPresenter.captions(chip).hintRes).isEqualTo(R.string.call_captions_local_unsupported)
        }

    @Test
    fun `a recognizer that turns out unable mid-call stops the capture and says why`() = runHarness { h ->
        h.connected()
        h.captions.advance()

        heard.tryEmit(CallSpeechEvent.Unavailable(OwnSpeechSupport.LanguageMissing))

        assertThat(isCapturing).isFalse()
        assertThat(CallCaptionsPresenter.captions(CallCaptionsChip.of(h.captions.state.value)).hintRes)
            .isEqualTo(R.string.call_captions_local_language_missing)
    }

    @Test
    fun `the end of the call stops the capture`() = runHarness { h ->
        h.connected()
        h.captions.advance()

        val ended = CallState.Ended(CallEndReason.Local)
        h.captions.onTransition(CallState.Connected, ended, info)
        h.own.onTransition(CallState.Connected, ended, info)

        assertThat(isCapturing).isFalse()
    }

    private class FakePermissions(
        var state: TranscriptionPermission,
        private val afterRequest: TranscriptionPermission = state,
        private val systemAnswer: CompletableDeferred<TranscriptionPermission>? = null,
        private val failure: Exception? = null,
    ) : CallTranscriptionPermissions {
        var asked = 0
        var requested = 0
        var cancelled = 0
        var answer: ((Boolean) -> Unit)? = null

        override fun read() = state

        override suspend fun requestSystem(): TranscriptionPermission {
            requested++
            failure?.let { throw it }
            systemAnswer?.let { return it.await() }
            state = afterRequest
            return state
        }

        override fun ask(answer: (Boolean) -> Unit) {
            asked++
            this.answer = answer
        }

        override fun cancelAsk() {
            cancelled++
        }
    }

    @Test
    fun `my panel open with the permission undetermined asks the system directly and captures once it is granted`() {
        val permissions = FakePermissions(TranscriptionPermission.NOT_DETERMINED, afterRequest = TranscriptionPermission.AUTHORIZED)
        runHarness(permissions = permissions) { h ->
            h.connected()
            h.captions.advance()

            assertThat(permissions.requested).isEqualTo(1)
            assertThat(permissions.asked).isEqualTo(0)
            assertThat(isCapturing).isTrue()
        }
    }

    @Test
    fun `only the peer reads, the permission undetermined, the request goes through the plaque, and accepting asks the system then captures`() {
        val permissions = FakePermissions(TranscriptionPermission.NOT_DETERMINED, afterRequest = TranscriptionPermission.AUTHORIZED)
        runHarness(permissions = permissions) { h ->
            h.connected()
            listening.tryEmit(CallTranscriptionActive("call-1", "peer", active = true))

            assertThat(permissions.asked).isEqualTo(1)
            assertThat(permissions.requested).isEqualTo(0)
            assertThat(isCapturing).isFalse()

            permissions.answer!!(true)

            assertThat(permissions.requested).isEqualTo(1)
            assertThat(isCapturing).isTrue()
        }
    }

    @Test
    fun `declining the plaque captures nothing and does not ask again during the call`() {
        val permissions = FakePermissions(TranscriptionPermission.NOT_DETERMINED)
        runHarness(permissions = permissions) { h ->
            h.connected()
            listening.tryEmit(CallTranscriptionActive("call-1", "peer", active = true))
            permissions.answer!!(false)

            muted.value = true
            muted.value = false

            assertThat(permissions.asked).isEqualTo(1)
            assertThat(permissions.requested).isEqualTo(0)
            assertThat(isCapturing).isFalse()
        }
    }

    @Test
    fun `a denied permission asks nothing and captures nothing`() {
        val permissions = FakePermissions(TranscriptionPermission.DENIED)
        runHarness(permissions = permissions) { h ->
            h.connected()
            h.captions.advance()
            listening.tryEmit(CallTranscriptionActive("call-1", "peer", active = true))

            assertThat(permissions.asked).isEqualTo(0)
            assertThat(permissions.requested).isEqualTo(0)
            assertThat(isCapturing).isFalse()
        }
    }

    @Test
    fun `a language the device cannot recognize asks nothing, the panel says it`() {
        val permissions = FakePermissions(TranscriptionPermission.NOT_DETERMINED)
        runHarness(readiness = OwnSpeechReadiness(OwnSpeechSupport.LanguageMissing, null), permissions = permissions) { h ->
            h.connected()
            h.captions.advance()
            listening.tryEmit(CallTranscriptionActive("call-1", "peer", active = true))

            assertThat(permissions.asked).isEqualTo(0)
            assertThat(permissions.requested).isEqualTo(0)
            assertThat(isCapturing).isFalse()
            assertThat(CallCaptionsPresenter.captions(CallCaptionsChip.of(h.captions.state.value)).hintRes)
                .isEqualTo(R.string.call_captions_local_language_missing)
        }
    }

    @Test
    fun `the end of the call withdraws the request still waiting in the plaque`() {
        val permissions = FakePermissions(TranscriptionPermission.NOT_DETERMINED)
        runHarness(permissions = permissions) { h ->
            h.connected()
            listening.tryEmit(CallTranscriptionActive("call-1", "peer", active = true))

            val ended = CallState.Ended(CallEndReason.Local)
            h.own.onTransition(CallState.Connected, ended, info)

            assertThat(permissions.cancelled).isEqualTo(1)
        }
    }

    @Test
    fun `declining the plaque does not stop my own panel from asking the system, like iOS`() {
        val permissions = FakePermissions(TranscriptionPermission.NOT_DETERMINED, afterRequest = TranscriptionPermission.AUTHORIZED)
        runHarness(permissions = permissions) { h ->
            h.connected()
            listening.tryEmit(CallTranscriptionActive("call-1", "peer", active = true))
            permissions.answer!!(false)

            h.captions.advance()

            assertThat(permissions.requested).isEqualTo(1)
            assertThat(isCapturing).isTrue()
        }
    }

    @Test
    fun `a system answer that arrives after the call ended does not silence the next call`() {
        val late = CompletableDeferred<TranscriptionPermission>()
        val permissions = FakePermissions(TranscriptionPermission.NOT_DETERMINED, systemAnswer = late)
        runHarness(permissions = permissions) { h ->
            h.connected()
            h.captions.advance()
            assertThat(permissions.requested).isEqualTo(1)

            val ended = CallState.Ended(CallEndReason.Local)
            h.captions.onTransition(CallState.Connected, ended, info)
            h.own.onTransition(CallState.Connected, ended, info)
            late.complete(TranscriptionPermission.DENIED)

            h.connected()
            h.captions.advance()

            assertThat(permissions.requested).isEqualTo(2)
        }
    }

    @Test
    fun `a system request that fails asks once and never loops`() {
        val permissions = FakePermissions(TranscriptionPermission.NOT_DETERMINED, failure = IllegalStateException("no activity"))
        runHarness(permissions = permissions) { h ->
            h.connected()
            h.captions.advance()
            muted.value = true
            muted.value = false

            assertThat(permissions.requested).isEqualTo(1)
            assertThat(isCapturing).isFalse()
        }
    }
}
