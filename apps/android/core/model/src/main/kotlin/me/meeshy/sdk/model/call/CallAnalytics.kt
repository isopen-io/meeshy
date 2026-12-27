package me.meeshy.sdk.model.call

/**
 * The lowercase token the `call:analytics` `endReason` field carries on the
 * wire. Spelled out explicitly (never `simpleName`) so a rename can never
 * silently change what the gateway's quality dashboards group by — same rule
 * as [ConnectionQuality.wireValue]. `Failed` deliberately drops its message:
 * the reason is a dimension, not a log line (iOS sends its enum label too).
 */
val CallEndReason.wireValue: String
    get() = when (this) {
        CallEndReason.Local -> "local"
        CallEndReason.Remote, CallEndReason.ContinuedElsewhere -> "remote"
        CallEndReason.Rejected -> "rejected"
        CallEndReason.Missed -> "missed"
        CallEndReason.ConnectionLost -> "connectionLost"
        is CallEndReason.Failed -> "failed"
    }

/**
 * Pure accumulator for the once-per-call `call:analytics` lifecycle telemetry
 * (iOS parity: the `CallManager` analytics accumulators folded by
 * `emitCallAnalyticsSnapshot`). Immutable — every event returns a copy, so the
 * [CallViewModel] folds it exactly like the FSM and a test can assert any
 * intermediate state.
 *
 * [fields] is the single tested SSOT of the wire payload the gateway validates
 * (`socketCallAnalyticsSchema`: every field required). `negotiationTimeMs` is
 * answer/join→connected, `-1` without an anchor (iOS `callSetupMetrics`, never a
 * lying 0). `networkTransitions` counts what iOS counts (`CallNetworkPathChange.
 * countsTransition`): a handoff or a loss, never the return of the same outage.
 * Untracked-on-Android dimensions are reported as their honest zero values (no
 * effects/filters/transcription) rather than invented.
 *
 * The anchors are MONOTONIC instants ordered initiated ≤ ringing ≤ answered ≤
 * first media: an anchor never reads before the previous one. `connected` (the
 * peer's ICE + DTLS state) is not in that chain — RTP can only be decrypted once
 * DTLS is up, so on a real call first media lands at or just after it. `codec`
 * is the last NON-null codec the call's readings resolved, or `"unknown"` when
 * none did (#20862, the web `withCodec` and iOS `recordCodec`).
 */
data class CallAnalytics(
    val startedAtMs: Long,
    val connectedAtMs: Long? = null,
    /** Entrée en sonnerie ; idempotente. */
    val ringingAtMs: Long? = null,
    /** Décroché (rôle appelé) ou pair joint (rôle appelant) : l'ancre de la négociation technique. */
    val answeredAtMs: Long? = null,
    /** Premier octet média reçu ; idempotent. */
    val firstMediaAtMs: Long? = null,
    /** Les changements de réseau comptés comme iOS : une bascule ou une coupure, jamais le retour de la même coupure. */
    val networkTransitions: Int = 0,
    /** Une coupure déjà comptée attend son retour : ce retour-là ne compte pas une seconde fois. */
    val networkDown: Boolean = false,
    val reconnectionCount: Int = 0,
    val sampleCount: Int = 0,
    val rttSumMs: Double = 0.0,
    /** Somme des pertes en FRACTION (0–1), comme [CallQualitySample.packetLoss] : seule l'émission passe en pourcentage. */
    val packetLossSum: Double = 0.0,
    /** La pire perte en FRACTION (0–1) ; émise en pourcentage par [fields]. */
    val maxPacketLoss: Double = 0.0,
    val qualitySampleCounts: Map<ConnectionQuality, Int> = emptyMap(),
    /** Gels, limitation, tampon de gigue, MOS et relais (#19895) : seulement ce qui a été lu. */
    val media: CallMediaTally = CallMediaTally(),
    /** Le dernier codec NON NUL relevé (#20862) : une lecture sans codec n'efface pas celui d'avant. */
    val codec: String? = null,
) {
    /** First media-up anchor; idempotent so a reconnect's re-entry never rewrites it. */
    fun connected(nowMs: Long): CallAnalytics =
        if (connectedAtMs != null) this else copy(connectedAtMs = nowMs)

    fun ringing(nowMs: Long): CallAnalytics =
        if (ringingAtMs != null) this else copy(ringingAtMs = after(startedAtMs, nowMs))

    fun answered(nowMs: Long): CallAnalytics =
        if (answeredAtMs != null) this else copy(answeredAtMs = after(ringingAtMs ?: startedAtMs, nowMs))

    fun firstMedia(nowMs: Long): CallAnalytics =
        if (firstMediaAtMs != null) this else copy(firstMediaAtMs = after(answeredAtMs ?: ringingAtMs ?: startedAtMs, nowMs))

    /**
     * Un front réseau déjà regroupé par la veille (400 ms). Une coupure compte UNE transition (iOS compte la perte,
     * pas le retour) ; un retour dont la perte a été absorbée par le regroupement compte pour elle.
     */
    fun networkEdge(edge: CallNetworkEdge): CallAnalytics = when (edge) {
        CallNetworkEdge.Lost -> copy(networkTransitions = networkTransitions + 1, networkDown = true)
        CallNetworkEdge.Restored ->
            if (networkDown) copy(networkDown = false) else copy(networkTransitions = networkTransitions + 1)
        CallNetworkEdge.InterfaceChanged -> copy(networkTransitions = networkTransitions + 1)
    }

    /** Décroché → premier média, ou `null` quand l'une des deux ancres manque (la ligne de journal des deux rôles). */
    fun answerToFirstMediaMs(): Long? {
        val answered = answeredAtMs ?: return null
        val media = firstMediaAtMs ?: return null
        return (media - answered).coerceAtLeast(0L)
    }

    /** La ligne de journal horodatée (instant monotone) « décroché → premier média », la même pour les deux rôles. */
    fun answerToFirstMediaLine(role: String): String? {
        val delta = answerToFirstMediaMs() ?: return null
        return "call-setup: answer->first-media ${delta}ms role=$role at=${firstMediaAtMs}ms"
    }

    private fun after(previous: Long, nowMs: Long): Long = maxOf(previous, nowMs)

    /** One ICE-restart cycle observed (entry into Reconnecting or a further attempt). */
    fun reconnecting(): CallAnalytics = copy(reconnectionCount = reconnectionCount + 1)

    /**
     * Fold one periodic quality sample into the running aggregates. A non-finite or
     * negative RTT or loss counts as 0 and a loss fraction above 1 as 1 (#19899):
     * one absurd reading must never poison the sums, hence the whole report. The
     * tier keeps reading the raw sample — classification is not this fold's business.
     */
    fun plusSample(sample: CallQualitySample): CallAnalytics {
        val tier = ConnectionQuality.from(sample.level())
        val rttMs = measured(sample.rttMs)
        val lossFraction = minOf(measured(sample.packetLoss), 1.0)
        return copy(
            sampleCount = sampleCount + 1,
            rttSumMs = rttSumMs + rttMs,
            packetLossSum = packetLossSum + lossFraction,
            maxPacketLoss = maxOf(maxPacketLoss, lossFraction),
            qualitySampleCounts = qualitySampleCounts + (tier to ((qualitySampleCounts[tier] ?: 0) + 1)),
            media = sample.media?.let { media.plus(it, sample.jitterMs) } ?: media,
            codec = sample.codec ?: codec,
        )
    }

    /**
     * The complete wire payload (minus `callId`, which the transport wrapper
     * adds). `setupTimeMs` is start→first-connect, or `-1` for a call that
     * never connected (missed/rejected/failed setup) — the schema's sentinel
     * for a missing anchor.
     *
     * `averagePacketLoss` and `maxPacketLoss` are PERCENTAGES (0–100), like iOS
     * and the web, from the first build that ships #19896. Builds before it keep
     * emitting a FRACTION (0–1) until updated; the payload carries no app version,
     * so those rows cannot be told apart and are not renormalised server-side.
     * `averageRtt`, `averagePacketLoss` and `maxPacketLoss` are always finite and
     * `>= 0` (`socketCallAnalyticsSchema` requires `nonnegative()`): an overflowing
     * sum is emitted as 0 rather than omitted (#19899).
     */
    fun fields(
        durationSeconds: Long,
        isVideo: Boolean,
        endReason: CallEndReason,
        deviceModel: String,
    ): Map<String, Any> = fields(durationSeconds, isVideo, endReason.wireValue, deviceModel)

    /**
     * L'instantané périodique, NON destructif (iOS `emitCallAnalyticsSnapshot(endReasonLabel: "in_progress")`) : la
     * passerelle écrase la ligne à chaque envoi, donc un kill en arrière-plan ne perd que la dernière fenêtre. Le
     * rapport terminal l'écrase avec la vraie raison.
     */
    fun inProgressFields(durationSeconds: Long, isVideo: Boolean, deviceModel: String): Map<String, Any> =
        fields(durationSeconds, isVideo, IN_PROGRESS_WIRE, deviceModel)

    private fun fields(
        durationSeconds: Long,
        isVideo: Boolean,
        endReasonWire: String,
        deviceModel: String,
    ): Map<String, Any> {
        val averageRttMs = measured(average(rttSumMs))
        val averagePacketLossPercent = measured(average(packetLossSum) * PERCENT)
        return wireFields(durationSeconds, isVideo, endReasonWire, deviceModel, averageRttMs, averagePacketLossPercent) +
            media.fields(averageRttMs = averageRttMs, averagePacketLossPercent = averagePacketLossPercent)
    }

    private fun wireFields(
        durationSeconds: Long,
        isVideo: Boolean,
        endReasonWire: String,
        deviceModel: String,
        averageRttMs: Double,
        averagePacketLossPercent: Double,
    ): Map<String, Any> = mapOf(
        "setupTimeMs" to (connectedAtMs?.let { (it - startedAtMs).coerceAtLeast(0L) } ?: -1L),
        "negotiationTimeMs" to negotiationTimeMs(),
        "durationSeconds" to durationSeconds.coerceAtLeast(0L),
        "reconnectionCount" to reconnectionCount,
        "networkTransitions" to networkTransitions,
        "averageRtt" to averageRttMs,
        "averagePacketLoss" to averagePacketLossPercent,
        "maxPacketLoss" to measured(maxPacketLoss * PERCENT),
        "codec" to boundedCodec(codec ?: UNKNOWN_CODEC),
        "effectsUsed" to emptyList<String>(),
        "filtersUsed" to false,
        "transcriptionUsed" to false,
        "qualityDistribution" to qualityDistribution(),
        "platform" to "android",
        "deviceModel" to deviceModel,
        "isVideo" to isVideo,
        "endReason" to endReasonWire,
    )

    private fun negotiationTimeMs(): Long {
        val connected = connectedAtMs ?: return -1L
        val answered = answeredAtMs ?: return -1L
        return (connected - answered).coerceAtLeast(0L)
    }

    private fun average(sum: Double): Double = if (sampleCount > 0) sum / sampleCount else 0.0

    /**
     * Fraction of samples per tier, every tier always present in [0, 1] (the
     * schema requires all four keys). Samples arrive on a fixed cadence, so
     * sample fractions approximate the time fractions iOS reports.
     */
    private fun qualityDistribution(): Map<String, Double> =
        listOf(
            ConnectionQuality.EXCELLENT,
            ConnectionQuality.GOOD,
            ConnectionQuality.FAIR,
            ConnectionQuality.POOR,
        ).associate { tier ->
            tier.wireValue to
                if (sampleCount > 0) (qualitySampleCounts[tier] ?: 0).toDouble() / sampleCount else 0.0
        }

    companion object {
        /** La perte d'un échantillon est une FRACTION ; le rapport et le MOS la lisent en pourcentage, comme iOS et le web. */
        private const val PERCENT: Double = 100.0

        /** Une mesure non finie ou négative compte pour 0 (la jumelle de `nonNegative`, web `call-analytics.ts`). */
        private fun measured(value: Double): Double = if (value.isFinite()) maxOf(value, 0.0) else 0.0

        /** Le codec d'un appel dont aucune lecture n'en a résolu, comme iOS et le web. */
        private const val UNKNOWN_CODEC: String = "unknown"

        /** `socketCallAnalyticsSchema` : `codec: z.string().max(50)`, compté en unités UTF-16 comme `String.take`. */
        private const val CODEC_WIRE_LIMIT: Int = 50

        /**
         * La seule borne d'un codec, sur le fil, dans le résumé persisté (#20905) et dans son magasin (#20959).
         * Une paire de substitution à cheval sur la limite part entière : une moitié haute orpheline se relirait « ? » (#21091).
         */
        fun boundedCodec(codec: String): String {
            if (codec.length <= CODEC_WIRE_LIMIT) return codec
            val end = if (codec[CODEC_WIRE_LIMIT - 1].isHighSurrogate()) CODEC_WIRE_LIMIT - 1 else CODEC_WIRE_LIMIT
            return codec.take(end)
        }

        /** Le `endReason` d'un instantané pris pendant l'appel. */
        const val IN_PROGRESS_WIRE: String = "in_progress"

        /** Cadence des instantanés (iOS `QualityThresholds.analyticsSnapshotIntervalSeconds`). */
        const val SNAPSHOT_INTERVAL_MS: Long = 60_000

        /** Pendant une reconnexion les stats sont gelées (RTT/perte à 0 liraient « excellent ») : la fenêtre est sautée. */
        fun snapshotDue(state: CallState): Boolean = state is CallState.Connected
    }
}
