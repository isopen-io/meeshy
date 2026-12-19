package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class MessageTextScaleTest {

    @Test
    fun `les sept paliers d'un message rendent les facteurs du contrat partage`() {
        assertThat(MessageTextScale.STEPS.map(MessageTextScale::factor))
            .containsExactly(0.8, 0.9, 1.0, 1.25, 1.5, 2.0, 2.5).inOrder()
    }

    @Test
    fun `un commentaire porte la moitie de l'ecart d'un message`() {
        assertThat(MessageTextScale.STEPS.map(MessageTextScale::commentFactor))
            .containsExactly(0.9, 0.95, 1.0, 1.125, 1.25, 1.5, 1.75).inOrder()
    }

    @Test
    fun `un palier hors bornes est ramene aux bornes`() {
        assertThat(MessageTextScale.factor(9)).isEqualTo(2.5)
        assertThat(MessageTextScale.commentFactor(-7)).isEqualTo(0.9)
    }

    @Test
    fun `le palier se lit dans les bits 20 a 22 et le code 7 reserve vaut le defaut`() {
        assertThat(MessageTextScale.stepOf(null)).isEqualTo(0)
        assertThat(MessageTextScale.stepOf(0)).isEqualTo(0)
        assertThat(MessageTextScale.stepOf(1 shl 20)).isEqualTo(-2)
        assertThat(MessageTextScale.stepOf(2 shl 20)).isEqualTo(-1)
        assertThat(MessageTextScale.stepOf(3 shl 20)).isEqualTo(1)
        assertThat(MessageTextScale.stepOf(6 shl 20)).isEqualTo(4)
        assertThat(MessageTextScale.stepOf(7 shl 20)).isEqualTo(0)
    }

    @Test
    fun `les autres effets ne touchent pas le palier`() {
        val glowAndBlur = (MessageEffectFlags.GLOW or MessageEffectFlags.BLURRED).toInt()
        assertThat(MessageTextScale.stepOf(glowAndBlur or (5 shl 20))).isEqualTo(3)
    }

    @Test
    fun `ecrire un palier garde les autres bits et se relit`() {
        val glow = MessageEffectFlags.GLOW.toInt()
        MessageTextScale.STEPS.forEach { step ->
            val flags = MessageTextScale.withStep(glow, step)
            assertThat(MessageTextScale.stepOf(flags)).isEqualTo(step)
            assertThat(flags and glow).isEqualTo(glow)
        }
        assertThat(MessageTextScale.withStep(glow or (6 shl 20), 0)).isEqualTo(glow)
    }

    @Test
    fun `le facteur d'un commentaire se lit directement de ses drapeaux`() {
        assertThat(MessageTextScale.commentFactorOf(6 shl 20)).isEqualTo(1.75)
        assertThat(MessageTextScale.commentFactorOf(null)).isEqualTo(1.0)
    }
}
