package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.feature.calls.R
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.call.CallCaptionsGate
import me.meeshy.sdk.model.call.CallCaptionsState
import me.meeshy.sdk.model.call.CallJournalSegment
import me.meeshy.sdk.model.call.CallLiveJournal
import me.meeshy.sdk.model.call.CallEndReason
import me.meeshy.sdk.model.call.CallEvent
import me.meeshy.sdk.model.call.CallParticipantLeftPayload
import me.meeshy.sdk.model.call.CallState
import me.meeshy.sdk.model.call.CallTranscriptEntry
import me.meeshy.sdk.model.call.CallTranscriptionActive
import me.meeshy.sdk.model.call.CallTranslatedSegmentPayload
import me.meeshy.sdk.model.call.CallTranslatedSegmentRef
import me.meeshy.sdk.model.call.CaptionsMode
import me.meeshy.sdk.model.call.DataChannelCodec
import me.meeshy.sdk.session.SessionRepository
import org.junit.Test

/**
 * #13333 — the captions of the call, reception half (iOS `CallManager+Transcription`,
 * `CallSignalingRouter.observeTranscription`, `CallManager+DataChannel`).
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CallCaptionsControllerTest {
    private val relayed = MutableSharedFlow<CallTranslatedSegmentPayload>(extraBufferCapacity = 8)
    private val dataChannel = MutableSharedFlow<ByteArray>(extraBufferCapacity = 8)
    private val listening = MutableSharedFlow<CallTranscriptionActive>(extraBufferCapacity = 8)
    private val left = MutableSharedFlow<CallParticipantLeftPayload>(extraBufferCapacity = 8)
    private val announced = mutableListOf<Pair<String, Boolean>>()
    private val refusals = mutableListOf<CallCaptionsGate>()
    private val session = mockk<SessionRepository> {
        every { currentUser } returns MutableStateFlow<MeeshyUser?>(MeeshyUser(id = "me", username = "me", systemLanguage = "fr"))
    }
    private var elapsedNow = 42_000L
    private val info = CallSessionInfo(callId = "call-1", config = CallConfig.EMPTY.copy(peerId = "peer", peerName = "Ada", conversationId = "conv-1"))

    private fun runController(endToEnd: Boolean? = false, block: suspend TestScope.(CallCaptionsController) -> Unit) =
        runController(CallConversationRegime { endToEnd }, block)

    /** A regime read again during the call (#13725): [answer] is what the next read says, [reads] counts them. */
    private inner class ChangingRegime(var answer: Boolean?) : CallConversationRegime {
        val changed = MutableSharedFlow<Unit>(extraBufferCapacity = 4)
        var reads = 0
        override suspend fun isEndToEnd(conversationId: String): Boolean? {
            reads += 1
            return answer
        }
        override fun changes(conversationId: String) = changed
    }

    private fun runController(regime: CallConversationRegime, block: suspend TestScope.(CallCaptionsController) -> Unit) = runTest {
        val controller = CallCaptionsController(
            wires = CallCaptionsWires(relayed, dataChannel, listening, left) { id, active -> announced += id to active },
            session = session,
            regime = regime,
            notice = CallCaptionsRefusalNotice { refusals += it },
            clock = { 5_000L },
            scope = CoroutineScope(UnconfinedTestDispatcher(testScheduler)),
            elapsed = { elapsedNow },
        )
        block(controller)
        controller.onCleared()
    }

    private fun CallCaptionsController.connected() = onTransition(CallState.Idle, CallState.Connected, info)

    private fun relay(text: String = "How are you?", translated: String? = "Comment vas-tu ?", callId: String = "call-1", id: String = "w1") =
        CallTranslatedSegmentPayload(
            callId = callId,
            segment = CallTranslatedSegmentRef(
                id = id, text = text, translatedText = translated, speakerId = "peer", isFinal = true,
                sourceLanguage = "en", targetLanguage = "fr", capturedAtMs = 1_000,
            ),
        )

    @Test
    fun `opening the captions tells the peers I read them, once, and closing tells them I stopped`() = runController { controller ->
        controller.connected()

        controller.advance()
        controller.advance()
        controller.advance()

        assertThat(announced).containsExactly("call-1" to true, "call-1" to false).inOrder()
    }

    @Test
    fun `the peer's words land translated by the Prisme, merged across the data channel and the relay`() = runController { controller ->
        controller.connected()
        controller.advance()

        dataChannel.tryEmit(DataChannelCodec.encodeTranscriptEntry(CallTranscriptEntry("w1", "call-1", "peer", "", "How are", "en", 900, isFinal = false)))
        relayed.tryEmit(relay())

        val journal = controller.state.value.journal.segments
        assertThat(journal).hasSize(1)
        assertThat(journal.single().text).isEqualTo("How are you?")
        assertThat(journal.single().translatedText).isEqualTo("Comment vas-tu ?")
        assertThat(journal.single().capturedAtMs).isEqualTo(900)
    }

    @Test
    fun `a peer's line is stamped with the local reception of its FINAL on the monotonic clock, never the speaker's (#20298)`() = runController { controller ->
        controller.connected()

        dataChannel.tryEmit(DataChannelCodec.encodeTranscriptEntry(CallTranscriptEntry("w1", "call-1", "peer", "", "How are", "en", 900, isFinal = false)))
        elapsedNow = 47_000L
        relayed.tryEmit(relay())

        val line = controller.state.value.journal.segments.single()
        assertThat(line.receivedAtElapsedMs).isEqualTo(47_000L)
        assertThat(line.capturedAtMs).isEqualTo(900)
    }

    @Test
    fun `the journal keeps what was transcribed while my captions were off, never another call's words (#17342)`() = runController { controller ->
        controller.connected()
        relayed.tryEmit(relay())
        controller.advance()
        relayed.tryEmit(relay(callId = "call-2", id = "w2"))

        assertThat(controller.state.value.journal.segments).hasSize(1)
    }

    @Test
    fun `the journal survives a reconnection and the captions closed again, and dies with the call (#17342)`() = runController { controller ->
        controller.connected()
        controller.advance()
        relayed.tryEmit(relay())

        controller.onTransition(CallState.Connected, CallState.Reconnecting(1), info)
        controller.onTransition(CallState.Reconnecting(1), CallState.Connected, info)
        controller.advance()
        controller.advance()

        assertThat(controller.state.value.isPanelOpen).isFalse()
        assertThat(controller.state.value.journal.segments).hasSize(1)

        controller.onTransition(CallState.Connected, CallState.Ended(CallEndReason.Local), info)
        assertThat(controller.state.value.journal.isEmpty).isTrue()
    }

    @Test
    fun `the call clock starts when the media first flows and a reconnection does not restart it (#17342)`() = runController { controller ->
        assertThat(controller.state.value.callStartedAtMs).isNull()

        controller.connected()
        controller.onTransition(CallState.Connected, CallState.Reconnecting(1), info)
        controller.onTransition(CallState.Reconnecting(1), CallState.Connected, info)

        assertThat(controller.state.value.callStartedAtMs).isEqualTo(5_000L)

        controller.onTransition(CallState.Connected, CallState.Ended(CallEndReason.Local), info)
        assertThat(controller.state.value.callStartedAtMs).isNull()
    }

    @Test
    fun `a peer's words arrive in the journal on both transports while my captions have never been opened (#17342)`() = runController { controller ->
        controller.connected()

        dataChannel.tryEmit(DataChannelCodec.encodeTranscriptEntry(CallTranscriptEntry("w1", "call-1", "peer", "", "How are", "en", 900, isFinal = false)))
        relayed.tryEmit(relay())

        assertThat(controller.state.value.isPanelOpen).isFalse()
        assertThat(controller.state.value.journal.segments.single().translatedText).isEqualTo("Comment vas-tu ?")
    }

    @Test
    fun `an end-to-end conversation never opens the captions, says why, and never asks the peer for its words`() =
        runController(endToEnd = true) { controller ->
            controller.connected()

            controller.advance()
            relayed.tryEmit(relay())

            assertThat(controller.state.value.mode).isEqualTo(CaptionsMode.Off)
            assertThat(controller.state.value.gate).isEqualTo(CallCaptionsGate.EndToEnd)
            assertThat(refusals).containsExactly(CallCaptionsGate.EndToEnd)
            assertThat(announced).isEmpty()
            assertThat(controller.state.value.journal.isEmpty).isTrue()
        }

    @Test
    fun `a regime that cannot be read keeps the captions closed (fail-closed)`() = runController(endToEnd = null) { controller ->
        controller.connected()

        controller.advance()

        assertThat(controller.state.value.gate).isEqualTo(CallCaptionsGate.Unresolved)
        assertThat(announced).isEmpty()
        assertThat(refusals).containsExactly(CallCaptionsGate.Unresolved)
    }

    @Test
    fun `a peer who opens their captions invites me, until they close or leave`() = runController { controller ->
        controller.connected()

        listening.tryEmit(CallTranscriptionActive("call-1", "peer", active = true))
        assertThat(controller.state.value.invitesToOpen).isTrue()

        left.tryEmit(CallParticipantLeftPayload(callId = "call-1", userId = "peer"))
        assertThat(controller.state.value.invitesToOpen).isFalse()
    }

    @Test
    fun `a newcomer is told again that I read the captions`() = runController { controller ->
        controller.connected()
        controller.advance()

        controller.onRemoteEvent(CallEvent.ParticipantJoined("p2"), info)

        assertThat(announced).containsExactly("call-1" to true, "call-1" to true).inOrder()
    }

    @Test
    fun `the end of the call forgets the journal and the panel`() = runController { controller ->
        controller.connected()
        controller.advance()
        relayed.tryEmit(relay())

        controller.onTransition(CallState.Connected, CallState.Ended(CallEndReason.Local), info)

        assertThat(controller.state.value.journal.isEmpty).isTrue()
        assertThat(controller.state.value.mode).isEqualTo(CaptionsMode.Off)
    }

    @Test
    fun `the band's Journal button asks the screen to open the journal`() = runController { controller ->
        var asked = 0
        val job = CoroutineScope(UnconfinedTestDispatcher(testScheduler)).launch { controller.journalRequests.collect { asked++ } }
        controller.openJournal()
        job.cancel()

        assertThat(asked).isEqualTo(1)
    }

    @Test
    fun `#24207 the chip says whether somebody has spoken`() {
        val segment = CallJournalSegment(
            wireId = "w", speakerId = "u", speakerDisplayName = "Awa", text = "Salut", language = "fr",
            isFinal = true, capturedAtMs = 0,
        )
        val spoken = CallCaptionsState(gate = CallCaptionsGate.Open, journal = CallLiveJournal().receive(segment))

        assertThat(CallCaptionsChip.of(CallCaptionsState(gate = CallCaptionsGate.Open)).hasLines).isFalse()
        assertThat(CallCaptionsChip.of(spoken).hasLines).isTrue()
    }

    @Test
    fun `the Captions button says its state, the invitation, or why it does not open`() {
        val off = CallCaptionsPresenter.captions(CallCaptionsChip(gate = CallCaptionsGate.Open))
        val on = CallCaptionsPresenter.captions(CallCaptionsChip(mode = CaptionsMode.Translated, gate = CallCaptionsGate.Open))
        val invited = CallCaptionsPresenter.captions(CallCaptionsChip(invitesToOpen = true, gate = CallCaptionsGate.Open))
        val sealed = CallCaptionsPresenter.captions(CallCaptionsChip(gate = CallCaptionsGate.EndToEnd))

        assertThat(off.isActive).isFalse()
        assertThat(on.isActive).isTrue()
        assertThat(on.hintRes).isEqualTo(R.string.call_captions_state_translated)
        assertThat(invited.hintRes).isEqualTo(R.string.call_captions_peer_active)
        assertThat(sealed.hintRes).isEqualTo(R.string.call_captions_end_to_end)
    }

    @Test
    fun `a regime unreadable at the start is read again on a tap, and the captions open once it reads clear`() {
        val regime = ChangingRegime(answer = null)
        runController(regime) { controller ->
            controller.connected()
            regime.answer = false

            controller.advance()

            assertThat(controller.state.value.gate).isEqualTo(CallCaptionsGate.Open)
            assertThat(controller.state.value.mode).isEqualTo(CaptionsMode.Translated)
            assertThat(announced).containsExactly("call-1" to true)
            assertThat(refusals).isEmpty()
        }
    }

    @Test
    fun `each tap on a regime still unreadable reads once and says why, never in a loop`() {
        val regime = ChangingRegime(answer = null)
        runController(regime) { controller ->
            controller.connected()

            controller.advance()
            controller.advance()

            assertThat(regime.reads).isEqualTo(3)
            assertThat(refusals).containsExactly(CallCaptionsGate.Unresolved, CallCaptionsGate.Unresolved)
            assertThat(announced).isEmpty()
        }
    }

    @Test
    fun `the regime landing during the call reopens the gate without waiting for the next call`() {
        val regime = ChangingRegime(answer = null)
        runController(regime) { controller ->
            controller.connected()

            regime.answer = false
            regime.changed.tryEmit(Unit)

            assertThat(controller.state.value.gate).isEqualTo(CallCaptionsGate.Open)
            assertThat(controller.state.value.mode).isEqualTo(CaptionsMode.Off)
            assertThat(announced).isEmpty()
        }
    }

    @Test
    fun `an end-to-end conversation stays closed whatever is read again, and a tap reads nothing`() {
        val regime = ChangingRegime(answer = true)
        runController(regime) { controller ->
            controller.connected()

            regime.answer = false
            regime.changed.tryEmit(Unit)
            controller.advance()

            assertThat(controller.state.value.gate).isEqualTo(CallCaptionsGate.EndToEnd)
            assertThat(regime.reads).isEqualTo(1)
            assertThat(refusals).containsExactly(CallCaptionsGate.EndToEnd)
            assertThat(announced).isEmpty()
        }
    }

    @Test
    fun `an open panel closes when the update reads the conversation sealed, and the peers are told`() {
        val regime = ChangingRegime(answer = false)
        runController(regime) { controller ->
            controller.connected()
            controller.advance()

            regime.answer = true
            regime.changed.tryEmit(Unit)

            assertThat(controller.state.value.gate).isEqualTo(CallCaptionsGate.EndToEnd)
            assertThat(controller.state.value.mode).isEqualTo(CaptionsMode.Off)
            assertThat(announced).containsExactly("call-1" to true, "call-1" to false).inOrder()
        }
    }
}
