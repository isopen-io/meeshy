package me.meeshy.sdk.model.piece

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.MessageExitOffer
import me.meeshy.sdk.model.fullscreen.AudioFullscreenOffer
import me.meeshy.sdk.model.piece.MediaPieceAction.FORWARD
import me.meeshy.sdk.model.piece.MediaPieceAction.IMAGER
import me.meeshy.sdk.model.piece.MediaPieceAction.KEEP_IN_KERNEL
import me.meeshy.sdk.model.piece.MediaPieceAction.POST_IT
import me.meeshy.sdk.model.piece.MediaPieceAction.REACT
import me.meeshy.sdk.model.piece.MediaPieceAction.REPLY
import me.meeshy.sdk.model.piece.MediaPieceAction.SAVE
import me.meeshy.sdk.model.piece.MediaPieceAction.SHARE
import org.junit.Test

/** La liste unique des actions d'un média (#25206, #25188) : son ordre est celui d'iOS, une action fermée n'y est pas. */
class MediaPieceActionLawTest {

    private val everything = MediaPieceOffers(
        react = true, reply = true, forward = true, imager = true, save = true, keepInKernel = true, postIt = true, share = true,
    )

    @Test
    fun `l'ordre est celui d'iOS - Reagir, Repondre, Transferer, Imager, Enregistrer, Kernel, Post it`() {
        assertThat(MediaPieceActionLaw.actions(everything))
            .containsExactly(REACT, REPLY, FORWARD, IMAGER, SAVE, KEEP_IN_KERNEL, POST_IT).inOrder()
    }

    @Test
    fun `une piece protegee n'offre aucune action, nulle part`() {
        assertThat(MediaPieceActionLaw.actions(everything, isProtected = true)).isEmpty()
        assertThat(MediaPieceActionLaw.overflow(everything, isProtected = true)).isEmpty()
    }

    @Test
    fun `une action fermee est absente, jamais grisee`() {
        val partial = MediaPieceOffers(save = true, postIt = true)
        assertThat(MediaPieceActionLaw.actions(partial)).containsExactly(SAVE, POST_IT).inOrder()
        assertThat(MediaPieceActionLaw.actions(MediaPieceOffers())).isEmpty()
    }

    @Test
    fun `le Kernel s'offre des que l'hote a une adresse en clair, meme sans Enregistrer`() {
        assertThat(MediaPieceActionLaw.actions(MediaPieceOffers(keepInKernel = true))).containsExactly(KEEP_IN_KERNEL)
        assertThat(MediaPieceActionLaw.actions(everything.copy(keepInKernel = false))).doesNotContain(KEEP_IN_KERNEL)
    }

    @Test
    fun `le menu suit l'ordre d'iOS - Enregistrer, Kernel, Imager, Transferer`() {
        assertThat(MediaPieceActionLaw.overflow(everything))
            .containsExactly(SAVE, KEEP_IN_KERNEL, IMAGER, FORWARD).inOrder()
    }

    @Test
    fun `Partager n'est a l'ecran que la ou aucune feuille d'envoi ne le porte`() {
        assertThat(MediaPieceActionLaw.overflow(everything)).doesNotContain(SHARE)
        assertThat(MediaPieceActionLaw.overflow(everything.copy(forward = false)))
            .containsExactly(SAVE, KEEP_IN_KERNEL, IMAGER, SHARE).inOrder()
        assertThat(MediaPieceActionLaw.actions(everything.copy(forward = false))).doesNotContain(SHARE)
    }

    @Test
    fun `ce qu'une surface sans fil offre reste entier - enregistrer, garder, partager`() {
        val watchOnly = AudioFullscreenOffer.None.pieceOffers(save = true, keepInKernel = true, share = true)
        assertThat(MediaPieceActionLaw.actions(watchOnly)).containsExactly(SAVE, KEEP_IN_KERNEL).inOrder()
        assertThat(MediaPieceActionLaw.overflow(watchOnly)).containsExactly(SAVE, KEEP_IN_KERNEL, SHARE).inOrder()
    }

    @Test
    fun `le verdict du plein ecran se projette sans rien ajouter`() {
        val offer = AudioFullscreenOffer(react = true, reply = false, forward = true, compose = true, imager = false)
        assertThat(offer.pieceOffers())
            .isEqualTo(MediaPieceOffers(react = true, forward = true, postIt = true))
        assertThat(offer.actions).containsExactly(REACT, FORWARD, POST_IT).inOrder()
    }

    @Test
    fun `le menu d'une piece de la bulle ordonne ses actes comme le plein ecran`() {
        val menu = MessagePieceTarget.actions(
            MessagePieceTarget.MenuContext(
                isProtected = false, exits = MessageExitOffer.Unrestricted, canDelete = true, canCopy = false, offersKernel = true,
            ),
        )
        val shared = menu.mapNotNull { it.media }
        val rail = MediaPieceActionLaw.actions(everything).filter { it in shared }

        assertThat(shared).containsExactly(REPLY, FORWARD, SAVE, KEEP_IN_KERNEL).inOrder()
        assertThat(shared).isEqualTo(rail)
    }
}
