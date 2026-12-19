package me.meeshy.sdk.model.fullscreen

import com.google.common.truth.Truth.assertThat
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.sin
import kotlin.math.sqrt
import org.junit.Test

class FullscreenActionBounceTest {

    private fun displacement(kick: Float, response: Float, damping: Float, seconds: Double): Double {
        val omega = 2.0 * PI / response
        val damped = omega * sqrt(1.0 - damping * damping)
        return kick / damped * exp(-damping * omega * seconds) * sin(damped * seconds)
    }

    private fun summit(kick: Float, response: Float, damping: Float): Double =
        (0..2000).maxOf { displacement(kick, response, damping, it / 2000.0) }

    @Test
    fun `l'impulsion fait culminer le ressort franc au sommet du rebond`() {
        val kick = FullscreenActionBounce.kick(response = 0.5f, damping = 0.6f)

        assertThat(1.0 + summit(kick, 0.5f, 0.6f)).isWithin(0.002).of(FullscreenActionBounce.PEAK.toDouble())
    }

    @Test
    fun `le sommet reste celui du rebond d'origine`() {
        assertThat(FullscreenActionBounce.PEAK).isEqualTo(1.18f)
    }

    @Test
    fun `un ressort plus sec demande une impulsion plus forte pour le meme sommet`() {
        val soft = FullscreenActionBounce.kick(response = 0.5f, damping = 0.6f)
        val quick = FullscreenActionBounce.kick(response = 0.25f, damping = 0.6f)

        assertThat(quick).isGreaterThan(soft)
        assertThat(1.0 + summit(quick, 0.25f, 0.6f)).isWithin(0.002).of(FullscreenActionBounce.PEAK.toDouble())
    }

    @Test
    fun `un ressort sans oscillation ou sans duree ne recoit aucune impulsion`() {
        assertThat(FullscreenActionBounce.kick(response = 0.5f, damping = 1f)).isEqualTo(0f)
        assertThat(FullscreenActionBounce.kick(response = 0f, damping = 0.6f)).isEqualTo(0f)
    }
}
