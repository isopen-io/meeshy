package me.meeshy.app.calls

import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.take
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.call.CallCaptureKind
import me.meeshy.sdk.model.call.CallDuration
import me.meeshy.sdk.model.call.CallMediaChannel
import me.meeshy.sdk.model.call.CallMediaJournalLedger
import me.meeshy.sdk.model.call.CallMediaTogglePayload
import me.meeshy.sdk.model.call.CallParticipantArrival
import me.meeshy.sdk.model.call.CallParticipantLeftPayload
import me.meeshy.sdk.model.call.CallPeerReconnectedPayload
import me.meeshy.sdk.model.call.CallPeerReconnectingPayload
import me.meeshy.sdk.model.call.CallPeerReconnectionLedger
import me.meeshy.sdk.model.call.CallQualityAlertPayload
import me.meeshy.sdk.model.call.CallRecordingSocketEvent
import me.meeshy.sdk.model.call.CallScreenCaptureAlertPayload
import me.meeshy.sdk.model.call.CallScreenCaptureLedger
import me.meeshy.sdk.model.call.CallState
import me.meeshy.sdk.socket.CallSignalManager
import javax.inject.Inject

/**
 * What the REMOTE peer is doing to the call, as the gateway reports it. All
 * five default to the quiet state — the peer is assumed to have a good network,
 * no capture, no caption, and an open mic and camera until told otherwise.
 */
data class PeerIndicators(
    /** The peer's sustained bad network (`call:quality-alert`). */
    val qualityDegraded: Boolean = false,
    /**
     * R1.4 — who captures the call's screen, PER PERSON (`call:screen-capture-alert`): each live RECORDING, and the short window of a
     * SCREENSHOT (no end on the wire). The capsule shows while it holds anyone, and names [CallScreenCaptureLedger.capturerId].
     */
    val screenCapture: CallScreenCaptureLedger = CallScreenCaptureLedger(),
    /** #16665 — the captures of the call in progress, dated, for the live journal and the captions band (mine included, R1.8). */
    val liveCaptures: List<CallLiveCapture> = emptyList(),
    /**
     * Retired by #13333: the peer's words are the captions band's (CallCaptionsController), read
     * only while the reader opened them, merged per utterance and resolved through the Prisme.
     */
    val caption: String? = null,
    /** The peer's mic state (`call:media-toggled` audio). */
    val audioEnabled: Boolean = true,
    /** The peer's camera state (`call:media-toggled` video). */
    val videoEnabled: Boolean = true,
    /** The peer shares their screen (`call:media-toggled` screen) — iOS `isRemoteSharing`, #13332. */
    val screenSharing: Boolean = false,
    /** #25359 — who lost their network and comes back (`call:peer-reconnecting`), by user id; empty on an older gateway. */
    val peerReconnection: CallPeerReconnectionLedger = CallPeerReconnectionLedger(),
) {
    /** At least one participant is reconnecting — the duo's peer, or someone in the group. */
    val isPeerReconnecting: Boolean get() = peerReconnection.isAnyReconnecting
}

/**
 * Owns the peer-facing slice of a call: the [PeerIndicators] the screen shows
 * about the other side, and the one outbound counterpart — relaying the local
 * « this screen is being recorded » edge so the PEER gets the same privacy
 * alert (iOS parity: `UIScreen.capturedDidChangeNotification` →
 * `emitCallScreenCaptureDetected`).
 *
 * Extracted from the [CallViewModel] with no change of behaviour: every inbound
 * alert is gated on the active call's id (a fan-out for another call is inert),
 * each fresh quality alert restarts the 15 s silence window, and every indicator
 * dies with the call so a banner from one call can never leak onto the ended
 * screen or a subsequent call.
 */
class CallPeerIndicatorsController @Inject constructor(
    private val signals: CallSignalManager,
    private val qualityResetTimer: CallQualityResetTimer,
    private val screenRecordingDetector: ScreenRecordingDetector,
    private val screenshotResetTimer: CallScreenshotResetTimer = CallScreenshotResetTimer.Default,
    private val screenshotSignals: CallScreenshotSignals = CallScreenshotSignals.None,
    private val recordingMoments: CallRecordingMoments = CallRecordingMoments.None,
    private val myScreenShare: CallMyScreenShareSignals = CallMyScreenShareSignals.None,
    private val peerReconnection: CallPeerReconnectionSignals = CallPeerReconnectionSignals.None,
    private val reconnectionGrace: CallPeerReconnectionGrace = CallPeerReconnectionGrace.Default,
) {
    /** The latest snapshot — republished by the host after every change. */
    var indicators: PeerIndicators = PeerIndicators()
        private set

    private var host: CallSessionHost? = null

    /** The 15 s silence window that auto-clears the quality flag; restarted per alert. */
    private var qualityResetJob: Job? = null

    /** The short window that clears a peer screenshot's capsule; restarted per screenshot. */
    private var screenshotResetJob: Job? = null

    /** #25359 — per reconnecting peer, the server's grace past which their mark lifts by itself; re-armed per attempt. */
    private var reconnectionGraceJobs: Map<String, Job> = emptyMap()

    /** Relays local screen-recording edges to the gateway; alive only while media is flowing. */
    private var screenCaptureReportJob: Job? = null

    /** Relays local screenshots to the gateway; alive only while media is flowing. */
    private var screenshotReportJob: Job? = null

    private var captureSequence = 0L

    /**
     * #24130 — the last state of each person's screen recording, share, mic and camera: a gesture enters the live journal
     * only on a real transition (gateway `mediaChanged`), never on a re-announce.
     */
    private var mediaLedger = CallMediaJournalLedger()

    /**
     * The last capture state actually SENT this call, or `null` when none was.
     * Dedupes the detector's re-emissions AND keeps the initial "not capturing"
     * silent — the peer assumes no capture by default, only edges are news.
     */
    private var lastReportedCapture: Boolean? = null

    /** Start listening to the gateway's peer alerts in the host's scope. */
    fun attach(host: CallSessionHost) {
        this.host = host
        host.scope.launch { signals.qualityAlerts.collect(::onQualityAlert) }
        host.scope.launch { signals.screenCaptureAlerts.collect(::onScreenCaptureAlert) }
        host.scope.launch { signals.participantLeft.collect(::onParticipantLeft) }
        host.scope.launch { peerReconnection.reconnecting.collect(::onPeerReconnecting) }
        host.scope.launch { peerReconnection.reconnected.collect(::onPeerReconnected) }
        host.scope.launch { peerReconnection.returned.collect(::onPeerReturned) }
        host.scope.launch { signals.mediaToggles.collect(::onMediaToggle) }
        host.scope.launch { recordingMoments.events.collect(::onRecordingMoment) }
        host.scope.launch { myScreenShare.sharing.collect { noteMyMedia(CallMediaChannel.SCREEN, it) } }
    }

    /** The FSM moved: run the capture relay while media flows, drop everything once the call is over. */
    fun onTransition(next: CallState) {
        if (next.carriesMedia) startScreenCaptureReportIfNeeded() else stopScreenCaptureReport()
        if (next is CallState.Ended || next is CallState.Idle) clear()
    }

    /** Peer indicators die with the call (and with the pending reset window). */
    fun clear() {
        qualityResetJob?.cancel()
        qualityResetJob = null
        screenshotResetJob?.cancel()
        screenshotResetJob = null
        reconnectionGraceJobs.values.forEach { it.cancel() }
        reconnectionGraceJobs = emptyMap()
        mediaLedger = CallMediaJournalLedger()
        indicators = PeerIndicators()
    }

    /**
     * The gateway flags the REMOTE peer's sustained bad network. Gated on the
     * active call's id; each fresh alert restarts the 15 s silence window, so the
     * indicator stays up exactly as long as alerts keep arriving — iOS
     * `isRemoteQualityDegraded` parity.
     */
    private fun onQualityAlert(alert: CallQualityAlertPayload) {
        val host = host ?: return
        if (host.callId.isBlank() || alert.callId != host.callId) return
        indicators = indicators.copy(qualityDegraded = true)
        host.publish()
        restartQualityResetWindow(host)
    }

    /**
     * The remote peer captured the call. A screen RECORDING flips the capsule on and off with its
     * edges; a SCREENSHOT has no end on the wire, so its capsule clears itself after a short window
     * (the `false` the gateway relays for older clients is ignored: it would end a recording). Each
     * START enters the live journal (#16665, loi 13), and the END of a recording too (#24130) — each only on a real
     * transition: a running recording is not said twice, an end without a start says nothing. The chip reacts only to
     * the screenshot and the screen recording ([CallScreenCaptureLedger.applying]).
     */
    private fun onScreenCaptureAlert(alert: CallScreenCaptureAlertPayload) {
        val host = host ?: return
        if (host.callId.isBlank() || alert.callId != host.callId) return
        val kind = alert.captureKind
        val capturer = alert.userId?.takeIf { it.isNotBlank() } ?: alert.participantId.orEmpty()
        val before = indicators.screenCapture
        indicators = indicators.copy(screenCapture = before.applying(kind, alert.isCapturing, capturer))
        if (kind == CallCaptureKind.SCREENSHOT && alert.isCapturing) restartScreenshotResetWindow(host)
        val line = journalKindOf(kind, alert.isCapturing)?.let { noted(capturer, it) }
        line?.let { journal(host, "capture:$capturer:${it.wire}:${captureSequence++}", it, capturer) }
        if (indicators.screenCapture != before || line != null) host.publish()
    }

    /**
     * R1.4 — a participant left: they will never send the end of their screen recording, so their departure puts it out
     * (iOS `CallCaptureSignal.participantLeft`), with no line in the journal. Gated on the active call's id.
     */
    private fun onParticipantLeft(left: CallParticipantLeftPayload) {
        val host = host ?: return
        if (host.callId.isBlank() || left.callId != host.callId) return
        val leaver = left.userId?.takeIf { it.isNotBlank() } ?: left.participantId?.takeIf { it.isNotBlank() } ?: return
        val before = indicators.screenCapture
        indicators = indicators.copy(screenCapture = before.participantLeft(leaver))
        val reconnection = indicators.peerReconnection
        left.userId?.let(::disarmReconnectionGrace)
        indicators = indicators.copy(peerReconnection = reconnection.participantLeft(left.userId))
        if (indicators.screenCapture != before || indicators.peerReconnection != reconnection) host.publish()
    }

    /**
     * #25359 — a participant lost their network and comes back: marked by USER id (the relayed `participantId` is
     * `CallParticipant.participantId`, not the row id of `call:participant-left`). Gated on the active call's id; a frame
     * naming me marks nobody. The mark lifts at `call:peer-reconnected`, at their return through a fresh join
     * (`call:participant-joined`), at their departure, when the call ends, or by itself at the end of the server's grace
     * if nothing comes ([CallPeerReconnectionGrace]) — each attempt re-arms it.
     */
    private fun onPeerReconnecting(peer: CallPeerReconnectingPayload) {
        val host = host ?: return
        if (host.callId.isBlank() || peer.callId != host.callId) return
        val who = peer.userId?.takeIf { it.isNotBlank() && it != host.selfId } ?: return
        updateReconnection(host) { it.reconnecting(who) }
        armReconnectionGrace(host, who)
    }

    private fun onPeerReconnected(peer: CallPeerReconnectedPayload) = liftReconnection(peer.callId, peer.userId)

    /** #25359 — a peer whose socket died comes back by a fresh `call:join`: the gateway never says `peer-reconnected` then. */
    private fun onPeerReturned(arrival: CallParticipantArrival) = liftReconnection(arrival.callId, arrival.arrival.userId)

    private fun liftReconnection(callId: String, userId: String?) {
        val host = host ?: return
        if (host.callId.isBlank() || callId != host.callId) return
        userId?.let(::disarmReconnectionGrace)
        updateReconnection(host) { it.reconnected(userId) }
    }

    private fun updateReconnection(host: CallSessionHost, step: (CallPeerReconnectionLedger) -> CallPeerReconnectionLedger) {
        val before = indicators.peerReconnection
        val after = step(before)
        if (after == before) return
        indicators = indicators.copy(peerReconnection = after)
        host.publish()
    }

    private fun armReconnectionGrace(host: CallSessionHost, who: String) {
        disarmReconnectionGrace(who)
        val job = host.scope.launch {
            reconnectionGrace.countdown().take(1).collect {
                reconnectionGraceJobs = reconnectionGraceJobs - who
                updateReconnection(host) { it.reconnected(who) }
            }
        }
        if (job.isActive) reconnectionGraceJobs = reconnectionGraceJobs + (who to job)
    }

    private fun disarmReconnectionGrace(who: String) {
        reconnectionGraceJobs[who]?.cancel()
        reconnectionGraceJobs = reconnectionGraceJobs - who
    }

    /** #16665 — the bounds of the consented call recording enter the live journal. */
    private fun onRecordingMoment(event: CallRecordingSocketEvent) {
        val host = host ?: return
        if (host.callId.isBlank() || event.callId != host.callId) return
        val (id, kind) = CallLiveCaptureJournal.recordingMoment(event) ?: return
        journal(host, id, kind, CallLiveCaptureJournal.recordingAuthor(event))
        host.publish()
    }

    /** What a capture edge says in the journal: its start, the end of a RECORDING, nothing for the end of a screenshot. */
    private fun journalKindOf(kind: CallCaptureKind, isCapturing: Boolean): CallCaptureKind? = when {
        isCapturing -> kind
        kind == CallCaptureKind.RECORDING -> CallCaptureKind.RECORDING_STOPPED
        else -> null
    }

    /** The line [kind] writes for [who] — `null` when it repeats the state already known ([CallMediaJournalLedger]). */
    private fun noted(who: String, kind: CallCaptureKind): CallCaptureKind? {
        val step = mediaLedger.noting(who, kind)
        mediaLedger = step.ledger
        return step.line
    }

    private fun journal(host: CallSessionHost, id: String, kind: CallCaptureKind, userId: String, isLocal: Boolean = false) {
        val capture = CallLiveCapture(
            id = id,
            kind = kind,
            userId = userId,
            atMs = System.currentTimeMillis(),
            elapsedLabel = CallDuration.clock(host.elapsedSeconds),
            isLocal = isLocal,
        )
        indicators = indicators.copy(liveCaptures = CallLiveCaptureJournal.adding(indicators.liveCaptures, capture))
    }

    /**
     * R1.8 (#17963, loi 13) — MY capture enters MY live journal at once, as iOS `CallAppStateObserver.report` writes it:
     * the gateway relays the alert to the others only (`socket.to`), never back to me. It never touches the chip
     * ([PeerIndicators.screenCapture]): who captures does not see their own chip.
     */
    private fun journalMine(host: CallSessionHost, self: String, kind: CallCaptureKind) {
        val line = noted(self, kind) ?: return
        journal(host, "capture:$self:${line.wire}:${captureSequence++}", line, self, isLocal = true)
        host.publish()
    }

    /**
     * #24130 — MY mic, camera or screen share went on the wire: the line enters MY live journal on a real transition only
     * (the gateway never echoes my toggle back), and only once the call carries media — setting one's mic while it rings
     * is not an event of the call (iOS `CallMediaJournalRules.journalsLocalToggles`), though the state is still kept.
     * Inert before the call is identified or without a session, like the emit.
     */
    fun noteMyMedia(channel: CallMediaChannel, enabled: Boolean) {
        val host = host ?: return
        val self = host.selfId
        if (host.callId.isBlank() || self.isBlank()) return
        val line = noted(self, channel.journalKind(enabled)) ?: return
        if (!host.callState.carriesMedia) return
        journal(host, "capture:$self:${line.wire}:${captureSequence++}", line, self, isLocal = true)
        host.publish()
    }

    private fun restartScreenshotResetWindow(host: CallSessionHost) {
        screenshotResetJob?.cancel()
        screenshotResetJob = host.scope.launch {
            screenshotResetTimer.countdown().collect {
                screenshotResetJob = null
                indicators = indicators.copy(screenCapture = indicators.screenCapture.screenshotCleared())
                host.publish()
            }
        }
    }

    /**
     * The remote peer muted/unmuted the mic or toggled the camera — flip the
     * matching indicator (iOS `isRemoteAudioEnabled`/`isRemoteVideoEnabled`
     * parity). Gated on the active call's id; an unknown `mediaType` is inert
     * (never a blind flip). #24130 — a real transition, in a duo as in a group,
     * enters the live journal; a re-announce writes nothing.
     */
    private fun onMediaToggle(toggle: CallMediaTogglePayload) {
        val host = host ?: return
        if (host.callId.isBlank() || toggle.callId != host.callId) return
        val journaled = journalPeerMedia(host, toggle)
        if (host.routesGroupMediaToggle(toggle)) {
            if (journaled) host.publish()
            return
        }
        indicators = when (toggle.mediaType) {
            "audio" -> indicators.copy(audioEnabled = toggle.enabled)
            "video" -> indicators.copy(videoEnabled = toggle.enabled)
            "screen" -> indicators.copy(screenSharing = toggle.enabled)
            else -> return
        }
        host.publish()
    }

    private fun journalPeerMedia(host: CallSessionHost, toggle: CallMediaTogglePayload): Boolean {
        val who = toggle.userId?.takeIf { it.isNotBlank() } ?: toggle.participantId?.takeIf { it.isNotBlank() } ?: return false
        val channel = CallMediaChannel.fromWire(toggle.mediaType) ?: return false
        val line = noted(who, channel.journalKind(toggle.enabled)) ?: return false
        journal(host, "media:$who:${line.wire}:${captureSequence++}", line, who)
        return true
    }

    private fun restartQualityResetWindow(host: CallSessionHost) {
        qualityResetJob?.cancel()
        qualityResetJob = host.scope.launch {
            qualityResetTimer.countdown().collect {
                qualityResetJob = null
                indicators = indicators.copy(qualityDegraded = false)
                host.publish()
            }
        }
    }

    private fun startScreenCaptureReportIfNeeded() {
        val host = host ?: return
        if (screenCaptureReportJob == null) {
            screenCaptureReportJob = host.scope.launch {
                screenRecordingDetector.states.collect(::reportScreenCapture)
            }
        }
        if (screenshotReportJob == null) {
            screenshotReportJob = host.scope.launch {
                screenshotSignals.captures.collect { reportScreenshot() }
            }
        }
    }

    /** #16665 — a screenshot on THIS device during the call: a start, never an end (iOS parity). */
    private fun reportScreenshot() {
        val host = host ?: return
        if (host.callId.isBlank()) return
        val self = host.selfId
        if (self.isBlank()) return
        signals.emitScreenCaptureDetected(host.callId, self, isCapturing = true, kind = CallCaptureKind.SCREENSHOT)
        journalMine(host, self, CallCaptureKind.SCREENSHOT)
    }

    /**
     * Edge-only relay: the initial "not capturing" is the peer's default
     * assumption (nothing to say), a repeat changes nothing, and a stop is only
     * news after a reported start. Inert before identification or without a
     * session — the gateway schema requires a non-empty participantId (it
     * resolves the real one server-side, anti-spoofing).
     */
    private fun reportScreenCapture(isCapturing: Boolean) {
        val host = host ?: return
        if (isCapturing == lastReportedCapture) return
        if (!isCapturing && lastReportedCapture == null) return
        if (host.callId.isBlank()) return
        val self = host.selfId
        if (self.isBlank()) return
        lastReportedCapture = isCapturing
        signals.emitScreenCaptureDetected(host.callId, self, isCapturing)
        journalMine(host, self, if (isCapturing) CallCaptureKind.RECORDING else CallCaptureKind.RECORDING_STOPPED)
    }

    private fun stopScreenCaptureReport() {
        screenCaptureReportJob?.cancel()
        screenCaptureReportJob = null
        screenshotReportJob?.cancel()
        screenshotReportJob = null
        lastReportedCapture = null
    }
}
