package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.call.CallQualityTick
import me.meeshy.sdk.model.call.CallVideoBudget
import me.meeshy.sdk.model.call.CallVideoEncodingLadder
import me.meeshy.sdk.model.call.ThermalState
import me.meeshy.sdk.model.call.VideoQualityLevel
import me.meeshy.sdk.model.call.screenshare.VideoDegradation
import org.junit.Test

/**
 * La boucle adaptative de ma caméra (#13767) et la survie propagée au maillage (#13752) : chaque tick de qualité
 * réécrit l'encodeur quand le palier change, un lien qui reste dégradé fige la vidéo et le maillage avec elle, couper
 * la caméra dégèle tout de suite.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CallVideoEncodingControllerTest {

    private class Rig {
        val ticks = MutableSharedFlow<CallQualityTick>(extraBufferCapacity = 8)
        var now = 0.0
        var thermal = ThermalState.NOMINAL
        val applied = mutableListOf<Pair<CallVideoBudget, Boolean>>()
        val survival = mutableListOf<Boolean>()
        val controller = CallVideoEncodingController(
            ticks = ticks,
            thermal = { thermal },
            apply = { budget, frozen -> applied += budget to frozen },
            onSurvivalFloor = { survival += it },
            nowSeconds = { now },
        )

        fun mediaConnected(atSeconds: Double) {
            now = atSeconds
            controller.restartBandwidthWarmup()
        }

        fun tick(atSeconds: Double, rttMs: Double, lossPercent: Double = 0.0, bweBps: Int = 0) {
            now = atSeconds
            ticks.tryEmit(
                CallQualityTick(
                    atMs = (atSeconds * 1000).toLong(),
                    rttMs = rttMs,
                    packetLossPercent = lossPercent,
                    jitterMs = 0.0,
                    inboundAudioBytes = 0L,
                    inboundVideoBytes = 0L,
                    availableOutgoingBitrateBps = bweBps,
                ),
            )
        }
    }

    @Test
    fun `a new tier rewrites the camera encoder, a steady link leaves it alone`() = runTest(UnconfinedTestDispatcher()) {
        val rig = Rig()
        rig.controller.begin(backgroundScope, wantsVideo = true)

        rig.tick(0.0, rttMs = 40.0)
        assertThat(rig.applied).isEmpty()

        rig.tick(5.0, rttMs = 600.0)
        assertThat(rig.applied.single()).isEqualTo(CallVideoBudget(400_000, 15, 2.0, VideoDegradation.MaintainFramerate) to false)
        rig.controller.end()
    }

    @Test
    fun `a link that stays degraded freezes the camera and every mesh link`() = runTest(UnconfinedTestDispatcher()) {
        val rig = Rig()
        rig.controller.begin(backgroundScope, wantsVideo = true)

        rig.tick(0.0, rttMs = 900.0)
        rig.tick(6.0, rttMs = 900.0)

        assertThat(rig.applied.last()).isEqualTo(CallVideoBudget.SURVIVAL_FLOOR to true)
        assertThat(rig.survival).containsExactly(true)
        rig.controller.end()
    }

    @Test
    fun `turning the camera off thaws at once`() = runTest(UnconfinedTestDispatcher()) {
        val rig = Rig()
        rig.controller.begin(backgroundScope, wantsVideo = true)
        rig.tick(0.0, rttMs = 900.0)
        rig.tick(6.0, rttMs = 900.0)

        rig.controller.setUserWantsVideo(false)

        assertThat(rig.applied.last().second).isFalse()
        assertThat(rig.survival).containsExactly(true, false).inOrder()
        rig.controller.end()
    }

    @Test
    fun `an audio call never freezes`() = runTest(UnconfinedTestDispatcher()) {
        val rig = Rig()
        rig.controller.begin(backgroundScope, wantsVideo = false)
        rig.tick(0.0, rttMs = 900.0)
        rig.tick(6.0, rttMs = 900.0)

        assertThat(rig.survival).isEmpty()
        rig.controller.end()
    }

    @Test
    fun `a low bandwidth estimate is ignored while the estimator warms up`() = runTest(UnconfinedTestDispatcher()) {
        val rig = Rig()
        rig.controller.begin(backgroundScope, wantsVideo = true)
        rig.mediaConnected(0.0)

        rig.tick(0.0, rttMs = 40.0, bweBps = FAIR_BWE_BPS)
        rig.tick(29.0, rttMs = 40.0, bweBps = FAIR_BWE_BPS)

        assertThat(rig.applied).isEmpty()
        rig.controller.end()
    }

    @Test
    fun `once warmed up a low bandwidth estimate caps the camera on a healthy link`() = runTest(UnconfinedTestDispatcher()) {
        val rig = Rig()
        rig.controller.begin(backgroundScope, wantsVideo = true)
        rig.mediaConnected(0.0)

        rig.tick(0.0, rttMs = 40.0)
        rig.tick(31.0, rttMs = 40.0, bweBps = FAIR_BWE_BPS)

        assertThat(rig.applied.single()).isEqualTo(FAIR_BUDGET to false)
        rig.controller.end()
    }

    @Test
    fun `with the camera off the bandwidth estimate is ignored`() = runTest(UnconfinedTestDispatcher()) {
        val rig = Rig()
        rig.controller.begin(backgroundScope, wantsVideo = false)
        rig.mediaConnected(0.0)

        rig.tick(0.0, rttMs = 40.0)
        rig.tick(31.0, rttMs = 40.0, bweBps = FAIR_BWE_BPS)

        assertThat(rig.applied).isEmpty()
        rig.controller.end()
    }

    @Test
    fun `a missing bandwidth estimate leaves the link heuristic alone`() = runTest(UnconfinedTestDispatcher()) {
        val rig = Rig()
        rig.controller.begin(backgroundScope, wantsVideo = true)
        rig.mediaConnected(0.0)

        rig.tick(0.0, rttMs = 40.0)
        rig.tick(31.0, rttMs = 40.0, bweBps = 0)

        assertThat(rig.applied).isEmpty()
        rig.controller.end()
    }

    @Test
    fun `a new call forgets the previous connection and warms up from its own`() = runTest(UnconfinedTestDispatcher()) {
        val rig = Rig()
        rig.controller.begin(backgroundScope, wantsVideo = true)
        rig.mediaConnected(0.0)
        rig.tick(31.0, rttMs = 40.0)

        rig.now = 40.0
        rig.controller.begin(backgroundScope, wantsVideo = true)
        rig.tick(80.0, rttMs = 40.0, bweBps = FAIR_BWE_BPS)
        assertThat(rig.applied).isEmpty()

        rig.mediaConnected(80.0)
        rig.tick(111.0, rttMs = 40.0, bweBps = FAIR_BWE_BPS)
        assertThat(rig.applied.single().first).isEqualTo(FAIR_BUDGET)
        rig.controller.end()
    }

    @Test
    fun `before the media connects a low bandwidth estimate is ignored however long it rings`() =
        runTest(UnconfinedTestDispatcher()) {
            val rig = Rig()
            rig.controller.begin(backgroundScope, wantsVideo = true)

            rig.tick(0.0, rttMs = 40.0)
            rig.tick(60.0, rttMs = 40.0, bweBps = FAIR_BWE_BPS)

            assertThat(rig.applied).isEmpty()
            rig.controller.end()
        }

    @Test
    fun `the warm-up counts from the connection, not from the ringing`() = runTest(UnconfinedTestDispatcher()) {
        val rig = Rig()
        rig.controller.begin(backgroundScope, wantsVideo = true)
        rig.mediaConnected(25.0)

        rig.tick(31.0, rttMs = 40.0, bweBps = FAIR_BWE_BPS)
        assertThat(rig.applied).isEmpty()

        rig.tick(56.0, rttMs = 40.0, bweBps = FAIR_BWE_BPS)
        assertThat(rig.applied.single()).isEqualTo(FAIR_BUDGET to false)
        rig.controller.end()
    }

    @Test
    fun `a reconnection warms the estimator up again`() = runTest(UnconfinedTestDispatcher()) {
        val rig = Rig()
        rig.controller.begin(backgroundScope, wantsVideo = true)
        rig.mediaConnected(0.0)
        rig.tick(31.0, rttMs = 40.0)

        rig.mediaConnected(100.0)
        rig.tick(110.0, rttMs = 40.0, bweBps = FAIR_BWE_BPS)
        assertThat(rig.applied).isEmpty()

        rig.tick(131.0, rttMs = 40.0, bweBps = FAIR_BWE_BPS)
        assertThat(rig.applied.single()).isEqualTo(FAIR_BUDGET to false)
        rig.controller.end()
    }

    @Test
    fun `a frozen camera thaws on a healthy link even while the estimate sits at the survival floor`() =
        runTest(UnconfinedTestDispatcher()) {
            val rig = Rig()
            rig.controller.begin(backgroundScope, wantsVideo = true)
            rig.mediaConnected(0.0)
            rig.tick(31.0, rttMs = 900.0)
            rig.tick(37.0, rttMs = 900.0)
            assertThat(rig.survival).containsExactly(true)

            listOf(40.0, 45.0, 50.0, 55.0).forEach { rig.tick(it, rttMs = 40.0, bweBps = FLOOR_BWE_BPS) }

            assertThat(rig.survival).containsExactly(true, false).inOrder()
            assertThat(rig.applied.last().second).isFalse()
            rig.controller.end()
        }

    @Test
    fun `a thawed camera is not frozen again by the estimate still capped at the floor`() =
        runTest(UnconfinedTestDispatcher()) {
            val rig = Rig()
            rig.controller.begin(backgroundScope, wantsVideo = true)
            rig.mediaConnected(0.0)
            rig.tick(31.0, rttMs = 900.0)
            rig.tick(37.0, rttMs = 900.0)
            listOf(40.0, 45.0, 50.0).forEach { rig.tick(it, rttMs = 40.0, bweBps = FLOOR_BWE_BPS) }
            assertThat(rig.survival).containsExactly(true, false).inOrder()

            listOf(55.0, 60.0, 65.0, 70.0, 75.0).forEach { rig.tick(it, rttMs = 40.0, bweBps = FLOOR_BWE_BPS) }

            assertThat(rig.survival).containsExactly(true, false).inOrder()
            assertThat(rig.applied.last().second).isFalse()
            rig.controller.end()
        }

    @Test
    fun `turning the camera on mid-call warms the estimator up again`() = runTest(UnconfinedTestDispatcher()) {
        val rig = Rig()
        rig.controller.begin(backgroundScope, wantsVideo = false)
        rig.mediaConnected(0.0)

        rig.now = 100.0
        rig.controller.setUserWantsVideo(true)
        rig.tick(110.0, rttMs = 40.0, bweBps = AUDIO_BWE_BPS)
        assertThat(rig.applied).isEmpty()

        rig.tick(131.0, rttMs = 40.0, bweBps = AUDIO_BWE_BPS)
        assertThat(rig.applied.single())
            .isEqualTo(CallVideoEncodingLadder.forLevel(VideoQualityLevel.CRITICAL, ThermalState.NOMINAL) to false)
        rig.controller.end()
    }

    @Test
    fun `turning the camera on before the media connects leaves the estimate ignored`() =
        runTest(UnconfinedTestDispatcher()) {
            val rig = Rig()
            rig.controller.begin(backgroundScope, wantsVideo = false)

            rig.now = 10.0
            rig.controller.setUserWantsVideo(true)
            rig.tick(60.0, rttMs = 40.0, bweBps = AUDIO_BWE_BPS)

            assertThat(rig.applied).isEmpty()
            rig.controller.end()
        }

    private companion object {
        const val FAIR_BWE_BPS = 600_000
        const val FLOOR_BWE_BPS = 140_000
        const val AUDIO_BWE_BPS = 64_000
        val FAIR_BUDGET = CallVideoEncodingLadder.forLevel(VideoQualityLevel.FAIR, ThermalState.NOMINAL)
    }
}
