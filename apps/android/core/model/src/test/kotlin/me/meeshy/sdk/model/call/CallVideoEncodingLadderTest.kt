package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.call.screenshare.VideoDegradation
import org.junit.Test

/** L'échelle de l'émetteur vidéo, miroir de iOS `adjustBitrate` + `applyVideoQuality` + la survie vidéo (#13767). */
class CallVideoEncodingLadderTest {

    private fun CallVideoEncodingLadder.at(
        seconds: Double,
        sample: VideoQualityLevel,
        thermal: ThermalState = ThermalState.NOMINAL,
        wantsVideo: Boolean = true,
    ) = recording(sample, thermal, seconds, wantsVideo)

    @Test
    fun `the camera starts at the full 720p30 budget`() {
        assertThat(CallVideoEncodingLadder().budget).isEqualTo(CallVideoBudget.CAMERA)
    }

    @Test
    fun `a new tier rewrites the encoder, a steady one does not`() {
        val fair = CallVideoEncodingLadder().at(0.0, VideoQualityLevel.FAIR)
        assertThat(fair.reapply).isTrue()
        assertThat(fair.ladder.budget).isEqualTo(CallVideoBudget(800_000, 20, 1.5, VideoDegradation.MaintainFramerate))

        val steady = fair.ladder.at(5.0, VideoQualityLevel.FAIR)
        assertThat(steady.reapply).isFalse()
    }

    @Test
    fun `a tier changes at most once every five seconds`() {
        val fair = CallVideoEncodingLadder().at(0.0, VideoQualityLevel.FAIR).ladder
        val tooSoon = fair.at(4.0, VideoQualityLevel.GOOD)
        assertThat(tooSoon.reapply).isFalse()
        assertThat(tooSoon.ladder.level).isEqualTo(VideoQualityLevel.FAIR)

        val later = tooSoon.ladder.at(5.0, VideoQualityLevel.GOOD)
        assertThat(later.reapply).isTrue()
        assertThat(later.ladder.budget.maxBitrateBps).isEqualTo(1_500_000)
    }

    @Test
    fun `a thermal transition rewrites the encoder on a steady tier`() {
        val hot = CallVideoEncodingLadder().at(0.0, VideoQualityLevel.EXCELLENT, ThermalState.SERIOUS)
        assertThat(hot.reapply).isTrue()
        assertThat(hot.ladder.budget).isEqualTo(CallVideoBudget(1_250_000, 24, 1.5, VideoDegradation.MaintainFramerate))
    }

    @Test
    fun `a link that stays degraded freezes the video, and a recovered one thaws it at the current tier`() {
        var ladder = CallVideoEncodingLadder()
        ladder = ladder.at(0.0, VideoQualityLevel.POOR).ladder
        val frozen = ladder.at(6.0, VideoQualityLevel.POOR)
        assertThat(frozen.frozenChanged).isTrue()
        assertThat(frozen.ladder.budget).isEqualTo(CallVideoBudget.SURVIVAL_FLOOR)

        ladder = frozen.ladder.at(11.0, VideoQualityLevel.GOOD).ladder
        val thawed = ladder.at(21.0, VideoQualityLevel.GOOD)
        assertThat(thawed.frozenChanged).isTrue()
        assertThat(thawed.reapply).isTrue()
        assertThat(thawed.ladder.budget.maxBitrateBps).isEqualTo(1_500_000)
    }

    @Test
    fun `the camera turned off by the user thaws a frozen video`() {
        var ladder = CallVideoEncodingLadder().at(0.0, VideoQualityLevel.CRITICAL).ladder
        ladder = ladder.at(6.0, VideoQualityLevel.CRITICAL).ladder
        assertThat(ladder.isFrozen).isTrue()

        val off = ladder.at(7.0, VideoQualityLevel.CRITICAL, wantsVideo = false)
        assertThat(off.frozenChanged).isTrue()
        assertThat(off.ladder.isFrozen).isFalse()
    }

    @Test
    fun `a bandwidth-bounded tier on a healthy link never freezes the video, and still bounds the encoder (#21044)`() {
        val bandwidthBound = VideoQualityLevel.from(availableOutgoingBitrateBps = 200_000)
        val healthy = VideoQualityLevel.from(rttMs = 40.0, packetLoss = 0.0)
        var ladder = CallVideoEncodingLadder()
        var froze = false
        (0..60).map { it * 5.0 }.forEach { seconds ->
            val step = ladder.recording(bandwidthBound, ThermalState.NOMINAL, seconds, userWantsVideo = true, survivalSample = healthy)
            froze = froze || step.ladder.isFrozen
            ladder = step.ladder
        }
        assertThat(froze).isFalse()
        assertThat(ladder.budget).isEqualTo(CallVideoEncodingLadder.forLevel(bandwidthBound, ThermalState.NOMINAL))
    }

    @Test
    fun `a degraded heuristic still freezes the video whatever the bandwidth estimate says (#21044)`() {
        val ladder = CallVideoEncodingLadder()
            .recording(VideoQualityLevel.EXCELLENT, ThermalState.NOMINAL, 0.0, userWantsVideo = true, survivalSample = VideoQualityLevel.POOR)
            .ladder
        val frozen = ladder.recording(VideoQualityLevel.EXCELLENT, ThermalState.NOMINAL, 6.0, userWantsVideo = true, survivalSample = VideoQualityLevel.POOR)
        assertThat(frozen.frozenChanged).isTrue()
        assertThat(frozen.ladder.budget).isEqualTo(CallVideoBudget.SURVIVAL_FLOOR)
    }

    @Test
    fun `a tick without survival sample still moves the tier but neither opens nor closes a freeze (#21043)`() {
        val held = CallVideoEncodingLadder()
            .recording(VideoQualityLevel.POOR, ThermalState.NOMINAL, 0.0, userWantsVideo = true, survivalSample = null)
            .ladder
            .recording(VideoQualityLevel.POOR, ThermalState.NOMINAL, 6.0, userWantsVideo = true, survivalSample = null)
        assertThat(held.ladder.level).isEqualTo(VideoQualityLevel.POOR)
        assertThat(held.ladder.isFrozen).isFalse()
        assertThat(held.ladder.survival).isEqualTo(VideoSurvivalState.INITIAL)

        val frozen = CallVideoEncodingLadder().at(0.0, VideoQualityLevel.POOR).ladder.at(6.0, VideoQualityLevel.POOR).ladder
        val kept = frozen.recording(VideoQualityLevel.GOOD, ThermalState.NOMINAL, 30.0, userWantsVideo = true, survivalSample = null)
        assertThat(kept.frozenChanged).isFalse()
        assertThat(kept.ladder.survival).isEqualTo(frozen.survival)
        assertThat(kept.ladder.level).isEqualTo(VideoQualityLevel.GOOD)
        assertThat(kept.ladder.budget).isEqualTo(CallVideoBudget.SURVIVAL_FLOOR)
    }
}
