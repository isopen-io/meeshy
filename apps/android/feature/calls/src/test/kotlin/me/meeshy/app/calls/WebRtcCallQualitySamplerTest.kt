package me.meeshy.app.calls

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.call.CallQualityStatsFeed
import me.meeshy.sdk.model.call.CallMediaQuality
import me.meeshy.sdk.model.call.CallQualityTick
import me.meeshy.sdk.model.call.CallStats
import org.junit.Test

class WebRtcCallQualitySamplerTest {
    private val feed = CallQualityStatsFeed()
    private val clock = object : CallClock {
        var now = 0L
        override fun nowMs() = now.also { now += 5_000L }
    }

    private fun sampler(vararg readings: CallStats?): WebRtcCallQualitySampler = samplerOn(clock, *readings)

    private fun samplerOn(clock: CallClock, vararg readings: CallStats?): WebRtcCallQualitySampler {
        val queue = ArrayDeque(readings.toList())
        return WebRtcCallQualitySampler({ queue.removeFirstOrNull() }, feed, clock, intervalMs = 5_000L)
    }

    @Test
    fun `une lecture toutes les cinq secondes, la perte est celle de l'intervalle`() = runTest {
        val first = CallStats(roundTripTimeMs = 40.0, packetsLost = 10, inboundPacketsReceived = 90, bandwidth = 1_000L, bytesReceived = 2_000L)
        val second = CallStats(roundTripTimeMs = 50.0, packetsLost = 10, inboundPacketsReceived = 190, bandwidth = 3_000L, bytesReceived = 6_000L, jitterMs = 7.0)
        sampler(first, second).samples.test {
            advanceTimeBy(4_999)
            expectNoEvents()
            advanceTimeBy(1)
            runCurrent()
            assertThat(awaitItem().packetLoss).isWithin(1e-9).of(0.1)
            advanceTimeBy(5_000)
            runCurrent()
            val sample = awaitItem()
            assertThat(sample.packetLoss).isEqualTo(0.0)
            assertThat(sample.jitterMs).isEqualTo(7.0)
            assertThat(sample.bytesReceived).isEqualTo(6_000L)
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `une lecture manquante saute le tick sans interrompre le flux`() = runTest {
        sampler(null, CallStats(roundTripTimeMs = 30.0)).samples.test {
            advanceTimeBy(10_000)
            runCurrent()
            assertThat(awaitItem().rttMs).isEqualTo(30.0)
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `l'echantillon porte la lecture media au rapport d'appel (#19895)`() = runTest {
        val media = CallMediaQuality(freezeCount = 2.0, candidateType = "relay", relayProtocol = "udp")
        sampler(CallStats(roundTripTimeMs = 30.0, media = media)).samples.test {
            advanceTimeBy(5_000)
            runCurrent()
            assertThat(awaitItem().media).isEqualTo(media)
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `l'echantillon porte le codec resolu au rapport d'appel (#20862)`() = runTest {
        sampler(CallStats(roundTripTimeMs = 30.0, codec = "opus")).samples.test {
            advanceTimeBy(5_000)
            runCurrent()
            assertThat(awaitItem().codec).isEqualTo("opus")
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `le relais reçoit la lecture puis l'efface quand la collecte s'arrête`() = runTest {
        sampler(CallStats(roundTripTimeMs = 30.0, relayed = true)).samples.test {
            advanceTimeBy(5_000)
            runCurrent()
            awaitItem()
            assertThat(feed.readings.value?.relayed).isTrue()
            cancelAndIgnoreRemainingEvents()
        }
        assertThat(feed.readings.value).isNull()
    }

    @Test
    fun `le debit se mesure sur l'horloge monotone, pas sur un mur qui saute d'une heure`() = runTest {
        val jumping = object : CallClock {
            var wallReads = 0L
            var monotonicReads = 0L
            override fun nowMs() = WALL_EPOCH_MS + (wallReads++) * ONE_HOUR_MS
            override fun elapsedMs() = (++monotonicReads) * 5_000L
        }
        samplerOn(jumping, CallStats(inboundAudioBytes = 0L), CallStats(inboundAudioBytes = 5_000L)).samples.test {
            advanceTimeBy(10_000)
            runCurrent()
            awaitItem()
            awaitItem()
            assertThat(feed.readings.value?.audioKbps).isWithin(1e-9).of(8.0)
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `le tick porte l'estimation de bande passante sortante a la boucle de l'emetteur (#13775)`() = runTest {
        val recorded = mutableListOf<CallQualityTick>()
        backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { feed.ticks.toList(recorded) }
        sampler(CallStats(roundTripTimeMs = 30.0, availableOutgoingBitrateBps = 650_000)).samples.test {
            advanceTimeBy(5_000)
            runCurrent()
            awaitItem()
            assertThat(recorded.single().availableOutgoingBitrateBps).isEqualTo(650_000)
            cancelAndIgnoreRemainingEvents()
        }
    }

    private companion object {
        const val WALL_EPOCH_MS = 1_763_700_000_000L
        const val ONE_HOUR_MS = 3_600_000L
    }
}
