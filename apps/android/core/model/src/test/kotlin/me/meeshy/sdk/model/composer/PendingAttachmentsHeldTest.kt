package me.meeshy.sdk.model.composer

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class PendingAttachmentsHeldTest {

    private fun piece(id: String, held: HeldContent? = null) = PendingAttachment(
        id = id, type = PendingAttachmentType.IMAGE, fileName = null, mimeType = "image/jpeg", sizeBytes = 0L,
        phase = PendingAttachmentPhase.Preparing, held = held,
    )

    @Test
    fun `la zone tient une piece en memoire des qu'elle s'annonce, et plus une fois partie`() {
        assertThat(PendingAttachmentsState(listOf(piece("a"))).holdsInMemory).isFalse()
        assertThat(PendingAttachmentsState(listOf(piece("a"), piece("k", HeldContent()))).holdsInMemory).isTrue()
        assertThat(PendingAttachmentsState().holdsInMemory).isFalse()
    }
}
