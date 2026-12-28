package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import java.io.File
import org.junit.Test

private const val SHARED_RECORDING_TYPES = "packages/shared/types/call-recording.ts"

class CallRecordingRulesTest {
    private val idle = CallRecordingState()

    private fun requested(
        requester: String = "peer",
        required: List<String> = listOf("me"),
        kind: CallRecordingKind = CallRecordingKind.AUDIO,
        callId: String = "c1",
    ) = CallRecordingSocketEvent.Requested(CallRecordingRequested(callId, "r1", requester, required, kind, null))

    private fun started(recorder: String = "me", callId: String = "c1", kind: CallRecordingKind = CallRecordingKind.AUDIO) =
        CallRecordingSocketEvent.Started(CallRecordingStarted(callId, "r1", recorder, kind))

    private fun stopped(reason: String = "refused", wasRecording: Boolean = false, id: String = "r1", callId: String = "c1") =
        CallRecordingSocketEvent.Stopped(CallRecordingStopped(callId, id, reason, null, wasRecording))

    private fun receive(
        state: CallRecordingState,
        event: CallRecordingSocketEvent,
        call: String? = "c1",
        viewer: String? = "me",
        now: Long = 0L,
    ) = CallRecordingRules.onSocketEvent(state, event, call, viewer, now)

    @Test
    fun `only a regime read as clear opens the recording, sealed or unread it is refused (#22294)`() {
        assertThat(CallRecordingRules.regimeOf(endToEnd = false)).isEqualTo(CallRecordingRegime.Open)
        assertThat(CallRecordingRules.regimeOf(endToEnd = true)).isEqualTo(CallRecordingRegime.Refused)
        assertThat(CallRecordingRules.regimeOf(endToEnd = null)).isEqualTo(CallRecordingRegime.Refused)
    }

    @Test
    fun `a request naming me as a required consenter asks me to answer`() {
        val reduction = receive(idle, requested())
        val phase = reduction.state.phase as CallRecordingPhase.Pending
        assertThat(phase.mustAnswer).isTrue()
        assertThat(phase.mine).isFalse()
        assertThat(reduction.capture).isEqualTo(CallRecordingCapture.None)
    }

    @Test
    fun `my own request waits without being asked to answer`() {
        val phase = receive(idle, requested(requester = "me", required = listOf("peer"))).state.phase as CallRecordingPhase.Pending
        assertThat(phase.mine).isTrue()
        assertThat(phase.mustAnswer).isFalse()
    }

    @Test
    fun `a request for a video recording is remembered so the card says it`() {
        assertThat(receive(idle, requested(kind = CallRecordingKind.VIDEO)).state.kind).isEqualTo(CallRecordingKind.VIDEO)
    }

    @Test
    fun `a broadcast of another call is ignored`() {
        val reduction = receive(idle, requested(callId = "other"))
        assertThat(reduction.state).isEqualTo(idle)
        assertThat(receive(idle, requested(), call = null).state).isEqualTo(idle)
    }

    @Test
    fun `capture starts only when the broadcast names me as the recorder`() {
        val pending = receive(idle, requested(requester = "me", required = listOf("peer"))).state
        val mine = receive(pending, started(recorder = "me"))
        assertThat(mine.capture).isEqualTo(CallRecordingCapture.Begin("c1", "r1", CallRecordingKind.AUDIO))
        assertThat(mine.state.phase).isEqualTo(CallRecordingPhase.Recording("c1", "r1", "me", mine = true))
        assertThat(mine.state.capturingRecordingId).isEqualTo("r1")

        val theirs = receive(pending, started(recorder = "peer"))
        assertThat(theirs.capture).isEqualTo(CallRecordingCapture.None)
        assertThat(theirs.state.phase).isEqualTo(CallRecordingPhase.Recording("c1", "r1", "peer", mine = false))
        assertThat(theirs.state.capturingRecordingId).isNull()
    }

    @Test
    fun `a second started for a running capture does not begin another`() {
        val first = receive(idle, started()).state
        assertThat(receive(first, started()).capture).isEqualTo(CallRecordingCapture.None)
    }

    @Test
    fun `any stop of the running recording ends the capture and leaves a notice`() {
        val recording = receive(idle, started()).state
        val reduction = receive(recording, stopped(reason = "participant-joined", wasRecording = true))
        assertThat(reduction.state.phase).isEqualTo(CallRecordingPhase.Idle)
        assertThat(reduction.state.capturingRecordingId).isNull()
        assertThat(reduction.state.notice).isEqualTo(CallRecordingNotice.Stopped("participant-joined", true))
        assertThat(reduction.capture).isEqualTo(CallRecordingCapture.Finish)
    }

    @Test
    fun `a refusal stops a pending request without capture`() {
        val pending = receive(idle, requested()).state
        val reduction = receive(pending, stopped(reason = "refused"))
        assertThat(reduction.state.phase).isEqualTo(CallRecordingPhase.Idle)
        assertThat(reduction.state.notice).isEqualTo(CallRecordingNotice.Stopped("refused", false))
        assertThat(reduction.capture).isEqualTo(CallRecordingCapture.None)
    }

    @Test
    fun `a stop of an unknown recording is ignored`() {
        val pending = receive(idle, requested()).state
        assertThat(receive(pending, stopped(id = "zzz")).state).isEqualTo(pending)
    }

    @Test
    fun `asking opens only from idle and only with a call`() {
        val asking = CallRecordingRules.ask(idle, "c1", CallRecordingKind.VIDEO)!!
        assertThat(asking.phase).isEqualTo(CallRecordingPhase.Asking("c1"))
        assertThat(asking.kind).isEqualTo(CallRecordingKind.VIDEO)
        assertThat(CallRecordingRules.ask(asking, "c1", CallRecordingKind.AUDIO)).isNull()
        assertThat(CallRecordingRules.ask(idle, null, CallRecordingKind.AUDIO)).isNull()
    }

    @Test
    fun `an accepted request moves to waiting for everyone`() {
        val asking = CallRecordingRules.ask(idle, "c1", CallRecordingKind.AUDIO)!!
        val waiting = CallRecordingRules.askAccepted(asking, "c1", asking.askTicket, "r1", "me").state
        assertThat(waiting.phase).isEqualTo(CallRecordingPhase.Pending("c1", "r1", "me", mine = true, mustAnswer = false))
    }

    @Test
    fun `an accepted request whose ask was cancelled meanwhile changes nothing`() {
        assertThat(CallRecordingRules.askAccepted(idle, "c1", 1, "r1", "me").state).isEqualTo(idle)
    }

    @Test
    fun `a refused request returns to idle with the refusal code`() {
        val asking = CallRecordingRules.ask(idle, "c1", CallRecordingKind.AUDIO)!!
        val refused = CallRecordingRules.askRefused(asking, "c1", asking.askTicket, "NO_PEER_TO_CONSENT", nowMillis = 0L)
        assertThat(refused.phase).isEqualTo(CallRecordingPhase.Idle)
        assertThat(refused.notice).isEqualTo(CallRecordingNotice.Unavailable("NO_PEER_TO_CONSENT"))
    }

    @Test
    fun `answering clears the obligation to answer`() {
        val pending = receive(idle, requested()).state
        val answered = CallRecordingRules.answered(pending)
        assertThat((answered.phase as CallRecordingPhase.Pending).mustAnswer).isFalse()
        assertThat(CallRecordingRules.mayAnswer(pending)).isTrue()
        assertThat(CallRecordingRules.mayAnswer(answered)).isFalse()
    }

    @Test
    fun `stopping a recording ends capture and names the target to tell the gateway`() {
        val recording = receive(idle, started()).state
        val stop = CallRecordingRules.stop(recording)
        assertThat(stop.state.phase).isEqualTo(CallRecordingPhase.Idle)
        assertThat(stop.state.notice).isEqualTo(CallRecordingNotice.Stopped("stopped", true))
        assertThat(stop.capture).isEqualTo(CallRecordingCapture.Finish)
        assertThat(stop.emitStopFor).isEqualTo("c1" to "r1")
    }

    @Test
    fun `cancelling while asking tells nobody`() {
        val asking = CallRecordingRules.ask(idle, "c1", CallRecordingKind.AUDIO)!!
        val stop = CallRecordingRules.stop(asking)
        assertThat(stop.state.phase).isEqualTo(CallRecordingPhase.Idle)
        assertThat(stop.emitStopFor).isNull()
    }

    @Test
    fun `stopping when idle does nothing`() {
        assertThat(CallRecordingRules.stop(idle).emitStopFor).isNull()
    }

    @Test
    fun `the end of the call switches everything off silently`() {
        val recording = receive(idle, started()).state
        val ended = CallRecordingRules.callEnded(recording)
        assertThat(ended.state.phase).isEqualTo(CallRecordingPhase.Idle)
        assertThat(ended.capture).isEqualTo(CallRecordingCapture.Finish)
        assertThat(CallRecordingRules.callEnded(idle).capture).isEqualTo(CallRecordingCapture.None)
    }

    @Test
    fun `a capture that cannot start gives up and tells the gateway`() {
        val recording = receive(idle, started()).state
        val failed = CallRecordingRules.captureFailed(recording)
        assertThat(failed.state.phase).isEqualTo(CallRecordingPhase.Idle)
        assertThat(failed.state.notice).isEqualTo(CallRecordingNotice.SaveFailed)
        assertThat(failed.emitStopFor).isEqualTo("c1" to "r1")
    }

    @Test
    fun `a capture refused for end to end gives up, tells the gateway and says why`() {
        val recording = receive(idle, started()).state
        val refused = CallRecordingRules.captureRefusedEndToEnd(recording)
        assertThat(refused.state.phase).isEqualTo(CallRecordingPhase.Idle)
        assertThat(refused.state.capturingRecordingId).isNull()
        assertThat(refused.state.notice).isEqualTo(CallRecordingNotice.EndToEndRefused)
        assertThat(refused.emitStopFor).isEqualTo("c1" to "r1")
    }

    @Test
    fun `an end to end refusal with no recording left changes nothing`() {
        val refused = CallRecordingRules.captureRefusedEndToEnd(idle)
        assertThat(refused.state).isEqualTo(idle)
        assertThat(refused.emitStopFor).isNull()
    }

    private fun cancelledAsk(): CallRecordingState =
        CallRecordingRules.stop(CallRecordingRules.ask(idle, "c1", CallRecordingKind.AUDIO)!!).state

    private fun accepted(state: CallRecordingState, ticket: Int = state.askTicket) =
        CallRecordingRules.askAccepted(state, "c1", ticket, "r1", "me")

    @Test
    fun `an ack arriving after the cancellation withdraws the request once`() {
        val withdrawn = accepted(cancelledAsk())
        assertThat(withdrawn.emitStopFor).isEqualTo("c1" to "r1")
        assertThat(withdrawn.state.phase).isEqualTo(CallRecordingPhase.Idle)

        val replayed = receive(withdrawn.state, requested(requester = "me", required = listOf("peer")))
        assertThat(replayed.emitStopFor).isNull()
        assertThat(replayed.state.phase).isEqualTo(CallRecordingPhase.Idle)
    }

    @Test
    fun `the broadcast of a cancelled request withdraws it and does not light it again`() {
        val ticket = cancelledAsk()
        val heard = receive(ticket, requested(requester = "me", required = listOf("peer")))
        assertThat(heard.state.phase).isEqualTo(CallRecordingPhase.Idle)
        assertThat(heard.emitStopFor).isEqualTo("c1" to "r1")
        assertThat(accepted(heard.state).emitStopFor).isNull()
    }

    @Test
    fun `a started for a cancelled request captures nothing and sends the stop`() {
        val heard = receive(cancelledAsk(), started(recorder = "me"))
        assertThat(heard.capture).isEqualTo(CallRecordingCapture.None)
        assertThat(heard.state.phase).isEqualTo(CallRecordingPhase.Idle)
        assertThat(heard.emitStopFor).isEqualTo("c1" to "r1")
    }

    @Test
    fun `a started for a withdrawn request sends the stop again since the first may be lost`() {
        val withdrawn = accepted(cancelledAsk()).state
        val heard = receive(withdrawn, started(recorder = "me"))
        assertThat(heard.capture).isEqualTo(CallRecordingCapture.None)
        assertThat(heard.state.phase).isEqualTo(CallRecordingPhase.Idle)
        assertThat(heard.emitStopFor).isEqualTo("c1" to "r1")
    }

    @Test
    fun `cancelling my pending request also keeps a late started from capturing`() {
        val pending = receive(idle, requested(requester = "me", required = listOf("peer"))).state
        val heard = receive(CallRecordingRules.stop(pending).state, started(recorder = "me"))
        assertThat(heard.capture).isEqualTo(CallRecordingCapture.None)
        assertThat(heard.emitStopFor).isEqualTo("c1" to "r1")
    }

    @Test
    fun `stopping the request of someone else never hides that they are recording`() {
        val pending = receive(idle, requested(requester = "peer")).state
        val heard = receive(CallRecordingRules.stop(pending).state, started(recorder = "peer"))
        assertThat(heard.state.phase.isRecording).isTrue()
        assertThat(heard.emitStopFor).isNull()
    }

    @Test
    fun `a negative ack after the cancellation sends nothing`() {
        val cancelled = cancelledAsk()
        val refused = CallRecordingRules.askRefused(cancelled, "c1", cancelled.askTicket, "NO_PEER_TO_CONSENT", nowMillis = 0L)
        assertThat(refused.phase).isEqualTo(CallRecordingPhase.Idle)
        assertThat(refused.notice).isNull()
        assertThat(refused.cancelledAsks).isEmpty()
    }

    @Test
    fun `a lost ack leaves the broadcast able to withdraw the cancelled request`() {
        val cancelled = cancelledAsk()
        val lost = CallRecordingRules.askRefused(cancelled, "c1", cancelled.askTicket, "TIMEOUT", nowMillis = 0L)
        assertThat(receive(lost, requested(requester = "me", required = listOf("peer"))).emitStopFor).isEqualTo("c1" to "r1")
    }

    @Test
    fun `a late ack of a cancelled request is never adopted by the next one`() {
        val cancelled = cancelledAsk()
        val again = CallRecordingRules.ask(cancelled, "c1", CallRecordingKind.AUDIO)!!
        val late = accepted(again, ticket = cancelled.askTicket)
        assertThat(late.state.phase).isEqualTo(CallRecordingPhase.Asking("c1"))
        assertThat(late.emitStopFor).isEqualTo("c1" to "r1")
    }

    @Test
    fun `the end of the call forgets what it withdrew but never reuses an ask number`() {
        val cancelled = cancelledAsk()
        val lost = CallRecordingRules.askRefused(cancelled, "c1", cancelled.askTicket, "TIMEOUT", nowMillis = 0L)
        val withdrawn = receive(lost, requested(requester = "me", required = listOf("peer"))).state

        val ended = CallRecordingRules.callEnded(withdrawn).state

        assertThat(ended.withdrawnRecordingIds).isEmpty()
        assertThat(ended.cancelledAsks).isEmpty()
        val next = CallRecordingRules.ask(ended, "c2", CallRecordingKind.AUDIO)!!
        val late = CallRecordingRules.askAccepted(next, "c1", cancelled.askTicket, "r1", "me")
        assertThat(late.state.phase).isEqualTo(CallRecordingPhase.Asking("c2"))
        assertThat(late.emitStopFor).isNull()
    }

    private fun cancelledThenAskedAgain(): CallRecordingState {
        val cancelled = cancelledAsk()
        val lost = CallRecordingRules.askRefused(cancelled, "c1", cancelled.askTicket, "TIMEOUT", nowMillis = 0L)
        return CallRecordingRules.ask(lost, "c1", CallRecordingKind.VIDEO)!!
    }

    private fun mineRequested(id: String) =
        CallRecordingSocketEvent.Requested(CallRecordingRequested("c1", id, "me", listOf("peer"), CallRecordingKind.AUDIO, null))

    private fun mineStarted(id: String) =
        CallRecordingSocketEvent.Started(CallRecordingStarted("c1", id, "me", CallRecordingKind.AUDIO))

    @Test
    fun `a cancelled request whose ack was lost never starts a capture once a new one is asked`() {
        val heard = receive(cancelledThenAskedAgain(), mineStarted("r1"))
        assertThat(heard.capture).isEqualTo(CallRecordingCapture.None)
        assertThat(heard.emitStopFor).isEqualTo("c1" to "r1")
    }

    @Test
    fun `a cancelled request whose ack was lost is not adopted by the new ask`() {
        val heard = receive(cancelledThenAskedAgain(), mineRequested("r1"))
        assertThat(heard.emitStopFor).isEqualTo("c1" to "r1")
        assertThat(receive(heard.state, mineStarted("r1")).capture).isEqualTo(CallRecordingCapture.None)
    }

    @Test
    fun `the new ask accepted by its own ack still records`() {
        val again = cancelledThenAskedAgain()
        val pending = CallRecordingRules.askAccepted(again, "c1", again.askTicket, "r2", "me").state
        val heard = receive(pending, mineStarted("r2"))
        assertThat(heard.capture).isEqualTo(CallRecordingCapture.Begin("c1", "r2", CallRecordingKind.AUDIO))
        assertThat(heard.emitStopFor).isNull()
    }

    @Test
    fun `a cancelled request is withdrawn once and never blocks the asks that follow`() {
        val withdrawn = receive(cancelledThenAskedAgain(), mineRequested("r1")).state
        val refused = CallRecordingRules.askRefused(withdrawn, "c1", withdrawn.askTicket, "RECORDING_ALREADY_PENDING", nowMillis = 0L)
        val third = CallRecordingRules.ask(refused, "c1", CallRecordingKind.AUDIO)!!
        val heard = receive(third, mineRequested("r3"))
        assertThat(heard.emitStopFor).isNull()
        assertThat((heard.state.phase as CallRecordingPhase.Pending).recordingId).isEqualTo("r3")
    }

    @Test
    fun `an ack naming a request withdrawn by precaution never waits on it and says it stopped`() {
        val again = cancelledThenAskedAgain()
        val withdrawn = receive(again, mineRequested("r2")).state
        val late = CallRecordingRules.askAccepted(withdrawn, "c1", withdrawn.askTicket, "r2", "me")
        assertThat(late.state.phase).isEqualTo(CallRecordingPhase.Idle)
        assertThat(late.state.notice).isEqualTo(CallRecordingNotice.Stopped("stopped", false))
        assertThat(late.emitStopFor).isNull()
    }

    private val graceMillis = 5_000L

    private fun lifetime() = sharedConsentWindowMillis() + graceMillis

    @Test
    fun `a request asked after a lost one can no longer be alive shows and records`() {
        val again = cancelledThenAskedAgain()
        val heard = receive(again, mineRequested("r2"), now = lifetime())
        assertThat(heard.emitStopFor).isNull()
        assertThat((heard.state.phase as CallRecordingPhase.Pending).recordingId).isEqualTo("r2")

        val acked = CallRecordingRules.askAccepted(heard.state, "c1", again.askTicket, "r2", "me").state
        val recording = receive(acked, mineStarted("r2"), now = lifetime())
        assertThat(recording.capture).isEqualTo(CallRecordingCapture.Begin("c1", "r2", CallRecordingKind.AUDIO))
        assertThat(recording.emitStopFor).isNull()
        assertThat(recording.state.cancelledAsks).isEmpty()
    }

    @Test
    fun `a lost cancelled request is still withdrawn while the gateway may hold it`() {
        val heard = receive(cancelledThenAskedAgain(), mineStarted("r1"), now = lifetime() - 1)
        assertThat(heard.capture).isEqualTo(CallRecordingCapture.None)
        assertThat(heard.emitStopFor).isEqualTo("c1" to "r1")
    }

    @Test
    fun `the window of a lost ask opens when its ack is given up, not before`() {
        val cancelled = cancelledAsk()
        val heard = receive(cancelled, mineRequested("r1"), now = 10 * lifetime())
        assertThat(heard.emitStopFor).isEqualTo("c1" to "r1")

        val lost = CallRecordingRules.askRefused(cancelled, "c1", cancelled.askTicket, "TIMEOUT", nowMillis = 10_000L)
        assertThat(receive(lost, mineStarted("r1"), now = 10_000L + lifetime() - 1).emitStopFor).isEqualTo("c1" to "r1")
    }

    @Test
    fun `android keeps no consent window of its own`() {
        assertThat(CallRecordingRules::class.java.declaredFields.map { it.name })
            .doesNotContain("CONSENT_TIMEOUT_MILLIS")
    }

    @Test
    fun `the consent window is the one the shared kit declares`() {
        assertThat(sharedConsentWindowMillis()).isEqualTo(30_000L)
    }

    private fun sharedConsentWindowMillis(): Long {
        val source = generateSequence(File("").absoluteFile) { it.parentFile }
            .map { File(it, SHARED_RECORDING_TYPES) }
            .first { it.isFile }
        val declared = Regex("""CALL_RECORDING_CONSENT_TIMEOUT_MS = ([\d_]+);""").find(source.readText())
        return checkNotNull(declared).groupValues[1].replace("_", "").toLong()
    }

    @Test
    fun `admission needs an established call and refuses end to end conversations`() {
        assertThat(CallRecordingRules.admission(connected = true, callId = "c1", endToEnd = false))
            .isEqualTo(CallRecordingAdmission.Allowed)
        assertThat(CallRecordingRules.admission(connected = false, callId = "c1", endToEnd = false))
            .isEqualTo(CallRecordingAdmission.NotEstablished)
        assertThat(CallRecordingRules.admission(connected = true, callId = null, endToEnd = false))
            .isEqualTo(CallRecordingAdmission.NotEstablished)
        assertThat(CallRecordingRules.admission(connected = true, callId = "c1", endToEnd = true))
            .isEqualTo(CallRecordingAdmission.EndToEnd)
    }
}
