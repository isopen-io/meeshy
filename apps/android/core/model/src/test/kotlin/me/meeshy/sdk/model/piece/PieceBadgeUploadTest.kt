package me.meeshy.sdk.model.piece

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.media.MediaUploadProgress
import org.junit.Test

/** L'envoi se lit SUR la pièce, par la même loi que le téléchargement (iOS `DownloadBadgeView`, #25140). */
class PieceBadgeUploadTest {

    private fun badge(
        upload: MediaUploadProgress? = null,
        isSealed: Boolean = false,
        hasUrl: Boolean = true,
        isOnDevice: Boolean = true,
        isProtected: Boolean = false,
        transfer: PieceTransfer? = null,
    ) = PieceBadge.of(
        isSealed = isSealed,
        hasUrl = hasUrl,
        isOnDevice = isOnDevice,
        transfer = transfer,
        isReady = false,
        sizeBytes = 2048,
        isProtected = isProtected,
        upload = upload,
    )

    @Test
    fun `une piece locale en vol d'envoi dit ses octets au lieu de se taire`() {
        assertThat(badge(upload = MediaUploadProgress.Uploading(4_800_000, 14_200_000)))
            .isEqualTo(PieceBadge.Uploading(4_800_000, 14_200_000))
    }

    @Test
    fun `sans progression d'envoi une piece locale n'a toujours aucun badge`() {
        assertThat(badge(upload = null)).isEqualTo(PieceBadge.None)
        assertThat(badge(upload = MediaUploadProgress.Idle)).isEqualTo(PieceBadge.None)
        assertThat(badge(upload = MediaUploadProgress.Ready("srv"))).isEqualTo(PieceBadge.None)
    }

    @Test
    fun `une piece chiffree de bout en bout reste scellee meme en vol`() {
        assertThat(badge(upload = MediaUploadProgress.Uploading(1, 2), isSealed = true)).isEqualTo(PieceBadge.Sealed)
    }

    @Test
    fun `l'envoi d'une piece retenue se voit quand meme chez son auteur`() {
        assertThat(badge(upload = MediaUploadProgress.Uploading(1, 2), isProtected = true)).isEqualTo(PieceBadge.Uploading(1, 2))
    }

    @Test
    fun `des octets negatifs ne sortent jamais de la loi`() {
        assertThat(badge(upload = MediaUploadProgress.Uploading(-5, -1))).isEqualTo(PieceBadge.Uploading(0, 0))
    }

    @Test
    fun `la lecture d'un envoi donne le pourcentage entier et les deux octets`() {
        val reading = PieceBadge.Uploading(5_000_000, 20_000_000).reading
        assertThat(reading).isEqualTo(PieceTransferReading(percent = 25, doneBytes = 5_000_000, totalBytes = 20_000_000, isUpload = true))
    }

    @Test
    fun `un envoi dont le total est inconnu balaie au lieu de figer un zero`() {
        val reading = PieceBadge.Uploading(300, 0).reading
        assertThat(reading?.percent).isNull()
        assertThat(reading?.totalBytes).isNull()
        assertThat(reading?.doneBytes).isEqualTo(300L)
    }

    @Test
    fun `un telechargement dont le total est connu devient determine par ses octets`() {
        val badge = badge(isOnDevice = false, transfer = PieceTransfer.InProgress(percent = null, receivedBytes = 250, totalBytes = 1_000))
        assertThat(badge).isEqualTo(PieceBadge.Downloading(null, 250, 1_000))
        assertThat(badge.reading).isEqualTo(PieceTransferReading(percent = 25, doneBytes = 250, totalBytes = 1_000, isUpload = false))
    }

    @Test
    fun `un telechargement sans octets garde son seul pourcentage`() {
        val reading = PieceBadge.Downloading(40).reading
        assertThat(reading).isEqualTo(PieceTransferReading(percent = 40, doneBytes = null, totalBytes = null, isUpload = false))
    }

    @Test
    fun `un telechargement sans rien de connu est indetermine`() {
        assertThat(PieceBadge.Downloading(null).reading?.percent).isNull()
    }

    @Test
    fun `un badge au repos ou en echec n'a aucune lecture de transfert`() {
        assertThat(PieceBadge.Idle(10).reading).isNull()
        assertThat(PieceBadge.Failed.reading).isNull()
        assertThat(PieceBadge.None.reading).isNull()
        assertThat(PieceBadge.Ready.reading).isNull()
    }
}

class UploadingQuantizedTest {
    @Test
    fun `les octets envoyes s'arrondissent au pas, jamais au dela du total`() {
        assertThat(MediaUploadProgress.Uploading(1_234_567, 90_000_000).quantized(100_000))
            .isEqualTo(MediaUploadProgress.Uploading(1_200_000, 90_000_000))
    }

    @Test
    fun `le dernier octet n'est jamais cache`() {
        assertThat(MediaUploadProgress.Uploading(9_000_000, 9_000_000).quantized(100_000))
            .isEqualTo(MediaUploadProgress.Uploading(9_000_000, 9_000_000))
        assertThat(MediaUploadProgress.Uploading(8_999_999, 9_000_000).quantized(100_000).sent).isAtMost(8_999_999L)
    }

    @Test
    fun `un pas nul ou un total inconnu laisse la lecture telle quelle`() {
        val raw = MediaUploadProgress.Uploading(1_234, 5_000)
        assertThat(raw.quantized(0)).isEqualTo(raw)
        assertThat(MediaUploadProgress.Uploading(1_234, 0).quantized(100)).isEqualTo(MediaUploadProgress.Uploading(1_234, 0))
    }

    @Test
    fun `deux troncons voisins dans le meme pas rendent la meme lecture`() {
        assertThat(MediaUploadProgress.Uploading(1_210_000, 90_000_000).quantized(100_000))
            .isEqualTo(MediaUploadProgress.Uploading(1_290_000, 90_000_000).quantized(100_000))
    }

    @Test
    fun `un petit fichier avance quand meme, le pas ne depasse pas un pour cent du total`() {
        assertThat(MediaUploadProgress.Uploading(42, 100).quantized(100_000)).isEqualTo(MediaUploadProgress.Uploading(42, 100))
        assertThat(MediaUploadProgress.Uploading(1_234_567, 9_000_000).quantized(100_000))
            .isEqualTo(MediaUploadProgress.Uploading(1_170_000, 9_000_000))
    }
}
