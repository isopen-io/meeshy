package me.meeshy.app.calls

import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.call.CallAnalytics
import me.meeshy.sdk.model.call.CallPersistedQualitySummary
import me.meeshy.sdk.model.call.toPersistedStats
import me.meeshy.sdk.model.call.CallEndReason
import me.meeshy.sdk.model.call.CallNetworkEdge
import me.meeshy.sdk.model.call.CallQualitySample
import me.meeshy.sdk.model.call.CallState
import me.meeshy.sdk.socket.CallSignalManager
import timber.log.Timber
import javax.inject.Inject

/**
 * Owns the once-per-call telemetry behind `call:analytics`: it creates the pure
 * [CallAnalytics] accumulator when a call begins, folds the FSM edges and the
 * quality samples into it, and fires the ONE terminal report on entry into
 * `Ended` (iOS parity: `emitCallAnalyticsSnapshot` at teardown).
 *
 * The accumulator is consumed by the report, so a settle (Ended → Idle) can never
 * re-emit, and an initiate rejected before the ACK minted a call id has nothing
 * the gateway could attach the telemetry to — the report is then dropped.
 *
 * The answer anchor arms the [CallFirstMediaProbe]: the instant its first inbound byte lands closes the
 * « décroché → premier média » journal line of both roles (#24455, the proof #24181 asks for).
 *
 * Extracted from the [CallViewModel] with no change of behaviour.
 */
class CallAnalyticsController @Inject constructor(
    private val signals: CallSignalManager,
    private val clock: CallClock,
    private val summaries: CallQualitySummaryStoring,
    private val snapshotTicker: CallAnalyticsSnapshotTicker,
    private val firstMediaProbe: CallFirstMediaProbe = CallFirstMediaProbe.None,
) {
    private var host: CallSessionHost? = null
    private val quality = CallQualityController(signals)

    /** `null` before the first call and after the terminal report. */
    private var analytics: CallAnalytics? = null

    /** La périodicité `in_progress` (une seule par appel) et la dernière mesure, pour le résumé persisté. */
    private var snapshotJob: Job? = null
    private var lastSample: CallQualitySample? = null

    /** La sonde du premier média, armée au décroché, close au premier octet, à la fin ou à l'appel suivant. */
    private var firstMediaJob: Job? = null

    fun attach(host: CallSessionHost) {
        this.host = host
    }

    /** Le lien est jugé dégradé de façon soutenue (la garde de [CallQualityController]). */
    val isLinkDegraded: Boolean get() = quality.isLinkDegraded

    /** A call begins: open a fresh accumulator anchored on the monotonic clock. */
    fun begin() {
        analytics = CallAnalytics(startedAtMs = clock.elapsedMs())
        lastSample = null
        stopSnapshots()
        stopFirstMediaProbe()
        quality.begin()
    }

    /**
     * L'appel cédé à un autre appareil du compte (`call:already-answered`, #25700) ne se rapporte pas : il continue
     * là-bas, dont la ligne `call:analytics` ne doit pas être écrasée par un appel de zéro seconde. Le résumé local
     * reste écrit à la fin. Miroir de iOS `endCallInternal(reportsAnalytics: false)`.
     */
    fun forgo() {
        analytics = null
    }

    /** One live stats tick, folded into the averages and the quality distribution. */
    fun onSample(sample: CallQualitySample) {
        analytics = analytics?.plusSample(sample)
        lastSample = sample
        host?.let { quality.onSample(it, sample) }
    }

    /** Un front réseau, déjà regroupé par [CallNetworkWatcher] : compté comme iOS ([CallAnalytics.networkEdge]). */
    fun onNetworkEdge(edge: CallNetworkEdge) {
        analytics = analytics?.networkEdge(edge)
    }

    private fun startFirstMediaProbe() {
        val host = host ?: return
        if (analytics == null || firstMediaJob != null) return
        firstMediaJob = host.scope.launch {
            if (firstMediaProbe.awaitFirstMedia()) markFirstMedia(host)
        }
    }

    private fun stopFirstMediaProbe() {
        firstMediaJob?.cancel()
        firstMediaJob = null
    }

    private fun markFirstMedia(host: CallSessionHost) {
        val current = analytics ?: return
        if (current.firstMediaAtMs != null) return
        val next = current.firstMedia(clock.elapsedMs())
        analytics = next
        next.answerToFirstMediaLine(if (host.config.isOutgoing) ROLE_CALLER else ROLE_CALLEE)?.let { Timber.i(it) }
    }

    /** Folds the FSM edge, and reports the call once it ends. */
    fun onTransition(previous: CallState, next: CallState) {
        if (next is CallState.Ringing && previous != next) {
            analytics = analytics?.ringing(clock.elapsedMs())
        }
        if ((next is CallState.Offering || next is CallState.Connecting) && previous != next) {
            analytics = analytics?.answered(clock.elapsedMs())
            startFirstMediaProbe()
        }
        if (previous !is CallState.Connected && next is CallState.Connected) {
            analytics = analytics?.connected(clock.elapsedMs())
            startSnapshots()
        }
        if (next is CallState.Reconnecting && previous != next) {
            analytics = analytics?.reconnecting()
        }
        if (previous !is CallState.Ended && next is CallState.Ended) {
            report(next.reason)
        }
    }

    /**
     * Un instantané `in_progress` par minute (iOS `startAnalyticsSnapshots`) : la passerelle écrase la ligne à
     * chaque envoi, donc un kill en arrière-plan ne perd que la dernière fenêtre. Idempotent ; sauté pendant une
     * reconnexion (stats gelées).
     */
    private fun startSnapshots() {
        val host = host ?: return
        if (snapshotJob?.isActive == true) return
        snapshotJob = host.scope.launch {
            snapshotTicker.beats.collect { emitSnapshot(host) }
        }
    }

    private fun emitSnapshot(host: CallSessionHost) {
        if (!CallAnalytics.snapshotDue(host.callState) || host.callId.isBlank()) return
        val current = analytics ?: return
        signals.emitAnalytics(
            host.callId,
            current.inProgressFields(host.elapsedSeconds, host.config.isVideo, deviceModel()),
        )
    }

    private fun stopSnapshots() {
        snapshotJob?.cancel()
        snapshotJob = null
    }

    /** Fire-and-forget; inert without a minted call id. */
    private fun report(reason: CallEndReason) {
        stopSnapshots()
        stopFirstMediaProbe()
        val host = host ?: return
        persistSummary(host, reason)
        val report = analytics ?: return
        analytics = null
        if (host.callId.isBlank()) return
        signals.emitAnalytics(
            host.callId,
            report.fields(
                durationSeconds = host.elapsedSeconds,
                isVideo = host.config.isVideo,
                endReason = reason,
                deviceModel = deviceModel(),
            ),
        )
    }

    /** Le résumé relisible après un redémarrage : écrit à chaque fin, même sans identifiant minté. */
    private fun persistSummary(host: CallSessionHost, reason: CallEndReason) {
        val summary = CallPersistedQualitySummary.of(
            stats = lastSample?.toPersistedStats(lastKnownCodec = analytics?.codec),
            callId = host.callId,
            durationSeconds = host.elapsedSeconds,
            remoteUser = host.config.peerName,
            reason = reason,
        )
        host.scope.launch { runCatching { summaries.persist(summary) } }
    }

    /** `Build.MODEL` is null on plain-JVM unit tests — "unknown" beats a crash. */
    private fun deviceModel(): String =
        runCatching { android.os.Build.MODEL }.getOrNull() ?: "unknown"

    private companion object {
        const val ROLE_CALLER = "caller"
        const val ROLE_CALLEE = "callee"
    }
}
