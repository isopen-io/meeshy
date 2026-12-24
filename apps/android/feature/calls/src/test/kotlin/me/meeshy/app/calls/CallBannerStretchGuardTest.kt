package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import java.io.File
import org.junit.Test

/**
 * #24325 · iOS #24303 — les branchements de la bannière étirée que ses lois pures ne voient pas : l'écran d'appel grandit
 * sur le ressort d'iOS en remplissant le cadre, la carte lâchée revient sur le ressort ordinaire, et la vidéo de
 * l'appelant qui tapisse la carte est une `TextureView` (une `SurfaceView` percerait la fenêtre hors de la carte).
 */
class CallBannerStretchGuardTest {
    private val commentLine = Regex("""^\s*(//|\*|/\*)""")

    private fun calls(): File = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "src/main/kotlin/me/meeshy/app/calls") }
        .first { File(it, "CallGroupTile.kt").isFile }

    private fun code(name: String): String =
        File(calls(), name).readLines().filterNot { commentLine.containsMatchIn(it) }.joinToString("\n")

    @Test
    fun `the call screen grows on the iOS spring and its content fills the frame`() {
        val host = code("CallBannerHandoff.kt")

        assertThat(host).contains("progress.animateTo(1f, CallBannerReveal.expansion())")
        assertThat(host).contains("CallBannerReveal.shape(")
        assertThat(host).contains("scale(shape.scale, pivot = center)")
        assertThat(host).doesNotContain("tween(")
    }

    @Test
    fun `the released card comes back on the ordinary spring, from either side`() {
        val pull = code("CallBannerPull.kt")

        assertThat(pull).contains("CallInAppBannerRule.settlesBySpring(travelledDp, reduceMotion)")
        assertThat(pull).contains("MeeshyMotion.springDefault()")
    }

    @Test
    fun `the caller video lines the card through a texture, never a surface that pierces the window`() {
        val banner = code("IncomingCallBanner.kt")

        assertThat(banner).contains("callerBackdrop = callerBackdrop")
        assertThat(banner).contains("CallLiveFrameVideo(CallLiveFrameVideoSource(track, isMirrored = false)")
        assertThat(code("CallInAppBanner.kt")).contains("callerBackdrop?.let { BannerBackdrop(it) }")
    }

    @Test
    fun `the green button relays the card frame, and the relaying banner leaves at once (24402)`() {
        val host = code("IncomingCallBanner.kt")

        assertThat(host).contains("CallBannerAnswerMorph.arrival(")
        assertThat(host.indexOf("?.let(CallBannerAnswerHandoff::post)"))
            .isLessThan(host.indexOf("answerIncoming(viewModel, decision)"))
        assertThat(code("CallInAppBanner.kt")).contains("onAnswer = { actions.onAnswer(pull.origin()) }")
        assertThat(code("CallInAppBanner.kt")).contains("CallBannerAnswerMorph.bannerExit(")
    }
}
