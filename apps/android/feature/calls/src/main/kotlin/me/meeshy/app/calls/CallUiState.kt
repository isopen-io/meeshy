package me.meeshy.app.calls

import me.meeshy.sdk.model.call.CallVideoNotice
import me.meeshy.sdk.model.call.CallCaptureKind
import me.meeshy.sdk.model.call.CallConnectedLayoutLaw
import me.meeshy.sdk.model.call.CallDuration
import me.meeshy.sdk.model.call.CallEndReason
import me.meeshy.sdk.model.call.CallRetryPolicy
import me.meeshy.sdk.model.call.CallState
import me.meeshy.sdk.model.call.CallWaitingState
import me.meeshy.sdk.model.call.ConnectionQuality
import me.meeshy.sdk.model.call.group.GroupCallEvidence

/**
 * The coarse phase the call screen renders, derived from the pure
 * [CallState] FSM. Where the FSM distinguishes SDP/ICE substates
 * ([CallState.Offering] vs [CallState.Connecting]) the UI collapses them to a
 * single "connecting" affordance — the caller only cares that media is not yet
 * flowing.
 */
enum class CallStatus {
    /** No call in progress. */
    IDLE,

    /** An incoming call is alerting; the local user may accept or decline. */
    INCOMING,

    /** An outgoing call is placed and waiting for the peer to answer. */
    OUTGOING_RINGING,

    /** Negotiating (offer sent / ICE handshaking); media not yet flowing. */
    CONNECTING,

    /** Connected — media is flowing. */
    CONNECTED,

    /** The media path dropped and an ICE restart is under way. */
    RECONNECTING,

    /** The call has terminated. */
    ENDED,
}

/**
 * Local media intent that rides *alongside* the call phase, never inside the
 * FSM (parity with iOS `CallManager`, where mute/camera/speaker are independent
 * of `CallState`). [isCameraOn] is only meaningful for a video call. [isSpeakerOn]
 * is local audio routing only — it is never signalled to the peer (parity iOS
 * `CallManager.isSpeaker`, no `call:media-toggled` counterpart).
 */
data class CallMedia(
    val isMuted: Boolean = false,
    val isCameraOn: Boolean = true,
    val isSpeakerOn: Boolean = false,
    /** La caméra avant capte : seul son aperçu local se rend en miroir. */
    val isFrontCamera: Boolean = true,
)

/**
 * The immutable inputs describing *who* and *what kind* of call this is. Fed in
 * from navigation (an outgoing call from chat) or an incoming-call signal.
 *
 * [conversationId] is the room an **outgoing** call is placed into — the payload
 * of the ACK-based `call:initiate` that mints the real server id. [callId] is the
 * id an **incoming** call already carries (from the offer/push that triggered
 * navigation); an outgoing call leaves it blank and receives the minted id from
 * the initiate ACK. Every outbound emit is keyed by whichever id is known.
 */
data class CallConfig(
    val peerId: String,
    val peerName: String,
    val isVideo: Boolean,
    val isOutgoing: Boolean,
    val conversationId: String = "",
    val callId: String = "",
    /** Photo du contact, quand l'appelant la connaît : l'écran d'appel la pose en disque et, floutée, en fond. */
    val peerAvatarUrl: String? = null,
    /** Bannière du contact : elle passe avant l'avatar pour le fond flouté. */
    val peerBannerUrl: String? = null,
    /**
     * Celui qui ouvre l'écran sait que la conversation est de groupe (la sonnerie qui le dit, ou le fil d'où l'on
     * appelle) : l'appel le sait dès la sonnerie, sans attendre la sonde du maillage (#23632). `false` ne dit rien.
     */
    val isGroupConversation: Boolean = false,
    /** Le nom du groupe que la sonnerie a servi (#23709) : `null` le plus souvent, et toujours pour un tête-à-tête. */
    val groupTitle: String? = null,
) {
    companion object {
        val EMPTY: CallConfig = CallConfig(peerId = "", peerName = "", isVideo = false, isOutgoing = false)
    }
}

/**
 * What a call-waiting banner renders: a *second* incoming call arrived while this
 * call is active. Presence of this on [CallUiState.waitingBanner] is the sole
 * trigger for the banner surface; `null` = no second call pending.
 */
data class WaitingBannerUi(
    val callerName: String,
    val isVideo: Boolean,
)

/**
 * The single immutable snapshot the call screen renders. Every field is derived
 * — the screen stays pure glue and makes no decisions of its own.
 */
data class CallUiState(
    val status: CallStatus,
    val peerName: String,
    val isVideoCall: Boolean,
    val isMuted: Boolean,
    val isCameraOn: Boolean,
    val isSpeakerOn: Boolean,
    val endReason: CallEndReason?,
    val reconnectAttempt: Int,
    /**
     * The `M:SS` / `H:MM:SS` call length while media is (or was) flowing —
     * `"0:00"` the instant the call connects, ticking up through a reconnect,
     * and frozen at the final length on the ended screen. `null` before the call
     * ever connects (ringing / connecting) and for a call that ended without ever
     * connecting (missed / declined / failed), where there is nothing to show.
     */
    val durationLabel: String?,
    /**
     * The live connection-quality indicator tier while media is (or is being
     * re-)established — `null` before the call connects, once it ends, and
     * whenever no stats sample has arrived yet (the indicator simply stays
     * hidden). Surfaced only for the connected/reconnecting phases.
     */
    val connectionQuality: ConnectionQuality? = null,
    /**
     * The call-waiting banner for a *second* incoming call that arrived while this
     * one is active — `null` when none is pending. Rendered as a top overlay
     * independent of [status]; the user may reject it or end-this-and-answer it.
     */
    val waitingBanner: WaitingBannerUi? = null,
    /**
     * `true` while the gateway flags the REMOTE peer's sustained bad network
     * (`call:quality-alert`) — "your contact's connection is unstable". Auto-clears
     * after 15 s without a fresh alert (iOS `isRemoteQualityDegraded` parity) and is
     * only surfaced on the media phases.
     */
    val isPeerQualityDegraded: Boolean = false,
    /**
     * #25359 — `true` while another participant lost their network and comes back (`call:peer-reconnecting`, relayed by
     * the gateway since #24471): the one who stayed reads « X se reconnecte… » instead of waiting in silence. Distinct
     * from [CallStatus.RECONNECTING], which is MY link. Lifts at `call:peer-reconnected`, at their return through a
     * fresh join (`call:participant-joined`), at their departure, at the end of the call, or by itself at the end of the
     * server's grace ([CallPeerReconnectionGrace]). Media phases only.
     */
    val isPeerReconnecting: Boolean = false,
    /** #25359 — who comes back: their roster name, the call's peer name when unknown. */
    val peerReconnectingName: String = "",
    /**
     * `true` while the remote peer is actively screen-capturing this call
     * (`call:screen-capture-alert`) — drives the privacy warning banner (iOS
     * `isRemoteScreenCapturing` parity). Never leaks past the call's media phases.
     */
    val isPeerScreenCapturing: Boolean = false,
    /** #16665 — who the capsule names: the capturer in a group, the call's name in a duo. */
    val peerScreenCapturerName: String = "",
    /** #24123 — what the capsule says they do: a one-off SCREENSHOT is never worded as a screen RECORDING. */
    val peerScreenCaptureKind: CallCaptureKind = CallCaptureKind.RECORDING,
    /** R2.2 — who is who in the call, by user id: the consent card names the requester from it, never the call's main peer. */
    val participantNames: Map<String, String> = emptyMap(),
    /**
     * The latest live caption from the remote speaker (`call:translated-segment`),
     * preferring the server-side translation over the original text — `null` when
     * captions are quiet or off the media phases.
     */
    val captionText: String? = null,
    /**
     * `true` while the remote peer's microphone is muted (`call:media-toggled`
     * audio) — iOS `isRemoteAudioEnabled` parity. Only on the media phases.
     */
    val isPeerMuted: Boolean = false,
    /** #13333 — what the « Sous-titres » button shows: mode, invitation, and whether this call may carry captions. */
    val captions: CallCaptionsChip = CallCaptionsChip(),
    /**
     * `true` while the remote peer's camera is off DURING A VIDEO CALL
     * (`call:media-toggled` video) — iOS `isRemoteVideoEnabled` parity, driving
     * the "camera off" placeholder. Never raised on an audio-only call.
     */
    val isPeerCameraOff: Boolean = false,
    /**
     * `true` while the remote peer shares their screen (`call:media-toggled` screen) — iOS
     * `isRemoteSharing`: their stream shows even with their camera off, and the banner says so (#13332).
     */
    val isPeerScreenSharing: Boolean = false,
    /** #16665 — the captures of the call in progress, dated, for the live journal and the captions band (loi 13). */
    val liveCaptures: List<CallLiveCapture> = emptyList(),
    /**
     * `true` while the app itself froze the outgoing video to keep a poor link
     * alive ([CallVideoHealth]) — the user did NOT turn the camera off, so the
     * screen says « video paused » rather than showing a lie. Only on the media
     * phases of a VIDEO call.
     */
    val isVideoAutoPaused: Boolean = false,
    /** L'indicateur discret : image réduite par la chaleur ou lumière insuffisante ([CallVideoHealth]). */
    val videoNotice: CallVideoNotice = CallVideoNotice.None,
    /**
     * La disposition connectée est gardée : `CONNECTED`, ou `RECONNECTING` APRÈS un média établi
     * (un creux réseau ne vide pas l'écran) — jamais l'écran de connexion à ce moment-là.
     */
    val showsConnectedLayout: Boolean = false,
    /** La durée finale en secondes, pour que TalkBack la dise (« 2 minutes 5 secondes »). */
    val durationSeconds: Long = 0,
    /** La caméra avant capte : seul son aperçu local se rend en miroir (l'arrière filme le monde à l'endroit). */
    val isFrontCamera: Boolean = true,
    /** L'appel est en attente (appel GSM, alarme) : la surcouche « En attente » s'affiche, micro et caméra s'atténuent. */
    val isOnHold: Boolean = false,
    /** L'appelé a décroché et l'offre du pair n'est pas encore posée : après 6 s l'écran dit qu'il attend le correspondant. */
    val isAwaitingPeerOffer: Boolean = false,
    /**
     * #24241 — l'appareil de l'appelé SONNE : il a rejoint la salle dès la sonnerie (`call:participant-joined`, état
     * `Offering`), sans avoir décroché. L'appelant reste sur l'écran de sonnerie, qui dit « Sonnerie… » (iOS
     * `CallOutgoingStatus.ringing`).
     */
    val isPeerRinging: Boolean = false,
    /**
     * Le groupe où l'appel sonne (#23709), sous le nom de qui appelle — « Alice » puis « Design Team ». `null` pour un
     * tête-à-tête et quand la sonnerie n'a servi aucun titre : l'écran entrant est alors exactement celui d'avant.
     */
    val groupName: String? = null,
    /** Le sens de l'appel : « Réessayer » ne rappelle que ce qu'on a COMPOSÉ, jamais un appel reçu qui échoue (#25575). */
    val isOutgoing: Boolean = false,
) {
    /** Le chrono tourne : connecté, ou en reconnexion avec un média déjà établi. */
    val hasLiveClock: Boolean
        get() = status == CallStatus.CONNECTED || status == CallStatus.RECONNECTING

    /**
     * Le même état, chrono GELÉ : pendant que le chrono tourne, l'écran ne change plus à chaque
     * seconde — seules les feuilles qui AFFICHENT le temps le lisent, par [LocalCallLiveSeconds].
     * Sans cela, un tic de 1 Hz invalide tout l'écran d'appel (racine, scène, pilule).
     */
    fun withFrozenClock(): CallUiState =
        if (hasLiveClock && durationLabel != null) copy(durationLabel = FROZEN_CLOCK, durationSeconds = 0) else this

    /** The captions as the screen reads them, folded in without a copy when nothing changed. */
    fun withCaptions(chip: CallCaptionsChip): CallUiState = if (chip == captions) this else copy(captions = chip)

    /** Accept / decline are only offered for an incoming, still-ringing call. */
    val showAnswerControls: Boolean
        get() = status == CallStatus.INCOMING

    /** Hang-up is offered for any live, non-incoming-ringing phase. */
    val showHangUp: Boolean
        get() = when (status) {
            CallStatus.OUTGOING_RINGING,
            CallStatus.CONNECTING,
            CallStatus.CONNECTED,
            CallStatus.RECONNECTING,
            -> true
            else -> false
        }

    /** Mute / camera toggles only make sense once media is being negotiated. */
    val canToggleMedia: Boolean
        get() = when (status) {
            CallStatus.CONNECTING,
            CallStatus.CONNECTED,
            CallStatus.RECONNECTING,
            -> true
            else -> false
        }

    /** True while a call is live (anything but idle or ended). */
    val isActive: Boolean
        get() = status != CallStatus.IDLE && status != CallStatus.ENDED

    val isEnded: Boolean
        get() = status == CallStatus.ENDED

    /**
     * True when the ended call failed transiently (Failed/ConnectionLost) and a
     * « Réessayer » is worth offering — parité web retry-on-failure. Uses the
     * shared [CallRetryPolicy] so the failure set stays one rule across
     * platforms. Only an OUTGOING call offers it: `retry()` replays the last dialed
     * configuration, so on a failed incoming call the button would do nothing (#25575).
     */
    val canRetry: Boolean
        get() = status == CallStatus.ENDED && isOutgoing && CallRetryPolicy.isRetryable(endReason)
}

/**
 * Pure projection `CallState × CallConfig × CallMedia → CallUiState`. Isolated
 * from the ViewModel and the Composable so every derivation branch is unit
 * tested (TDD-COVERAGE §"UiState derivation").
 */
object CallPresenter {

    fun present(
        state: CallState,
        config: CallConfig,
        media: CallMedia,
        elapsedSeconds: Long = 0,
        connectionQuality: ConnectionQuality? = null,
        waiting: CallWaitingState = CallWaitingState.EMPTY,
        peerQualityDegraded: Boolean = false,
        peerScreenCapturing: Boolean = false,
        caption: String? = null,
        peerAudioEnabled: Boolean = true,
        peerVideoEnabled: Boolean = true,
        videoAutoPaused: Boolean = false,
        mediaEstablished: Boolean = false,
        peerScreenSharing: Boolean = false,
        videoNotice: CallVideoNotice = CallVideoNotice.None,
        liveCaptures: List<CallLiveCapture> = emptyList(),
        peerReconnecting: Boolean = false,
    ): CallUiState {
        val status = statusOf(state)
        val onMediaPhase = status == CallStatus.CONNECTED || status == CallStatus.RECONNECTING
        return CallUiState(
            status = status,
            peerName = config.peerName,
            isVideoCall = config.isVideo,
            isMuted = media.isMuted,
            isCameraOn = config.isVideo && media.isCameraOn,
            isFrontCamera = media.isFrontCamera,
            isSpeakerOn = media.isSpeakerOn,
            endReason = (state as? CallState.Ended)?.reason,
            reconnectAttempt = (state as? CallState.Reconnecting)?.attempt ?: 0,
            durationLabel = durationLabelFor(status, elapsedSeconds),
            connectionQuality = connectionQualityFor(status, connectionQuality),
            waitingBanner = waiting.pending?.let { WaitingBannerUi(it.callerName, it.isVideo) },
            // Same suppression rule as the quality indicator: a stale peer
            // alert/caption never leaks onto a ringing or ended screen.
            isPeerQualityDegraded = onMediaPhase && peerQualityDegraded,
            isPeerReconnecting = onMediaPhase && peerReconnecting,
            isPeerScreenCapturing = onMediaPhase && peerScreenCapturing,
            captionText = caption.takeIf { onMediaPhase },
            isPeerMuted = onMediaPhase && !peerAudioEnabled,
            // Only a VIDEO call renders a camera indicator — an audio call's
            // peer "camera off" is its permanent, unremarkable state.
            // A shared screen travels on the video sender: it shows even with the camera off (iOS `isRemoteVideoVisible`).
            isPeerCameraOff = onMediaPhase && config.isVideo && !peerVideoEnabled && !peerScreenSharing,
            isPeerScreenSharing = onMediaPhase && peerScreenSharing,
            liveCaptures = if (onMediaPhase) liveCaptures else emptyList(),
            isVideoAutoPaused = onMediaPhase && config.isVideo && videoAutoPaused,
            videoNotice = if (onMediaPhase && config.isVideo && media.isCameraOn) videoNotice else CallVideoNotice.None,
            showsConnectedLayout = CallConnectedLayoutLaw.showsConnectedLayout(state, mediaEstablished),
            durationSeconds = elapsedSeconds.coerceAtLeast(0),
            groupName = groupNameOf(config),
            isPeerRinging = state is CallState.Offering,
            isOutgoing = config.isOutgoing,
        )
    }

    /** #23709 — le groupe sous le nom de qui appelle : un groupe, un titre servi, et qui dit autre chose que ce nom. */
    private fun groupNameOf(config: CallConfig): String? =
        GroupCallEvidence.shownGroupTitle(config.groupTitle, config.isGroupConversation, callerName = config.peerName)

    /**
     * The indicator is meaningful only while media is (or is being re-)negotiated;
     * a stray quality reading from a stale sample never leaks onto a ringing or
     * ended screen.
     */
    private fun connectionQualityFor(
        status: CallStatus,
        quality: ConnectionQuality?,
    ): ConnectionQuality? = when (status) {
        CallStatus.CONNECTED, CallStatus.RECONNECTING -> quality
        else -> null
    }

    /**
     * The timer is live for the connected/reconnecting phases (starting at
     * `"0:00"`), frozen as the final length once ended **iff** the call actually
     * connected (`elapsedSeconds > 0`), and absent otherwise.
     */
    private fun durationLabelFor(status: CallStatus, elapsedSeconds: Long): String? = when (status) {
        CallStatus.CONNECTED, CallStatus.RECONNECTING -> CallDuration.clock(elapsedSeconds)
        CallStatus.ENDED -> if (elapsedSeconds > 0) CallDuration.clock(elapsedSeconds) else null
        else -> null
    }

    fun statusOf(state: CallState): CallStatus = when (state) {
        is CallState.Idle -> CallStatus.IDLE
        is CallState.Ringing -> if (state.isOutgoing) CallStatus.OUTGOING_RINGING else CallStatus.INCOMING
        // L'appelé a rejoint la salle à la SONNERIE, pas au décroché : l'appel sonne encore (iOS `CallStageMorph`, #24241).
        is CallState.Offering -> CallStatus.OUTGOING_RINGING
        is CallState.Connecting -> CallStatus.CONNECTING
        is CallState.Connected -> CallStatus.CONNECTED
        is CallState.Reconnecting -> CallStatus.RECONNECTING
        is CallState.Ended -> CallStatus.ENDED
    }
}

/** Le libellé posé à la place du temps vivant : constant, donc sans effet sur la recomposition. */
internal const val FROZEN_CLOCK = "00:00"
