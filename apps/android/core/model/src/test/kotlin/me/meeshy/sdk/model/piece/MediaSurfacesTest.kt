package me.meeshy.sdk.model.piece

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.PostMenuContext
import me.meeshy.sdk.model.PostMenuPolicy
import me.meeshy.sdk.model.exitOffer
import org.junit.Test

/** #25206 — un même média offre les mêmes gestes, dans le même ordre, quelle que soit la surface qui le montre. */
class MediaSurfacesTest {

    private val everywhere = ApiMessage(id = "m1", conversationId = "c1", senderId = "peer", content = "Bonjour").exitOffer()

    private fun rail(kernel: Boolean = true, isProtected: Boolean = false) = MediaPieceActionLaw.actions(
        MediaPieceOffers(react = true, reply = true, forward = true, imager = true, save = true, keepInKernel = kernel, postIt = true, share = true),
        isProtected,
    )

    private fun viewerMenu(kernel: Boolean = true) =
        MediaPieceActionLaw.overflow(MediaPieceOffers(save = true, keepInKernel = kernel, imager = true, share = true))

    private fun pieceMenu(kernel: Boolean = true, isProtected: Boolean = false) = MessagePieceTarget.actions(
        MessagePieceTarget.MenuContext(isProtected = isProtected, exits = everywhere, canDelete = true, offersKernel = kernel),
    ).mapNotNull { it.media }

    private fun postCard(kernel: Boolean = true) = PostMenuPolicy.entries(
        PostMenuContext(isAuthor = false, hasSaveableMedia = true, canKeepInKernel = kernel, imageable = true),
    ).mapNotNull { it.media }

    private fun assertSameOrder(name: String, surface: List<MediaPieceAction>, reference: List<MediaPieceAction>) {
        assertWithMessage("$name montre un geste que la table n'offre pas").that(reference).containsAtLeastElementsIn(surface)
        assertWithMessage(name).that(surface).containsExactlyElementsIn(reference.filter(surface::contains)).inOrder()
    }

    @Test
    fun `le menu d'une piece et le rail du plein ecran rangent leurs gestes pareil`() {
        assertThat(pieceMenu()).containsExactly(
            MediaPieceAction.REPLY, MediaPieceAction.FORWARD, MediaPieceAction.SAVE, MediaPieceAction.KEEP_IN_KERNEL,
        ).inOrder()
        assertSameOrder("menu d'une pièce", pieceMenu(), rail())
    }

    @Test
    fun `la carte d'un post et le menu du plein ecran rangent leurs gestes pareil`() {
        assertThat(postCard()).containsExactly(MediaPieceAction.SAVE, MediaPieceAction.KEEP_IN_KERNEL, MediaPieceAction.IMAGER).inOrder()
        assertSameOrder("carte d'un post", postCard(), viewerMenu())
    }

    @Test
    fun `Ajouter au Kernel suit Enregistrer sur chaque surface, et disparait de toutes sans Kernel`() {
        listOf(rail(), viewerMenu(), pieceMenu(), postCard()).forEach { surface ->
            assertThat(surface.indexOf(MediaPieceAction.KEEP_IN_KERNEL)).isEqualTo(surface.indexOf(MediaPieceAction.SAVE) + 1)
        }
        listOf(rail(kernel = false), viewerMenu(kernel = false), pieceMenu(kernel = false), postCard(kernel = false)).forEach { surface ->
            assertThat(surface).doesNotContain(MediaPieceAction.KEEP_IN_KERNEL)
        }
    }

    @Test
    fun `un media protege n'offre rien, ni dans le menu de sa piece ni en plein ecran`() {
        assertThat(rail(isProtected = true)).isEmpty()
        assertThat(pieceMenu(isProtected = true)).isEmpty()
    }

    @Test
    fun `le partage hors de Meeshy ne se montre en premier niveau sur aucun menu qui ouvre la feuille d'envoi`() {
        val withSheet = MediaPieceActionLaw.overflow(MediaPieceOffers(forward = true, save = true, share = true))

        listOf(rail(), pieceMenu(), postCard(), withSheet).forEach { assertThat(it).doesNotContain(MediaPieceAction.SHARE) }
        assertThat(viewerMenu()).contains(MediaPieceAction.SHARE)
    }
}
