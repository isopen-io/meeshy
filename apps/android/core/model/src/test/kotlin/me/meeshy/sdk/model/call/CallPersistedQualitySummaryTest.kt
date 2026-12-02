package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class CallPersistedQualitySummaryTest {

    @Test
    fun `the summary carries the stats, the duration, the peer and the wire reason`() {
        val stats = CallStats(roundTripTimeMs = 42.0, packetsLost = 3, codec = "opus")

        val summary = CallPersistedQualitySummary.of(stats, "c1", 125, "alice", CallEndReason.ConnectionLost)

        assertThat(summary).isEqualTo(CallPersistedQualitySummary("c1", "alice", 125, "connectionLost", stats))
    }

    @Test
    fun `blank ids become null and a negative duration is clamped`() {
        val summary = CallPersistedQualitySummary.of(null, " ", -4, "", CallEndReason.Local)

        assertThat(summary.callId).isNull()
        assertThat(summary.remoteUser).isNull()
        assertThat(summary.durationSeconds).isEqualTo(0)
    }

    @Test
    fun `the persisted stats keep a byte cumul beyond 2 GB`() {
        val sample = CallQualitySample(rttMs = 30.0, packetLoss = 0.0, bytesSent = 3_000_000_000L, bytesReceived = 4_500_000_000L)

        val stats = sample.toPersistedStats()

        assertThat(stats.bandwidth).isEqualTo(3_000_000_000L)
        assertThat(stats.bytesReceived).isEqualTo(4_500_000_000L)
    }

    @Test
    fun `the persisted stats read an aberrant byte count as unmeasured`() {
        val sample = CallQualitySample(rttMs = 30.0, packetLoss = 0.0, bytesSent = -7L, bytesReceived = Long.MAX_VALUE)

        val stats = sample.toPersistedStats()

        assertThat(stats.bandwidth).isEqualTo(0L)
        assertThat(stats.bytesReceived).isEqualTo(0L)
    }

    @Test
    fun `the persisted stats carry the codec of the last reading`() {
        val sample = CallQualitySample(rttMs = 30.0, packetLoss = 0.0, codec = "opus")

        assertThat(sample.toPersistedStats(lastKnownCodec = "H264").codec).isEqualTo("opus")
    }

    @Test
    fun `a last reading without a codec keeps the last codec the call resolved`() {
        val sample = CallQualitySample(rttMs = 30.0, packetLoss = 0.0)

        assertThat(sample.toPersistedStats(lastKnownCodec = "opus").codec).isEqualTo("opus")
    }

    @Test
    fun `no codec anywhere persists none rather than an invented one`() {
        val sample = CallQualitySample(rttMs = 30.0, packetLoss = 0.0)

        assertThat(sample.toPersistedStats().codec).isNull()
    }

    @Test
    fun `an overlong codec persists cut at the wire limit, like the analytics the gateway receives`() {
        val sample = CallQualitySample(rttMs = 30.0, packetLoss = 0.0, codec = "x".repeat(80))
        val wire = CallAnalytics(startedAtMs = 0).plusSample(sample)
            .fields(durationSeconds = 60, isVideo = false, endReason = CallEndReason.Local, deviceModel = "Pixel 8")["codec"]

        val persisted = sample.toPersistedStats().codec

        assertThat(persisted).isEqualTo("x".repeat(50))
        assertThat(persisted).isEqualTo(wire)
    }

    @Test
    fun `an overlong last known codec persists cut at the wire limit too`() {
        val sample = CallQualitySample(rttMs = 30.0, packetLoss = 0.0)

        assertThat(sample.toPersistedStats(lastKnownCodec = "y".repeat(80)).codec).isEqualTo("y".repeat(50))
    }
}
