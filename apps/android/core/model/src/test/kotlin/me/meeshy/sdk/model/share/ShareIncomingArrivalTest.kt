package me.meeshy.sdk.model.share

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #26812 — la bande montre les pièces d'une autre app avant leur copie, et les suit jusqu'à elle. */
class ShareIncomingArrivalTest {
    private fun piece(rank: Int, mime: String = "image/*", bytes: Long? = null) = ShareMedia(id = "incoming:$rank", mimeType = mime, bytes = bytes)

    private fun incoming(vararg pieces: ShareMedia, text: String? = "légende") = ShareSubject.Incoming(text, pieces.toList())

    private fun ids(subject: ShareSubject.Incoming) = subject.media.map { it.id }

    @Test
    fun `a piece that gets ready replaces what was announced without moving`() {
        val shown = incoming(piece(0), piece(1), piece(2))

        val after = shown.following(listOf(piece(0), piece(1, "image/jpeg", 12L), piece(2)))

        assertThat(ids(after)).containsExactly("incoming:0", "incoming:1", "incoming:2").inOrder()
        assertThat(after.media[1]).isEqualTo(piece(1, "image/jpeg", 12L))
        assertThat(after.text).isEqualTo("légende")
    }

    @Test
    fun `the order and the removals of the user survive an arrival`() {
        val shown = incoming(piece(0), piece(1), piece(2)).movingMedia("incoming:2", -1).removingMedia("incoming:0")

        val after = shown.following(listOf(piece(0, bytes = 1L), piece(1, bytes = 2L), piece(2, bytes = 3L)))

        assertThat(ids(after)).containsExactly("incoming:2", "incoming:1").inOrder()
        assertThat(after.media.map { it.bytes }).containsExactly(3L, 2L).inOrder()
    }

    @Test
    fun `a piece that failed leaves and the others stay, even when it was the last one`() {
        assertThat(ids(incoming(piece(0), piece(1)).following(listOf(piece(1))))).containsExactly("incoming:1")
        assertThat(ids(incoming(piece(0)).following(emptyList()))).isEmpty()
    }

    @Test
    fun `only the pieces still shown are counted as being prepared`() {
        val shown = incoming(piece(0), piece(2), piece(3))

        val count = shown.preparation(preparing = setOf("incoming:0", "incoming:1"))

        assertThat(count).isEqualTo(SharePreparation(ready = 2, total = 3))
        assertThat(count.isComplete).isFalse()
        assertThat(shown.preparation(preparing = emptySet()).isComplete).isTrue()
        assertThat(ShareSubject.Incoming("un texte seul", emptyList()).preparation(emptySet()).isComplete).isTrue()
    }

    @Test
    fun `the copied part moves by whole percents and never past the end`() {
        assertThat(SharePreparation.copiedPart(copied = 0L, announced = 1_000L)).isEqualTo(0f)
        assertThat(SharePreparation.copiedPart(copied = 379L, announced = 1_000L)).isEqualTo(0.37f)
        assertThat(SharePreparation.copiedPart(copied = 1_200L, announced = 1_000L)).isEqualTo(1f)
    }

    @Test
    fun `a source that announces no size has no known part`() {
        assertThat(SharePreparation.copiedPart(copied = 500L, announced = 0L)).isNull()
        assertThat(SharePreparation.copiedPart(copied = 500L, announced = -1L)).isNull()
    }
}
