package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #24402 — les vecteurs de `CallReducedFormTests` d'iOS (#24388) : la bannière décrochée devient la vignette. */
class CallBannerAnswerMorphTest {
    private val bannerCard = DockRect(x = 8f, y = 54f, width = 386f, height = 150f)
    private val vignette = DockRect(x = 300f, y = 100f, width = 90f, height = 160f)

    private fun arrival(
        frame: DockRect = bannerCard,
        answersInVideo: Boolean = true,
        reduceMotion: Boolean = false,
    ) = CallBannerAnswerMorph.arrival("c1", frame, 28f, answersInVideo, reduceMotion)

    @Test
    fun `answered in video, the banner hands its frame and radius to the vignette, for this call`() {
        assertThat(arrival()).isEqualTo(CallBannerArrival("c1", bannerCard, 28f))
    }

    @Test
    fun `nothing is handed in audio, without a measure, or when motion is reduced`() {
        assertThat(arrival(answersInVideo = false)).isNull()
        assertThat(arrival(frame = DockRect(0f, 0f, 0f, 0f))).isNull()
        assertThat(arrival(frame = DockRect(0f, 0f, 386f, 0f))).isNull()
        assertThat(arrival(reduceMotion = true)).isNull()
    }

    @Test
    fun `a relay serves only the call it was posted for`() {
        val posted = CallBannerArrival("c1", bannerCard, 28f)

        assertThat(CallBannerAnswerMorph.accepts(posted, "c1")).isEqualTo(posted)
        assertThat(CallBannerAnswerMorph.accepts(posted, "c2")).isNull()
        assertThat(CallBannerAnswerMorph.accepts(null, "c1")).isNull()
    }

    @Test
    fun `the frame is the banner at one, the vignette at zero, between in the middle, never beyond`() {
        assertThat(CallBannerAnswerMorph.frame(vignette, bannerCard, 1f)).isEqualTo(bannerCard)
        assertThat(CallBannerAnswerMorph.frame(vignette, bannerCard, 0f)).isEqualTo(vignette)
        val middle = CallBannerAnswerMorph.frame(vignette, bannerCard, 0.5f)
        assertThat(middle.width).isWithin(0.001f).of((vignette.width + bannerCard.width) / 2f)
        assertThat(middle.y).isWithin(0.001f).of((vignette.y + bannerCard.y) / 2f)
        assertThat(CallBannerAnswerMorph.frame(vignette, bannerCard, 1.4f)).isEqualTo(bannerCard)
        assertThat(CallBannerAnswerMorph.frame(vignette, bannerCard, -0.2f)).isEqualTo(vignette)
    }

    @Test
    fun `the radius goes from the card to the vignette`() {
        assertThat(CallBannerAnswerMorph.cornerRadius(18f, 28f, 1f)).isEqualTo(28f)
        assertThat(CallBannerAnswerMorph.cornerRadius(18f, 28f, 0f)).isEqualTo(18f)
        assertThat(CallBannerAnswerMorph.cornerRadius(18f, 28f, 0.5f)).isWithin(0.001f).of(23f)
    }

    @Test
    fun `the glass fades as the form becomes the vignette`() {
        assertThat(CallBannerAnswerMorph.veilOpacity(1f)).isEqualTo(1f)
        assertThat(CallBannerAnswerMorph.veilOpacity(0.25f)).isWithin(0.001f).of(0.25f)
        assertThat(CallBannerAnswerMorph.veilOpacity(0f)).isEqualTo(0f)
        assertThat(CallBannerAnswerMorph.veilOpacity(-1f)).isEqualTo(0f)
    }

    @Test
    fun `the relaying banner leaves at once, otherwise it slides, or fades when motion is reduced`() {
        assertThat(CallBannerAnswerMorph.bannerExit(handingOff = true, reduceMotion = false)).isEqualTo(CallBannerExit.HandOff)
        assertThat(CallBannerAnswerMorph.bannerExit(handingOff = false, reduceMotion = false)).isEqualTo(CallBannerExit.Slide)
        assertThat(CallBannerAnswerMorph.bannerExit(handingOff = false, reduceMotion = true)).isEqualTo(CallBannerExit.Fade)
        assertThat(CallBannerAnswerMorph.bannerExit(handingOff = true, reduceMotion = true)).isEqualTo(CallBannerExit.Fade)
    }

    @Test
    fun `an unclaimed relay lives as long as the morph, well under a second`() {
        assertThat(CallBannerAnswerMorph.DURATION_MILLIS).isGreaterThan(0L)
        assertThat(CallBannerAnswerMorph.DURATION_MILLIS).isLessThan(1_000L)
    }
}
