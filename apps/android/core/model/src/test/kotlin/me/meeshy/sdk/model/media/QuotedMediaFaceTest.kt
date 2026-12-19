package me.meeshy.sdk.model.media

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class QuotedMediaFaceTest {

    @Test
    fun `une image, une vidéo et un fichier cités ont chacun leur face`() {
        assertThat(QuotedMediaFace.of("image/jpeg")).isEqualTo(QuotedMediaFace.Image)
        assertThat(QuotedMediaFace.of("video/mp4")).isEqualTo(QuotedMediaFace.Video)
        assertThat(QuotedMediaFace.of("application/pdf")).isEqualTo(QuotedMediaFace.File)
        assertThat(QuotedMediaFace.of("audio/mp4")).isEqualTo(QuotedMediaFace.File)
        assertThat(QuotedMediaFace.of(null)).isEqualTo(QuotedMediaFace.File)
    }

    @Test
    fun `une image citée montre sa vignette, à défaut son fichier`() {
        assertThat(QuotedMediaFace.Image.thumbnail(thumbnailUrl = "t.jpg", fileUrl = "f.jpg", pieceProtected = false)).isEqualTo("t.jpg")
        assertThat(QuotedMediaFace.Image.thumbnail(thumbnailUrl = null, fileUrl = "f.jpg", pieceProtected = false)).isEqualTo("f.jpg")
    }

    @Test
    fun `une vidéo citée montre son affiche, jamais son fichier`() {
        assertThat(QuotedMediaFace.Video.thumbnail(thumbnailUrl = "poster.jpg", fileUrl = "v.mp4", pieceProtected = false)).isEqualTo("poster.jpg")
        assertThat(QuotedMediaFace.Video.thumbnail(thumbnailUrl = null, fileUrl = "v.mp4", pieceProtected = false)).isNull()
    }

    @Test
    fun `une vidéo protégée ne montre aucune affiche`() {
        assertThat(QuotedMediaFace.Video.thumbnail(thumbnailUrl = "poster.jpg", fileUrl = "v.mp4", pieceProtected = true)).isNull()
    }

    @Test
    fun `un fichier cité n'a pas de vignette`() {
        assertThat(QuotedMediaFace.File.thumbnail(thumbnailUrl = "t.jpg", fileUrl = "f.pdf", pieceProtected = false)).isNull()
        assertThat(QuotedMediaFace.None.thumbnail(thumbnailUrl = "t.jpg", fileUrl = "f.pdf", pieceProtected = false)).isNull()
    }

    @Test
    fun `sans pièce nommée, la citation préfère une image, puis une vidéo, puis la première`() {
        assertThat(QuotedMediaFace.representativeIndex(listOf("application/pdf", "video/mp4", "image/png"))).isEqualTo(2)
        assertThat(QuotedMediaFace.representativeIndex(listOf("application/pdf", "video/mp4"))).isEqualTo(1)
        assertThat(QuotedMediaFace.representativeIndex(listOf("application/pdf", "audio/mp4"))).isEqualTo(0)
        assertThat(QuotedMediaFace.representativeIndex(emptyList())).isNull()
    }
}
