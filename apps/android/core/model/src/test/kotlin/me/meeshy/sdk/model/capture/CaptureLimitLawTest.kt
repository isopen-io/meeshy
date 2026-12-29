package me.meeshy.sdk.model.capture

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.media.CaptureLimitLaw
import me.meeshy.sdk.model.media.CaptureLimitTick
import me.meeshy.sdk.model.media.CaptureLimits
import org.junit.Test

class CaptureLimitLawTest {

    @Test
    fun `les plafonds sont ceux de la passerelle, une minute et quart de voix et cinq minutes de video filmee`() {
        assertThat(CaptureLimits.VOICE_RECORDING_MAX_SECONDS).isEqualTo(75.0)
        assertThat(CaptureLimits.CAPTURED_VIDEO_MAX_SECONDS).isEqualTo(300.0)
        assertThat(CaptureLimits.COUNTDOWN_SECONDS).isEqualTo(10.0)
    }

    @Test
    fun `le temps restant n'apparait que dans les dix dernieres secondes`() {
        val voice = CaptureLimits.VOICE_RECORDING_MAX_SECONDS
        assertThat(CaptureLimitLaw.remainingSeconds(64.9, voice)).isNull()
        assertThat(CaptureLimitLaw.remainingSeconds(65.0, voice)).isEqualTo(10)
        assertThat(CaptureLimitLaw.remainingSeconds(67.2, voice)).isEqualTo(8)
        assertThat(CaptureLimitLaw.remainingSeconds(74.95, voice)).isEqualTo(1)
        assertThat(CaptureLimitLaw.remainingSeconds(80.0, voice)).isEqualTo(0)
        assertThat(CaptureLimitLaw.remainingSeconds(292.0, CaptureLimits.CAPTURED_VIDEO_MAX_SECONDS)).isEqualTo(8)
        assertThat(CaptureLimitLaw.remainingSeconds(289.0, CaptureLimits.CAPTURED_VIDEO_MAX_SECONDS)).isNull()
    }

    @Test
    fun `la prise s'arrete au plafond, pas avant`() {
        assertThat(CaptureLimitLaw.reached(74.99, 75.0)).isFalse()
        assertThat(CaptureLimitLaw.reached(75.0, 75.0)).isTrue()
        assertThat(CaptureLimitLaw.reached(300.2, 300.0)).isTrue()
    }

    @Test
    fun `l'entree dans le compte a rebours se signale une seule fois`() {
        assertThat(CaptureLimitLaw.entersCountdown(64.9, 65.0, 75.0)).isTrue()
        assertThat(CaptureLimitLaw.entersCountdown(65.0, 65.1, 75.0)).isFalse()
        assertThat(CaptureLimitLaw.entersCountdown(60.0, 64.0, 75.0)).isFalse()
        assertThat(CaptureLimitLaw.entersCountdown(289.8, 290.1, 300.0)).isTrue()
    }

    @Test
    fun `un battement dit d'abord le compte a rebours une seule fois, puis l'arret au plafond`() {
        val voice = CaptureLimits.VOICE_RECORDING_MAX_SECONDS
        assertThat(CaptureLimitLaw.onTick(64.8, 64.9, voice)).isEqualTo(CaptureLimitTick.NONE)
        assertThat(CaptureLimitLaw.onTick(64.9, 65.0, voice)).isEqualTo(CaptureLimitTick.COUNTDOWN_ENTERED)
        assertThat(CaptureLimitLaw.onTick(65.0, 65.1, voice)).isEqualTo(CaptureLimitTick.NONE)
        assertThat(CaptureLimitLaw.onTick(74.9, 75.0, voice)).isEqualTo(CaptureLimitTick.LIMIT_REACHED)
        assertThat(CaptureLimitLaw.onTick(60.0, 76.0, voice)).isEqualTo(CaptureLimitTick.LIMIT_REACHED)
    }

    @Test
    fun `sans plafond, une prise de deux heures court librement`() {
        assertThat(CaptureLimitLaw.onTick(7199.0, 7200.0, null)).isEqualTo(CaptureLimitTick.NONE)
    }

    @Test
    fun `la part du plafond deja prise va de 0 a 1, et n'existe pas sans plafond`() {
        val voice = CaptureLimits.VOICE_RECORDING_MAX_SECONDS
        assertThat(CaptureLimitLaw.fraction(0.0, voice)).isEqualTo(0f)
        assertThat(CaptureLimitLaw.fraction(37.5, voice)).isEqualTo(0.5f)
        assertThat(CaptureLimitLaw.fraction(90.0, voice)).isEqualTo(1f)
        assertThat(CaptureLimitLaw.fraction(-1.0, voice)).isEqualTo(0f)
        assertThat(CaptureLimitLaw.fraction(30.0, null)).isNull()
        assertThat(CaptureLimitLaw.fraction(30.0, 0.0)).isNull()
    }
}
