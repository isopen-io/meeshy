package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Le bouton Bring de l'en-tête (#21523) : ce qu'il montre se lit d'une loi, jamais d'un `if` dans l'écran. */
class BringHeaderFaceTest {

    @Test
    fun `pret a envoyer, il est plein, eteint et touchable`() {
        val face = BringHeaderFace.of(ringing = false, exhausted = false, sending = false)
        assertThat(face).isEqualTo(BringHeaderFace(isOn = false, enabled = true, dimmed = false))
        assertThat(face.alpha).isEqualTo(1f)
    }

    @Test
    fun `quand ca sonne, la bascule est allumee et le toucher annule`() {
        val face = BringHeaderFace.of(ringing = true, exhausted = false, sending = false)
        assertThat(face.isOn).isTrue()
        assertThat(face.enabled).isTrue()
        assertThat(face.dimmed).isFalse()
    }

    @Test
    fun `pendant l'envoi, le bouton est inactif et le kit l'attenue lui-meme`() {
        val face = BringHeaderFace.of(ringing = false, exhausted = false, sending = true)
        assertThat(face.enabled).isFalse()
        assertThat(face.dimmed).isFalse()
    }

    @Test
    fun `quota epuise, il reste touchable pour dire le quota, mais attenue`() {
        val face = BringHeaderFace.of(ringing = false, exhausted = true, sending = false)
        assertThat(face.enabled).isTrue()
        assertThat(face.dimmed).isTrue()
        assertThat(face.alpha).isEqualTo(BringHeaderFace.DIMMED_ALPHA)
    }

    @Test
    fun `la sonnerie prime sur le quota epuise`() {
        val face = BringHeaderFace.of(ringing = true, exhausted = true, sending = false)
        assertThat(face.isOn).isTrue()
        assertThat(face.dimmed).isFalse()
    }
}
