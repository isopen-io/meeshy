package me.meeshy.sdk.model.composer

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Une pièce tenue en mémoire s'efface avec sa vignette (#26549), sans rien retirer à ce qui la dessine encore. */
class HeldContentTest {

    @Test
    fun `la vignette s'efface avec la piece`() {
        val held = HeldContent(byteArrayOf(1, 2, 3))
        held.fill(byteArrayOf(4, 5, 6))
        assertThat(held.readThumbnail { it.toList() }).containsExactly(1.toByte(), 2.toByte(), 3.toByte()).inOrder()

        held.wipe()

        assertThat(held.bytes).isNull()
        assertThat(held.readThumbnail { it.toList() }).isNull()
    }

    @Test
    fun `effacer la piece laisse intacte la vignette que le Kernel montre encore`() {
        val shownByTheKernel = byteArrayOf(1, 2, 3)

        HeldContent(shownByTheKernel).wipe()

        assertThat(shownByTheKernel).isEqualTo(byteArrayOf(1, 2, 3))
    }

    @Test
    fun `un dessin commence avant l'effacement finit sur la vignette entiere, puis sa copie s'efface`() {
        val held = HeldContent(byteArrayOf(1, 2, 3))
        var lent: ByteArray? = null

        val drawn = held.readThumbnail { copy ->
            lent = copy
            held.wipe()
            copy.toList()
        }

        assertThat(drawn).containsExactly(1.toByte(), 2.toByte(), 3.toByte()).inOrder()
        assertThat(lent).isEqualTo(ByteArray(3))
    }

    @Test
    fun `une tuile qui s'en va garde son visage une fois la piece effacee`() {
        val held = HeldContent(byteArrayOf(1))
        val item = PendingAttachment(
            id = "k", type = PendingAttachmentType.IMAGE, fileName = "a.jpg", mimeType = "image/jpeg", sizeBytes = 1L,
            phase = PendingAttachmentPhase.Ready, held = held,
        )

        held.wipe()

        assertThat(AttachmentTilePresentation.of(item).face).isEqualTo(TileFace.Held)
        assertThat(HeldContent().hasThumbnail).isFalse()
    }
}
