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
        var connected = true
        val applied = mutableListOf<Pair<CallVideoBudget, Boolean>>()
        val survival = mutableListOf<Boolean>()
        val controller = CallVideoEncodingController(
            ticks = ticks,
            thermal = { thermal },
            apply = { budget, frozen -> applied += budget to frozen },
            onSurvivalFloor = { survival += it },
            isConnected = { connected },
            nowSeconds = { now },
        )

        fun tick(atSeconds: Double, rttMs: Double, lossPercent: Double = 0.0, bweBps: Int = 0) {
            now = atSeconds
            ticks.tryEmit(CallQualityTick((atSeconds * 1000).toLong(), rttMs, lossPercent, 0.0, 0L, 0L, availableOutgoingBitrateBps = bweBps))
        }

        fun mediaConnected(atSeconds: Double) {
            now = atSeconds
            controller.mediaConnected()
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
    fun `a bandwidth estimate of 900 kbps after warm-up drops the encoder to the 480p tier`() = runTest(UnconfinedTestDispatcher()) {
        val rig = Rig()
        rig.controller.begin(backgroundScope, wantsVideo = true)
        rig.mediaConnected(0.0)

        rig.tick(35.0, rttMs = 40.0, bweBps = 900_000)

        assertThat(rig.applied.single().first).isEqualTo(CallVideoEncodingLadder.forLevel(VideoQualityLevel.FAIR, ThermalState.NOMINAL))
        rig.controller.end()
    }

    @Test
    fun `the bandwidth estimate is ignored during the first 30 seconds`() = runTest(UnconfinedTestDispatcher()) {
        val rig = Rig()
        rig.controller.begin(backgroundScope, wantsVideo = true)
        rig.mediaConnected(0.0)

        rig.tick(25.0, rttMs = 40.0, bweBps = 900_000)

        assertThat(rig.applied).isEmpty()
        rig.controller.end()
    }

    @Test
    fun `the bandwidth estimate is ignored while the camera is not sending`() = runTest(UnconfinedTestDispatcher()) {
        val rig = Rig()
        rig.controller.begin(backgroundScope, wantsVideo = false)
        rig.mediaConnected(0.0)

        rig.tick(35.0, rttMs = 40.0, bweBps = 900_000)

        assertThat(rig.applied).isEmpty()
        rig.controller.end()
    }

    @Test
    fun `the lower of the two sources wins, and a level changes at most once per 5 seconds`() = runTest(UnconfinedTestDispatcher()) {
        val rig = Rig()
        rig.controller.begin(backgroundScope, wantsVideo = true)
        rig.mediaConnected(0.0)

        rig.tick(35.0, rttMs = 40.0, bweBps = 900_000)
        rig.tick(37.0, rttMs = 40.0, bweBps = 3_000_000)
        assertThat(rig.applied).hasSize(1)

        rig.tick(41.0, rttMs = 40.0, bweBps = 3_000_000)
        assertThat(rig.applied).hasSize(2)
        assertThat(rig.applied.last().first).isEqualTo(CallVideoEncodingLadder.forLevel(VideoQualityLevel.EXCELLENT, ThermalState.NOMINAL))
        rig.controller.end()
    }

    @Test
    fun `the warm-up counts from the media connection, never from the ringing`() = runTest(UnconfinedTestDispatcher()) {
        val rig = Rig()
        rig.controller.begin(backgroundScope, wantsVideo = true)
        rig.mediaConnected(20.0)

        rig.tick(35.0, rttMs = 40.0, bweBps = 900_000)
        assertThat(rig.applied).isEmpty()

        rig.tick(51.0, rttMs = 40.0, bweBps = 900_000)
        assertThat(rig.applied.single().first).isEqualTo(CallVideoEncodingLadder.forLevel(VideoQualityLevel.FAIR, ThermalState.NOMINAL))
        rig.controller.end()
    }

    @Test
    fun `the bandwidth estimate is ignored until the media has connected`() = runTest(UnconfinedTestDispatcher()) {
        val rig = Rig()
        rig.controller.begin(backgroundScope, wantsVideo = true)

        rig.tick(60.0, rttMs = 40.0, bweBps = 900_000)

        assertThat(rig.applied).isEmpty()
        rig.controller.end()
    }

    @Test
    fun `a reconnection re-arms the warm-up, as iOS restarts its quality monitor`() = runTest(UnconfinedTestDispatcher()) {
        val rig = Rig()
        rig.controller.begin(backgroundScope, wantsVideo = true)
        rig.mediaConnected(0.0)
        rig.tick(35.0, rttMs = 40.0, bweBps = 900_000)
        assertThat(rig.applied).hasSize(1)

        rig.mediaConnected(40.0)
        rig.tick(46.0, rttMs = 40.0, bweBps = 900_000)

        assertThat(rig.applied).hasSize(2)
        assertThat(rig.applied.last().first).isEqualTo(CallVideoEncodingLadder.forLevel(VideoQualityLevel.EXCELLENT, ThermalState.NOMINAL))
        rig.controller.end()
    }

    @Test
    fun `a bandwidth-starved but healthy link never freezes over five minutes, and the tier stays bounded (#21044)`() = runTest(UnconfinedTestDispatcher()) {
        val rig = Rig()
        rig.controller.begin(backgroundScope, wantsVideo = true)
        rig.mediaConnected(0.0)

        (1..60).forEach { rig.tick(it * 5.0, rttMs = 40.0, bweBps = 200_000) }

        assertThat(rig.survival).isEmpty()
        assertThat(rig.applied.map { it.second }).doesNotContain(true)
        assertThat(rig.applied.last().first).isEqualTo(CallVideoEncodingLadder.forLevel(VideoQualityLevel.from(200_000), ThermalState.NOMINAL))
        rig.controller.end()
    }

    @Test
    fun `bad ticks received while reconnecting move the tier, as iOS adjustBitrate does, but never freeze (#21043)`() = runTest(UnconfinedTestDispatcher()) {
        val rig = Rig()
        rig.controller.begin(backgroundScope, wantsVideo = true)
        rig.connected = false

        rig.tick(0.0, rttMs = 900.0)
        rig.tick(6.0, rttMs = 900.0)
        rig.tick(30.0, rttMs = 900.0)

        assertThat(rig.survival).isEmpty()
        val degraded = CallVideoEncodingLadder.forLevel(VideoQualityLevel.from(rttMs = 900.0, packetLoss = 0.0), ThermalState.NOMINAL)
        assertThat(rig.applied).containsExactly(degraded to false)
        rig.controller.end()
    }

    @Test
    fun `good ticks received while reconnecting do not thaw, the recovery starts once connected (#21043)`() = runTest(UnconfinedTestDispatcher()) {
        val rig = Rig()
        rig.controller.begin(backgroundScope, wantsVideo = true)
        rig.tick(0.0, rttMs = 900.0)
        rig.tick(6.0, rttMs = 900.0)
        val appliedAtFreeze = rig.applied.size
        rig.connected = false

        rig.tick(12.0, rttMs = 40.0)
        rig.tick(24.0, rttMs = 40.0)

        assertThat(rig.survival).containsExactly(true)
        assertThat(rig.applied.drop(appliedAtFreeze)).containsExactly(CallVideoBudget.SURVIVAL_FLOOR to true)

        rig.connected = true
        rig.tick(30.0, rttMs = 40.0)
        assertThat(rig.survival).containsExactly(true)
        rig.tick(41.0, rttMs = 40.0)
        assertThat(rig.survival).containsExactly(true, false).inOrder()
        assertThat(rig.applied.last()).isEqualTo(CallVideoBudget.CAMERA to false)
        rig.controller.end()
    }

    @Test
    fun `releasing the survival thaws the camera at once and keeps the loop running`() = runTest(UnconfinedTestDispatcher()) {
        val rig = Rig()
        rig.controller.begin(backgroundScope, wantsVideo = true)
        rig.tick(0.0, rttMs = 900.0)
        rig.tick(6.0, rttMs = 900.0)

        rig.controller.releaseSurvival()

        assertThat(rig.applied.last().second).isFalse()
        assertThat(rig.survival).containsExactly(true, false).inOrder()
        rig.tick(12.0, rttMs = 900.0)
        rig.tick(18.0, rttMs = 900.0)
        assertThat(rig.survival).containsExactly(true, false, true).inOrder()
        rig.controller.end()
    }
}
