package me.meeshy.sdk.model.fullscreen

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.fullscreen.MediaGalleryAction.FORWARD
import me.meeshy.sdk.model.fullscreen.MediaGalleryAction.IMAGER
import me.meeshy.sdk.model.fullscreen.MediaGalleryAction.KEEP_IN_KERNEL
import me.meeshy.sdk.model.fullscreen.MediaGalleryAction.REACT
import me.meeshy.sdk.model.fullscreen.MediaGalleryAction.REPLY
import me.meeshy.sdk.model.fullscreen.MediaGalleryAction.SAVE
import me.meeshy.sdk.model.fullscreen.MediaGalleryAction.SHARE
import org.junit.Test

class MediaGalleryActionsTest {

    private fun everything() = AudioFullscreenOffer(react = true, reply = true, forward = true, compose = true, imager = true)

    @Test
    fun `le rail suit l'ordre d'iOS - Reagir, Repondre, Enregistrer, Transferer, Imager`() {
        assertThat(MediaGalleryActions.rail(everything(), canSave = true))
            .containsExactly(REACT, REPLY, SAVE, FORWARD, IMAGER).inOrder()
    }

    @Test
    fun `le menu suit l'ordre d'iOS - Enregistrer, Imager, Transferer, Partager`() {
        assertThat(MediaGalleryActions.menu(everything(), canSave = true, canShare = true))
            .containsExactly(SAVE, IMAGER, FORWARD, SHARE).inOrder()
    }

    @Test
    fun `creer avec ce media n'a pas de route en plein ecran image`() {
        val composeOnly = AudioFullscreenOffer(react = false, reply = false, forward = false, compose = true)
        assertThat(MediaGalleryActions.rail(composeOnly, canSave = false)).isEmpty()
        assertThat(MediaGalleryActions.menu(composeOnly, canSave = false, canShare = false)).isEmpty()
    }

    @Test
    fun `sans hote d'actions, seul ce qui sort de Meeshy reste`() {
        assertThat(MediaGalleryActions.rail(AudioFullscreenOffer.None, canSave = true)).containsExactly(SAVE)
        assertThat(MediaGalleryActions.menu(AudioFullscreenOffer.None, canSave = true, canShare = true))
            .containsExactly(SAVE, SHARE).inOrder()
    }

    @Test
    fun `chaque action n'apparait que si son verdict l'offre`() {
        val partial = AudioFullscreenOffer(react = true, reply = false, forward = true, compose = false, imager = false)
        assertThat(MediaGalleryActions.rail(partial, canSave = false)).containsExactly(REACT, FORWARD).inOrder()
        assertThat(MediaGalleryActions.menu(partial, canSave = false, canShare = true)).containsExactly(FORWARD, SHARE).inOrder()
    }

    @Test
    fun `ajouter au Kernel suit Enregistrer dans le menu, comme iOS, et jamais sur le rail`() {
        assertThat(MediaGalleryActions.menu(everything(), canSave = true, canShare = true, canKeep = true))
            .containsExactly(SAVE, KEEP_IN_KERNEL, IMAGER, FORWARD, SHARE).inOrder()
        assertThat(MediaGalleryActions.rail(everything(), canSave = true)).doesNotContain(KEEP_IN_KERNEL)
    }

    @Test
    fun `ajouter au Kernel n'existe que si l'hote le permet, meme sans Enregistrer`() {
        assertThat(MediaGalleryActions.menu(everything(), canSave = true, canShare = true)).doesNotContain(KEEP_IN_KERNEL)
        assertThat(MediaGalleryActions.menu(AudioFullscreenOffer.None, canSave = false, canShare = false, canKeep = true))
            .containsExactly(KEEP_IN_KERNEL)
    }

    @Test
    fun `une piece protegee n'a ni rail ni menu`() {
        assertThat(MediaGalleryActions.rail(AudioFullscreenOffer.None, canSave = false)).isEmpty()
        assertThat(MediaGalleryActions.menu(AudioFullscreenOffer.None, canSave = false, canShare = false)).isEmpty()
    }
}
