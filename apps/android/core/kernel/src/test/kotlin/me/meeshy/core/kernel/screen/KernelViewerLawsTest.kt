package me.meeshy.core.kernel.screen

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Ce que la visionneuse montre de chaque type (#23873, iOS `KernelContentView`), et la lecture du clair depuis la mémoire. */
class KernelViewerLawsTest {

    @Test
    fun `chaque type s'ouvre dans sa vue, les autres n'ont pas d'apercu`() {
        assertThat(KernelViewerKind.of("image/heic")).isEqualTo(KernelViewerKind.PICTURE)
        assertThat(KernelViewerKind.of("text/plain")).isEqualTo(KernelViewerKind.TEXT)
        assertThat(KernelViewerKind.of("video/mp4")).isEqualTo(KernelViewerKind.VIDEO)
        assertThat(KernelViewerKind.of("audio/mp4")).isEqualTo(KernelViewerKind.SOUND)
        assertThat(KernelViewerKind.of("application/pdf")).isEqualTo(KernelViewerKind.DOCUMENT)
        assertThat(KernelViewerKind.of("Application/PDF")).isEqualTo(KernelViewerKind.DOCUMENT)
        assertThat(KernelViewerKind.of("application/zip")).isEqualTo(KernelViewerKind.NONE)
    }

    @Test
    fun `une fenetre du clair se copie la ou le lecteur la demande, et s'arrete a la fin`() {
        val plain = byteArrayOf(1, 2, 3, 4, 5)
        val into = ByteArray(4)

        assertThat(KernelMemoryWindow.copy(plain, position = 1, into = into, offset = 1, size = 2)).isEqualTo(2)
        assertThat(into).isEqualTo(byteArrayOf(0, 2, 3, 0))
        assertThat(KernelMemoryWindow.copy(plain, position = 3, into = into, offset = 0, size = 4)).isEqualTo(2)
        assertThat(into).isEqualTo(byteArrayOf(4, 5, 3, 0))
        assertThat(KernelMemoryWindow.copy(plain, position = 5, into = into, offset = 0, size = 4)).isEqualTo(0)
        assertThat(KernelMemoryWindow.copy(plain, position = Long.MAX_VALUE, into = into, offset = 0, size = 4)).isEqualTo(0)
        assertThat(KernelMemoryWindow.copy(plain, position = -1, into = into, offset = 0, size = 4)).isEqualTo(0)
    }

    @Test
    fun `une page tient la largeur de l'ecran sans depasser le plafond`() {
        assertThat(KernelPageSize.of(pageWidth = 595, pageHeight = 842, width = 1080, maxEdge = 2_048)).isEqualTo(KernelPageSize(1080, 1528))
        assertThat(KernelPageSize.of(pageWidth = 100, pageHeight = 1_000, width = 1080, maxEdge = 2_000)).isEqualTo(KernelPageSize(200, 2_000))
        assertThat(KernelPageSize.of(pageWidth = 0, pageHeight = 842, width = 1080, maxEdge = 2_048)).isNull()
    }
}
