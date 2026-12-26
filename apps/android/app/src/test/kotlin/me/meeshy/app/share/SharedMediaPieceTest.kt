package me.meeshy.app.share

import android.net.Uri
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.model.share.ShareStagedMedia
import me.meeshy.sdk.model.share.ShareStagingError
import me.meeshy.sdk.model.share.ShareStagingResult
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** #25158 — la même photo partagée deux fois vers le Kernel se reconnaît, deux fichiers sans identité jamais. */
@RunWith(RobolectricTestRunner::class)
class SharedMediaPieceTest {
    private val photo = "content://media/external/images/media/7"

    @Test
    fun `une photo de l'appareil se reconnait a son identifiant MediaStore, sans sa requete`() {
        assertThat(SharedMediaPiece.of(Uri.parse("$photo?requireOriginal=1"))).isEqualTo(photo)
    }

    @Test
    fun `le fichier d'un autre fournisseur ne s'identifie pas, son adresse peut resservir`() {
        assertThat(SharedMediaPiece.of(Uri.parse("content://com.example.files/cache/partage.jpg"))).isNull()
    }

    @Test
    fun `une copie ratee ne decale pas l'identite des suivantes`() {
        val copy = MediaUploadItem(byteArrayOf(1), "b.jpg", "image/jpeg")
        val results = listOf(
            ShareStagingResult.failure(0, ShareStagingError.CopyFailed("illisible")),
            ShareStagingResult.success(1, ShareStagedMedia("media-intake/b.jpg", "jpg", "image/jpeg", 1)),
        )
        val shared = listOf(Uri.parse("content://media/external/images/media/1"), Uri.parse(photo))

        assertThat(SharedMediaPiece.of(listOf(copy), results, shared)).containsExactly(copy, photo)
    }
}
