package me.meeshy.sdk.model.chat

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ThreadSettleCurveTest {

    private val steps = (0..100).map { it / 100f }

    @Test
    fun `la pose dure 420 ms comme sur iOS et le web`() {
        assertThat(ThreadSettleCurve.DURATION_MILLIS).isEqualTo(420)
    }

    @Test
    fun `la courbe part de zero et finit a un`() {
        assertThat(ThreadSettleCurve.eased(0f)).isWithin(0.001f).of(0f)
        assertThat(ThreadSettleCurve.eased(1f)).isWithin(0.001f).of(1f)
    }

    @Test
    fun `la courbe ne rebondit jamais et ne recule jamais`() {
        val values = steps.map(ThreadSettleCurve::eased)
        values.forEach { assertThat(it).isAtMost(1f) }
        values.zipWithNext().forEach { (a, b) -> assertThat(b).isAtLeast(a - 0.0005f) }
    }

    @Test
    fun `la courbe est celle de cubic-bezier 0,22 1 0,36 1`() {
        assertThat(ThreadSettleCurve.eased(0.25f)).isWithin(0.01f).of(0.765f)
        assertThat(ThreadSettleCurve.eased(0.5f)).isWithin(0.01f).of(0.961f)
    }

    @Test
    fun `une fraction hors bornes est ramenee dans la course`() {
        assertThat(ThreadSettleCurve.eased(-1f)).isEqualTo(0f)
        assertThat(ThreadSettleCurve.eased(2f)).isEqualTo(1f)
        assertThat(ThreadSettleCurve.eased(Float.NaN)).isEqualTo(1f)
    }

    @Test
    fun `l'opacite se revele sur les 40 premiers pour cent`() {
        assertThat(ThreadSettleCurve.reveal(0f)).isEqualTo(0f)
        assertThat(ThreadSettleCurve.reveal(0.2f)).isWithin(0.001f).of(0.5f)
        assertThat(ThreadSettleCurve.reveal(0.4f)).isWithin(0.001f).of(1f)
        assertThat(ThreadSettleCurve.reveal(0.9f)).isEqualTo(1f)
    }

    @Test
    fun `ce qui part s'efface sur les 40 premiers pour cent`() {
        assertThat(ThreadSettleCurve.leave(0f)).isEqualTo(1f)
        assertThat(ThreadSettleCurve.leave(0.2f)).isWithin(0.001f).of(0.5f)
        assertThat(ThreadSettleCurve.leave(0.4f)).isWithin(0.001f).of(0f)
        assertThat(ThreadSettleCurve.leave(1f)).isEqualTo(0f)
    }

    @Test
    fun `ce qui parait attend les 40 derniers pour cent`() {
        assertThat(ThreadSettleCurve.appear(0f)).isEqualTo(0f)
        assertThat(ThreadSettleCurve.appear(0.6f)).isWithin(0.001f).of(0f)
        assertThat(ThreadSettleCurve.appear(0.8f)).isWithin(0.001f).of(0.5f)
        assertThat(ThreadSettleCurve.appear(1f)).isWithin(0.001f).of(1f)
    }

    @Test
    fun `les deux fondus d'une teleportation ne se recouvrent jamais`() {
        steps.forEach { f ->
            assertThat(ThreadSettleCurve.leave(f) * ThreadSettleCurve.appear(f)).isEqualTo(0f)
        }
        assertThat(ThreadSettleCurve.LEAVE_MILLIS).isEqualTo(168)
        assertThat(ThreadSettleCurve.APPEAR_DELAY_MILLIS).isEqualTo(252)
        assertThat(ThreadSettleCurve.APPEAR_MILLIS).isEqualTo(168)
    }
}
