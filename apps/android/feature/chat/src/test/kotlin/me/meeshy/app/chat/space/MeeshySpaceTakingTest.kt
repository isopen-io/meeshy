package me.meeshy.app.chat.space

import com.google.common.truth.Truth.assertThat
import me.meeshy.app.chat.share.ShownCopies
import me.meeshy.app.chat.space.MeeshySpaceExit.KEEP
import me.meeshy.app.chat.space.MeeshySpaceExit.PUBLISH
import me.meeshy.app.chat.space.MeeshySpaceExit.SAVE
import me.meeshy.app.chat.space.MeeshySpaceExit.SEND
import me.meeshy.core.kernel.scenes.SceneMedia
import me.meeshy.core.kernel.scenes.SceneSections
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.model.composer.ShareableFile
import me.meeshy.sdk.model.mediahub.ConversationMediaKind
import org.junit.Test

/** La sélection de l'espace Meeshy en plein écran et ses quatre destinations (#24442), miroir de `MeeshySpaceTakingTests`. */
class MeeshySpaceTakingTest {

    private val erased = mutableListOf<String>()
    private val taking = MeeshySpaceTaking { erased += it.fileName }

    private fun item(name: String, mime: String) = MediaUploadItem(byteArrayOf(1), name, mime)

    private fun media(id: String, mime: String = "image/jpeg", copy: String = id) = MeeshySpacePiece(
        ShareableFile(id, "c1", "lea", "Léa", id, mime, "/f/$id", 1L, ConversationMediaKind.ofMime(mime), 5L),
        item(copy, mime),
        scene = null,
    )

    private fun scene(id: String, post: String = "p1", isCopy: Boolean? = false, mime: String = "image/jpeg"): MeeshySpacePiece {
        val media = SceneMedia(
            id, mime, "https://gate.test/f/$id.jpg",
            origin = SceneMedia.Origin(post, "STORY", "2026-12-02T12:00:00.000Z", 0, 1, isCopy, "Balade"),
        )
        val file = ShareableFile(id, "", null, null, id, mime, media.fileUrl, 1L, ConversationMediaKind.ofMime(mime), 5L)
        return MeeshySpacePiece(file, item(id, mime), MeeshySpaceScene.of(id, SceneSections.of(listOf(media))))
    }

    private fun exits(offersKernel: Boolean = true, keepsLinks: Boolean = true, hasGallery: Boolean = true) =
        taking.exits(offersKernel, keepsLinks, hasGallery)

    @Test
    fun `rien de choisi n'offre aucune destination`() {
        assertThat(exits()).isEmpty()
        taking.choose()
        assertThat(taking.isChoosing).isTrue()
        assertThat(exits()).isEmpty()
    }

    @Test
    fun `le premier toucher commence la sélection, numérotée dans l'ordre des touchers`() {
        taking.take(media("b"))
        taking.take(media("a"))
        assertThat(taking.isChoosing).isTrue()
        assertThat(taking.rank("attachment:b")).isEqualTo(1)
        assertThat(taking.rank("attachment:a")).isEqualTo(2)
        taking.remove("attachment:b")
        assertThat(taking.rank("attachment:a")).isEqualTo(1)
        assertThat(taking.rank("attachment:b")).isNull()
        assertThat(erased).containsExactly("b")
    }

    @Test
    fun `une photo d'une conversation offre les quatre destinations, dans l'ordre de l'iPhone`() {
        taking.take(media("a"))
        assertThat(exits()).containsExactly(SEND, PUBLISH, KEEP, SAVE).inOrder()
    }

    @Test
    fun `ma scène offre les quatre destinations, et le Kernel n'en garde que le lien`() {
        taking.take(scene("s"))
        assertThat(exits()).containsExactly(SEND, PUBLISH, KEEP, SAVE).inOrder()
        assertThat((taking.keep as MeeshySpaceKeep.Link).mark.id).isEqualTo("p1")
    }

    @Test
    fun `la copie de la story d'un autre n'offre qu'Envoyer et garder le lien`() {
        taking.take(scene("s", isCopy = true))
        assertThat(exits()).containsExactly(SEND, KEEP).inOrder()
        assertThat((taking.keep as MeeshySpaceKeep.Link).mark.name).isEmpty()
    }

    @Test
    fun `une passerelle qui ne dit pas si la scène est une copie n'offre pas davantage`() {
        taking.take(scene("s", isCopy = null))
        assertThat(exits()).containsExactly(SEND, KEEP).inOrder()
    }

    @Test
    fun `une copie parmi mes scènes retire Enregistrer à toute la sélection`() {
        taking.take(scene("s", isCopy = false))
        taking.take(scene("t", isCopy = true))
        assertThat(exits()).containsExactly(SEND, KEEP).inOrder()
    }

    @Test
    fun `une scène dont la publication n'est plus montrée ne peut que s'envoyer`() {
        val lost = scene("s")
        taking.take(MeeshySpacePiece(lost.file, lost.item, MeeshySpaceScene.of("s", emptyList())))
        assertThat(exits()).containsExactly(SEND)
    }

    @Test
    fun `plusieurs photos ne se publient pas ensemble`() {
        taking.take(media("a"))
        taking.take(media("b", "video/mp4"))
        assertThat(exits()).containsExactly(SEND, KEEP, SAVE).inOrder()
        assertThat((taking.keep as MeeshySpaceKeep.Files).pieces.map { it.key }).containsExactly("attachment:a", "attachment:b").inOrder()
    }

    @Test
    fun `un mélange de scènes et de médias, ou deux publications, ne se gardent pas d'un coup`() {
        taking.take(scene("s"))
        taking.take(media("a"))
        assertThat(taking.keep).isNull()
        assertThat(exits()).containsExactly(SEND, SAVE).inOrder()
        taking.cancel()
        taking.take(scene("s", "p1"))
        taking.take(scene("t", "p2"))
        assertThat(taking.keep).isNull()
        taking.cancel()
        taking.take(scene("s", "p1"))
        taking.take(scene("t", "p1"))
        assertThat((taking.keep as MeeshySpaceKeep.Link).mark.id).isEqualTo("p1")
    }

    @Test
    fun `un son se garde et s'enregistre seul, sans se publier ni aller à l'album`() {
        taking.take(media("a", "audio/mpeg"))
        assertThat(exits()).containsExactly(SEND, KEEP, SAVE).inOrder()
        assertThat(taking.pieces.single().fitsGallery).isFalse()
        taking.take(media("b"))
        assertThat(exits()).containsExactly(SEND, KEEP).inOrder()
    }

    @Test
    fun `sans album, une photo seule choisit où elle va et plusieurs ne s'enregistrent pas`() {
        taking.take(media("a"))
        assertThat(exits(hasGallery = false)).contains(SAVE)
        taking.take(media("b"))
        assertThat(exits(hasGallery = false)).doesNotContain(SAVE)
    }

    @Test
    fun `sans Kernel, ou sans lien gardé par la passerelle, Garder est absent`() {
        taking.take(media("a"))
        assertThat(exits(offersKernel = false)).doesNotContain(KEEP)
        assertThat(exits(keepsLinks = false)).contains(KEEP)
        taking.cancel()
        taking.take(scene("s"))
        assertThat(exits(keepsLinks = false)).doesNotContain(KEEP)
        assertThat(exits(offersKernel = false)).doesNotContain(KEEP)
    }

    @Test
    fun `annuler efface les copies et quitte la sélection`() {
        taking.take(media("a"))
        taking.take(media("b"))
        taking.cancel()
        assertThat(erased).containsExactly("a", "b")
        assertThat(taking.pieces).isEmpty()
        assertThat(taking.isChoosing).isFalse()
    }

    @Test
    fun `un média déjà choisi n'entre pas deux fois, sa seconde copie s'efface`() {
        taking.take(media("a"))
        taking.take(media("a", copy = "a-bis"))
        assertThat(taking.pieces).hasSize(1)
        assertThat(erased).containsExactly("a-bis")
    }

    @Test
    fun `une copie arrivée une fois l'écran fermé s'efface sans rouvrir la sélection`() {
        taking.close()
        taking.take(media("a"))
        assertThat(erased).containsExactly("a")
        assertThat(taking.pieces).isEmpty()
        assertThat(taking.isChoosing).isFalse()
    }

    @Test
    fun `la feuille d'envoi ouverte puis fermée n'efface rien de ce que le Kernel lit encore`() {
        val piece = media("a")
        val shown = ShownCopies()
        taking.take(piece)
        shown.show(taking.pieces.map { it.item }, taking.copies)
        shown.returnBorrowed()
        assertThat(taking.pieces).containsExactly(piece)

        taking.lend(piece)
        shown.returnAll()
        taking.close()
        assertThat(erased).isEmpty()

        taking.giveBack(piece)
        assertThat(erased).containsExactly("a")
    }

    @Test
    fun `une pièce que l'envoi lit encore s'efface à la fin de l'envoi, une seule fois`() {
        val shown = ShownCopies()
        taking.take(media("a"))
        taking.take(media("b"))
        shown.show(taking.pieces.map { it.item }, taking.copies)
        shown.startReading()
        shown.returnBorrowed()
        taking.remove("attachment:b")
        taking.close()
        shown.returnAll()
        assertThat(erased).isEmpty()

        shown.stopReading()
        assertThat(erased).containsExactly("a", "b")
    }

    @Test
    fun `une pièce que le Kernel lit encore s'efface quand il la rend`() {
        val piece = media("a")
        taking.take(piece)
        taking.lend(piece)
        taking.cancel()
        assertThat(erased).isEmpty()
        taking.giveBack(piece)
        assertThat(erased).containsExactly("a")
    }

    @Test
    fun `une pièce prêtée deux fois attend les deux retours, et rendue reste choisie`() {
        val piece = media("a")
        taking.take(piece)
        taking.lend(piece)
        taking.lend(piece)
        taking.giveBack(piece)
        assertThat(erased).isEmpty()
        taking.close()
        assertThat(erased).isEmpty()
        taking.giveBack(piece)
        assertThat(erased).containsExactly("a")
    }
}
