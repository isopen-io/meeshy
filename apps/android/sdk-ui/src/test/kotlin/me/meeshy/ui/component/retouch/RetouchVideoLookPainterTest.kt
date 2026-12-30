package me.meeshy.ui.component.retouch

import android.graphics.Bitmap
import android.graphics.Color
import android.media.MediaMetadataRetriever
import com.google.common.truth.Truth.assertThat
import java.io.File
import me.meeshy.sdk.model.call.VideoFilterPreset
import me.meeshy.sdk.model.call.montage.CallMontageCaption
import me.meeshy.sdk.model.call.montage.CallMontageChoice
import me.meeshy.sdk.model.call.montage.CallMontageStyle
import me.meeshy.sdk.model.composer.look.ComposerPhotoFrame
import me.meeshy.sdk.model.composer.look.ComposerPhotoLook
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowMediaMetadataRetriever
import org.robolectric.shadows.util.DataSource

/** Le look d'une vidéo prêt pour le GPU (#12736) : la couleur du filtre, et le cadre en calque troué. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RetouchVideoLookPainterTest {

    private val author = ComposerLookAuthor("self", "Ana", null, CallMontageCaption(CallMontageCaption.BRAND_TITLE, "24 Oct 2026", "10:42"), "24 Oct 2026")

    @Test
    fun `un filtre seul ne pose qu une matrice de couleur, sans calque`() {
        val look = RetouchVideoLookPainter.paint(ComposerPhotoLook(filter = VideoFilterPreset.Warm), author, 90, 160, still = null)!!
        assertThat(look.rgbMatrix).isNotNull()
        assertThat(look.frame).isNull()
        assertThat(look.placement).isNull()
    }

    @Test
    fun `un cadre a la taille de la video se troue la ou la prise se voit, et la case dit ou la poser`() {
        val still = Bitmap.createBitmap(90, 160, Bitmap.Config.ARGB_8888).also { it.eraseColor(Color.GREEN) }
        val polaroid = ComposerPhotoLook(frame = ComposerPhotoFrame.Montage(CallMontageChoice.Classic(CallMontageStyle.POLAROID)))
        val look = RetouchVideoLookPainter.paint(polaroid, author, 90, 160, still)!!
        val frame = look.frame!!
        assertThat(frame.width).isEqualTo(90)
        assertThat(frame.height).isEqualTo(160)
        assertThat(Color.alpha(frame.getPixel(45, 70))).isLessThan(40)
        assertThat(Color.alpha(frame.getPixel(1, 158))).isEqualTo(255)
        assertThat(look.placement!!.scale).isLessThan(1f)
    }

    /** #26814 — l'image fixe d'une vidéo 4K ne monte jamais entière en mémoire : le système la réduit à la lecture. */
    @Test
    fun `l image fixe d une grande video est lue reduite`() {
        val file = File.createTempFile("clip", ".mp4")
        ShadowMediaMetadataRetriever.addMetadata(file.absolutePath, MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH, "3840")
        ShadowMediaMetadataRetriever.addMetadata(file.absolutePath, MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT, "2160")
        ShadowMediaMetadataRetriever.addFrame(file.absolutePath, 0L, Bitmap.createBitmap(3840, 2160, Bitmap.Config.ALPHA_8))
        ShadowMediaMetadataRetriever.addScaledFrame(DataSource.toDataSource(file.absolutePath), 0L, 640, 640, Bitmap.createBitmap(640, 360, Bitmap.Config.ARGB_8888))

        val still = RetouchVideoStill.of(file, 0, 640)!!

        assertThat(still.width to still.height).isEqualTo(640 to 360)
        assertThat(still.config).isEqualTo(Bitmap.Config.ARGB_8888)
    }
}
