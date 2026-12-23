package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class CallPictureInPicturePolicyTest {

    @Test
    fun `tout appel etabli peut se reduire, audio compris`() {
        assertThat(CallPictureInPicturePolicy.mayEnter(isEstablished = true, deviceSupportsPip = true)).isTrue()
    }

    @Test
    fun `un appel qui sonne encore ne se reduit pas`() {
        assertThat(CallPictureInPicturePolicy.mayEnter(isEstablished = false, deviceSupportsPip = true)).isFalse()
    }

    @Test
    fun `un appareil sans PiP ne l'offre pas`() {
        assertThat(CallPictureInPicturePolicy.mayEnter(isEstablished = true, deviceSupportsPip = false)).isFalse()
        assertThat(CallPictureInPicturePolicy.offersAction(true, true, deviceSupportsPip = false)).isFalse()
    }

    @Test
    fun `la fenetre montre le flux de l'autre quand il filme, sinon sa carte`() {
        assertThat(CallPictureInPicturePolicy.content(true, true)).isEqualTo(CallPictureInPictureContent.RemoteVideo)
        assertThat(CallPictureInPicturePolicy.content(true, false)).isEqualTo(CallPictureInPictureContent.Card)
        assertThat(CallPictureInPicturePolicy.content(false, true)).isEqualTo(CallPictureInPictureContent.Card)
    }

    @Test
    fun `le bouton de l'en-tete reste celui d'un appel video`() {
        assertThat(CallPictureInPicturePolicy.offersAction(true, true, true)).isTrue()
        assertThat(CallPictureInPicturePolicy.offersAction(false, true, true)).isFalse()
        assertThat(CallPictureInPicturePolicy.offersAction(true, false, true)).isFalse()
    }

    @Test
    fun `la fenetre est en portrait`() {
        assertThat(CallPictureInPicturePolicy.ASPECT_HEIGHT).isGreaterThan(CallPictureInPicturePolicy.ASPECT_WIDTH)
    }
}
