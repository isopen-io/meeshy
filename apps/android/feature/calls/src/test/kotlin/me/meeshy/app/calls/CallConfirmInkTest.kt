package me.meeshy.app.calls

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.call.IncomingCallAction
import me.meeshy.sdk.model.call.IncomingCallLayout
import me.meeshy.ui.theme.MeeshyPalette
import org.junit.Test
import java.io.File

/**
 * #25625 — l'encre posée sur le vert « confirmer » (Répondre, Réessayer, Laisser un message, Répondre de la bannière
 * et de l'appel en attente) est FONCÉE : indigo950, la tenue `confirm` du web (D-267) et iOS
 * `CallBannerContrast.glyphInk(onSolid:)`. Le blanc n'y tient que 1,92:1, sous le plancher K02 `contrast.glyphMin` = 3.
 */
class CallConfirmInkTest {

    private fun contrast(a: Color, b: Color): Float {
        val (hi, lo) = listOf(a.luminance(), b.luminance()).sortedDescending()
        return (hi + 0.05f) / (lo + 0.05f)
    }

    @Test
    fun `l'encre sur le vert confirmer est indigo950`() {
        assertThat(CallPalette.inkOn(CallPalette.Accept)).isEqualTo(MeeshyPalette.Indigo950)
    }

    @Test
    fun `l'encre sur le vert tient le plancher de glyphe du kit, le blanc non`() {
        assertThat(contrast(CallPalette.inkOn(CallPalette.Accept), CallPalette.Accept)).isAtLeast(3f)
        assertThat(contrast(Color.White, CallPalette.Accept)).isLessThan(3f)
    }

    @Test
    fun `le rouge de Refuser garde son encre blanche`() {
        assertThat(CallPalette.inkOn(CallPalette.Decline)).isEqualTo(CallPalette.Ink)
    }

    @Test
    fun `Repondre pose un glyphe fonce sur son verre vert`() {
        val look = IncomingChoiceLooks.of(IncomingCallAction.Accept, acceptsVideo = true, layout = IncomingCallLayout.VideoPreview)

        assertThat(look.glyph).isEqualTo(MeeshyPalette.Indigo950)
    }

    @Test
    fun `les autres surfaces vertes de l'appel tirent leur encre de leur fond`() {
        val calls = generateSequence(File("").absoluteFile) { it.parentFile }
            .map { File(it, "src/main/kotlin/me/meeshy/app/calls") }
            .first { File(it, "CallPalette.kt").isFile }
        listOf("CallVoicemailOfferUi.kt", "CallInAppBanner.kt", "CallWaitingBanner.kt").forEach { name ->
            assertThat(File(calls, name).readText()).contains("CallPalette.inkOn(")
        }
    }
}
