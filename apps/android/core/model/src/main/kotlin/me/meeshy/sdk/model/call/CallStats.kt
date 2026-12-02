package me.meeshy.sdk.model.call

/**
 * The reduced connection-stats snapshot for one WebRTC quality tick — the Android
 * SSOT ported from iOS `CallStats` (`WebRTCTypes.swift` §5.7).
 *
 * Every packet/byte field is a **cumulative** counter, exactly as libwebrtc reports
 * it: [packetsLost] and [inboundPacketsReceived] only ever grow over a call's life.
 * A single tick's classification therefore never reads these raw counts as a
 * fraction (a lone lost packet would look like >100 % loss and pin the tier to
 * critical for the rest of the call — the P1-4 bug iOS documents). Instead
 * [intervalQualitySample] derives the loss RATIO from the delta between two
 * snapshots.
 *
 * The framework-agnostic split mirrors iOS: the (device-only) WebRTC actuator reads
 * `RTCStatsReport` into a `List<`[RawEntry]`>`, then [reduce] turns it into a
 * `CallStats`. That keeps the arithmetic — per-kind sums, codec resolution, the
 * jitter mean — pure and unit-testable without a live peer connection.
 */
public data class CallStats(
    /** Current round-trip time in milliseconds (from the selected candidate-pair). */
    val roundTripTimeMs: Double = 0.0,
    /** Cumulative inbound packets lost across all kinds. */
    val packetsLost: Int = 0,
    /** Cumulative bytes sent (paired with [bytesReceived] to report data spent). */
    val bandwidth: Long = 0L,
    /** Cumulative bytes received. */
    val bytesReceived: Long = 0L,
    /** Resolved codec name (e.g. `"opus"`, `"H264"`), or `null` when unknown. */
    val codec: String? = null,
    /** Cumulative inbound packets received (audio + video). */
    val inboundPacketsReceived: Int = 0,
    /** Cumulative inbound **audio** packets received. */
    val inboundAudioPackets: Int = 0,
    /** Cumulative inbound **video** packets received. */
    val inboundVideoPackets: Int = 0,
    /** Cumulative outbound packets sent (drives half-open self-heal detection). */
    val outboundPacketsSent: Int = 0,
    /**
     * TWCC/GCC available-outgoing-bitrate estimate (bps) from `candidate-pair`.
     * `0` = Transport-CC not yet active. When non-zero this is a more authoritative
     * ceiling signal than the RTT/loss heuristic.
     */
    val availableOutgoingBitrateBps: Int = 0,
    /** Mean inbound-audio jitter in milliseconds (libwebrtc reports seconds). */
    val jitterMs: Double = 0.0,
    /** Cumulative inbound **audio** bytes (drives the audio kb/s of the quality sheet). */
    val inboundAudioBytes: Long = 0L,
    /** Cumulative inbound **video** bytes. */
    val inboundVideoBytes: Long = 0L,
    /** `true` when the selected ICE pair rides a TURN relay, `false` when direct, `null` while unknown. */
    val relayed: Boolean? = null,
    /** Gels, limitation, tampon de gigue et route de cette lecture (#19895) ; tout `null` = rien de mesuré. */
    val media: CallMediaQuality = CallMediaQuality(),
) {
    /**
     * The interval [CallQualitySample] this snapshot yields against the [previous]
     * one — [roundTripTimeMs] straight off this snapshot, and loss as the **delta**
     * ratio `Δlost / (Δlost + Δreceived)` (a fraction in `0.0`–`1.0`, never the raw
     * cumulative count).
     *
     * A `null` [previous] (the first tick) treats every counter as fresh from `0`.
     * A counter that went *down* since [previous] (an ICE restart / re-negotiation
     * resets libwebrtc's counters) clamps its delta at `0`, so a reset can never
     * read as negative loss or a spurious `1.0`. When no packets moved this interval
     * (`denom == 0`) the loss is `0.0` — no evidence of loss, not certain loss.
     *
     * Parity with iOS `WebRTCService.adjustBitrate`'s loss-ratio (the fraction that
     * feeds `VideoQualityLevel.from`), NOT its `packetLossPercent` (that ×100 value
     * is only for the gateway call-quality report).
     */
    public fun intervalQualitySample(previous: CallStats?): CallQualitySample {
        val deltaLost = (packetsLost - (previous?.packetsLost ?: 0)).coerceAtLeast(0)
        val deltaReceived =
            (inboundPacketsReceived - (previous?.inboundPacketsReceived ?: 0)).coerceAtLeast(0)
        val denom = deltaLost.toDouble() + deltaReceived
        val lossRatio = if (denom > 0) deltaLost / denom else 0.0
        return CallQualitySample(rttMs = roundTripTimeMs, packetLoss = lossRatio)
    }

    /**
     * A minimal projection of one `RTCStatistics` entry — the framework-agnostic
     * input to [reduce]. The device WebRTC actuator adapts each `RTCStatsReport`
     * entry (an `NSObject`/framework value graph) into this pure value type so the
     * reducer never touches a framework type.
     */
    public data class RawEntry(
        /** Stats-graph node id (a `codec` entry is pointed at by [codecId]). */
        val id: String,
        /** `"candidate-pair"` | `"inbound-rtp"` | `"outbound-rtp"` | `"codec"` | … */
        val type: String,
        /** `"audio"` | `"video"` on inbound/outbound-rtp entries. */
        val kind: String? = null,
        /** On an rtp entry: the id of the `codec` entry describing it. */
        val codecId: String? = null,
        /** Only on `codec` entries, e.g. `"audio/opus"`. */
        val mimeType: String? = null,
        /** The numeric stats fields already adapted to `Double`. */
        val values: Map<String, Double> = emptyMap(),
        /** The string stats fields the route detection reads (`candidateType`, `state`, …). */
        val strings: Map<String, String> = emptyMap(),
    )

    public companion object {
        /**
         * Pure reducer over the projected [entries] (iOS `CallStats.reduce`).
         *
         * - [roundTripTimeMs] (`currentRoundTripTime` ×1000) is read on the SELECTED
         *   pair ([selectedCandidatePair], #19899) — a probing pair listed after it no
         *   longer overwrites the live path's figure. When no pair is elected, or the
         *   elected one lacks the field or carries an aberrant value (NaN, infinite,
         *   negative, #20797), the `candidate-pair` carrying a valid one first in the
         *   election order (strongest `priority`, then smallest `id`, #20121) gives it —
         *   never the report's order. No pair carrying one at all: the peer's
         *   `remote-inbound-rtp` `roundTripTime`, first in [streamOrder] (#20348, web `readStats`).
         *   A 0 is a measure and ends the fallback.
         * - [availableOutgoingBitrateBps] (`availableOutgoingBitrate`, truncated) is read
         *   ONLY on the selected pair, with no fallback (#20284, web `readStats`): a pair
         *   that carries no traffic holds a weak or stale estimate, and the video tier
         *   would settle on it. No elected pair, or one without the field, yields `0` —
         *   "no estimate", never "no bandwidth".
         *   An estimate beyond [CallStatValue.MAX_BITRATE_ESTIMATE_BPS] reads `0` too (#20348).
         * - `inbound-rtp` sums [packetsLost] and [bytesReceived]; splits
         *   `packetsReceived` into [inboundAudioPackets] / [inboundVideoPackets] by
         *   [RawEntry.kind]; and accumulates the audio jitter mean.
         * - `outbound-rtp` sums [outboundPacketsSent] and [bandwidth] (`bytesSent`).
         * - the codec shown is the first `inbound-rtp` in [streamOrder] whose non-empty
         *   [RawEntry.codecId] resolves to a `codec` entry's `mimeType`
         *   (`"audio/opus"` → `"opus"`, #20221); none resolves (muted peer, one-way stream) →
         *   the SENT codec, the first `outbound-rtp` of the same order (#20280, web
         *   `receivedCodecMime`); still none → `null`.
         *
         * An empty list yields the all-zero snapshot. Missing numeric fields default
         * to `0`, and an aberrant one (NaN, infinite, negative) reads as unmeasured
         * `0` through [CallStatValue]. A finite packet count beyond `Int.MAX_VALUE` saturates (#20122); byte
         * counters are `Long`, read as `0` beyond 2^53 − 1 and summed with saturation at it (#20132).
         * The reducer never throws.
         */
        /**
         * The route of the SELECTED ICE pair (iOS `relayedRoute`, [selectedCandidatePair]). Relayed as soon
         * as either end is a `relay` candidate; `null` when nothing is known.
         */
        public fun relayedRoute(entries: List<RawEntry>): Boolean? {
            val byId = entries.associateBy { it.id }
            val pair = selectedCandidatePair(entries) ?: return null
            val types = listOf("localCandidateId", "remoteCandidateId")
                .mapNotNull { pair.strings[it] }
                .mapNotNull { byId[it]?.strings?.get("candidateType") }
            if (types.isEmpty()) return null
            return types.contains("relay")
        }

        /**
         * The SELECTED ICE pair, always a `candidate-pair`: the one named by the transport of
         * smallest id whose `selectedCandidatePairId` names an existing pair, else — no such
         * transport — the nominated succeeded pair first in [electionOrder] (#19953, #20121).
         */
        public fun selectedCandidatePair(entries: List<RawEntry>): RawEntry? {
            val pairs = electionOrder(entries)
            val byId = pairs.associateBy { it.id }
            return entries
                .filter { it.type == "transport" }
                .sortedBy { it.id }
                .firstNotNullOfOrNull { transport -> transport.strings["selectedCandidatePairId"]?.let(byId::get) }
                ?: pairs.firstOrNull { it.strings["state"] == "succeeded" && (it.values["nominated"] ?: 0.0) > 0.0 }
        }

        /** #20121 — the `candidate-pair` entries by strongest `priority`, then smallest `id` (unique in a report, W3C): never the report's order. */
        private fun electionOrder(entries: List<RawEntry>): List<RawEntry> = entries
            .filter { it.type == "candidate-pair" }
            .sortedWith(compareByDescending<RawEntry> { CallStatValue.measured(it.values["priority"] ?: 0.0) }.thenBy { it.id })

        /** #20221 — rtp entries audio first (`kind != "video"`), then smallest `id`: never the report's order. */
        private fun streamOrder(entries: List<RawEntry>): List<RawEntry> =
            entries.sortedWith(compareBy<RawEntry> { it.kind == "video" }.thenBy { it.id })

        /**
         * #20221, #20280 — le `mimeType` de la première entrée [type] de [streamOrder] dont le `codecId`
         * non vide se résout dans [mimes] ; `null` sinon (web `receivedCodecMime`).
         */
        private fun streamCodecMime(type: String, entries: List<RawEntry>, mimes: Map<String, String>): String? =
            streamOrder(entries.filter { it.type == type && !it.codecId.isNullOrEmpty() })
                .firstNotNullOfOrNull { mimes[it.codecId] }

        /** #20829 — le nom de codec d'un `mimeType` : le segment qui suit le premier `/`, sinon `null` (web `subtype`, iOS `codecName(fromMime:)`). */
        internal fun codecName(mime: String): String? = mime.substringAfter('/', "").substringBefore('/').ifEmpty { null }

        /** #20348, #20797 — une mesure n'est retenue que finie et `>= 0` ; un 0 est une mesure. */
        private fun Double.isValidMeasure(): Boolean = isFinite() && this >= 0.0

        /**
         * #20797 — une mesure de paire, lue sur la paire élue ; absente d'elle ou aberrante (NaN, infinie,
         * négative), sur la première paire de [electionOrder] qui en porte une valide ; `null` sinon, et
         * l'appelant passe au repli. Jamais pour `availableOutgoingBitrate` (#20284).
         */
        private fun pairMeasure(key: String, elected: RawEntry?, entries: List<RawEntry>): Double? =
            (listOfNotNull(elected) + electionOrder(entries))
                .firstNotNullOfOrNull { entry -> entry.values[key]?.takeIf { it.isValidMeasure() } }

        /** #20348 — le `roundTripTime` (s) du pair : le premier `remote-inbound-rtp` de [streamOrder] qui en porte un fini et `>= 0` (web `remoteRoundTripTime`). */
        private fun remoteRoundTripTime(entries: List<RawEntry>): Double? =
            streamOrder(entries.filter { it.type == "remote-inbound-rtp" })
                .firstNotNullOfOrNull { entry -> entry.values["roundTripTime"]?.takeIf { it.isValidMeasure() } }

        public fun reduce(entries: List<RawEntry>): CallStats {
            var packetsLost = 0
            var bytesSent = 0L
            var bytesReceived = 0L
            var inboundAudio = 0
            var inboundVideo = 0
            var inboundAudioBytes = 0L
            var inboundVideoBytes = 0L
            var outbound = 0
            var audioJitterSum = 0.0
            var audioJitterCount = 0

            val codecMime: Map<String, String> = entries
                .filter { it.type == "codec" && it.mimeType != null }
                .associate { it.id to it.mimeType!! }

            for (entry in entries) {
                when (entry.type) {
                    "inbound-rtp" -> {
                        entry.values["packetsLost"]?.let {
                            packetsLost = CallStatValue.sum(packetsLost, CallStatValue.count(it))
                        }
                        val received = CallStatValue.count(entry.values["packetsReceived"] ?: 0.0)
                        val receivedBytes = CallStatValue.bytes(entry.values["bytesReceived"] ?: 0.0)
                        if (entry.kind == "video") {
                            inboundVideo = CallStatValue.sum(inboundVideo, received)
                            inboundVideoBytes = CallStatValue.sumBytes(inboundVideoBytes, receivedBytes)
                        } else {
                            inboundAudio = CallStatValue.sum(inboundAudio, received)
                            inboundAudioBytes = CallStatValue.sumBytes(inboundAudioBytes, receivedBytes)
                            entry.values["jitter"]?.takeIf { it.isFinite() && it >= 0.0 }?.let {
                                audioJitterSum += it
                                audioJitterCount += 1
                            }
                        }
                        bytesReceived = CallStatValue.sumBytes(bytesReceived, receivedBytes)
                    }

                    "outbound-rtp" -> {
                        outbound = CallStatValue.sum(outbound, CallStatValue.count(entry.values["packetsSent"] ?: 0.0))
                        bytesSent = CallStatValue.sumBytes(bytesSent, CallStatValue.bytes(entry.values["bytesSent"] ?: 0.0))
                    }

                    else -> Unit
                }
            }

            val resolvedCodec: String? = (streamCodecMime("inbound-rtp", entries, codecMime)
                ?: streamCodecMime("outbound-rtp", entries, codecMime))
                ?.let(::codecName)

            val jitterMs =
                if (audioJitterCount > 0) CallStatValue.measured((audioJitterSum / audioJitterCount) * 1000) else 0.0

            val elected = selectedCandidatePair(entries)

            return CallStats(
                roundTripTimeMs = (pairMeasure("currentRoundTripTime", elected, entries) ?: remoteRoundTripTime(entries))
                    ?.let { CallStatValue.measured(it * 1000) } ?: 0.0,
                packetsLost = packetsLost,
                bandwidth = bytesSent,
                bytesReceived = bytesReceived,
                codec = resolvedCodec,
                inboundPacketsReceived = CallStatValue.sum(inboundAudio, inboundVideo),
                inboundAudioPackets = inboundAudio,
                inboundVideoPackets = inboundVideo,
                outboundPacketsSent = outbound,
                availableOutgoingBitrateBps = elected?.values?.get("availableOutgoingBitrate")?.let(CallStatValue::bitrateEstimate) ?: 0,
                jitterMs = jitterMs,
                inboundAudioBytes = inboundAudioBytes,
                inboundVideoBytes = inboundVideoBytes,
                relayed = relayedRoute(entries),
                media = CallMediaQuality.read(entries),
            )
        }
    }
}
