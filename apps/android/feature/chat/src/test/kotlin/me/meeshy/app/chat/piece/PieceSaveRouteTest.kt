package me.meeshy.app.chat.piece

import org.junit.Assert.assertEquals
import org.junit.Test

class PieceSaveRouteTest {

    private fun page(url: String?, isVideo: Boolean = false, isProtected: Boolean = false) =
        PiecePage(attachmentId = "a1", url = url, ratio = 1f, isVideo = isVideo, isProtected = isProtected, alt = null)

    @Test
    fun `une photo s'enregistre dans la galerie, comme iOS dans Photos`() {
        assertEquals(PieceSaveRoute.Gallery("https://x/a1.jpg", isVideo = false), PieceSaveRoute.of(page("https://x/a1.jpg")))
    }

    @Test
    fun `une video s'enregistre aussi dans la galerie`() {
        assertEquals(PieceSaveRoute.Gallery("https://x/a1.mp4", isVideo = true), PieceSaveRoute.of(page("https://x/a1.mp4", isVideo = true)))
    }

    @Test
    fun `une piece protegee garde le telechargement du fichier`() {
        assertEquals(PieceSaveRoute.Download, PieceSaveRoute.of(page("https://x/a1.jpg", isProtected = true)))
    }

    @Test
    fun `une piece sans adresse chargee garde le telechargement du fichier`() {
        assertEquals(PieceSaveRoute.Download, PieceSaveRoute.of(page(null)))
    }
}
